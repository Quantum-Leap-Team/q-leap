"""
Сводка за период: LLM собирает по лучшим событиям окна один разбор для компании.

Использует централизованные промпты (agent/prompts.py), общие утилиты текста (core/text_utils.py)
и потокобезопасное атомарное хранилище AtomicJsonStore.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import threading
import time
from collections import OrderedDict
from concurrent.futures import Future
from datetime import datetime, timezone
from typing import Optional

from ..core.context import build_context, get_profile_overrides
from ..core.data import RUNTIME_DIR
from ..core.feed import collapse_living_stories
from ..core.news_service import all_events
from ..core.periods import PERIODS, in_window, now_utc, utc_now, window
from ..core.ranking import rank_events
from ..core.research import get_research
from ..core.taxonomy import FACTORS, ROLE_LENSES
from ..core.text_utils import tidy_quote
from ..repositories.file_store import AtomicJsonStore
from . import feed_work
from .brief_signals import EMPTY_MESSAGE, MAX_SIGNALS, build_signal, executive_summary, report_sections
from .llm import AgentLLM, sanitize_external
from .prompts import PERIOD_BRIEF_SYSTEM as SYSTEM, PERIOD_BRIEF_TASK as TASK

logger = logging.getLogger("qleap.agent.period_brief")

BRIEFS_DIR = RUNTIME_DIR / "briefs"
TOP_EVENTS = 8
MIN_RELEVANCE = int(os.environ.get("QLEAP_BRIEF_MIN_REL", "30"))
SYNTHESIS_TIMEOUT = 20.0

_BRIEF_REPO = AtomicJsonStore(
    directory_provider=lambda: BRIEFS_DIR,
    id_pattern=r"brf_[0-9a-f]{10}",
    glob_pattern="brf_*.json",
    max_cache_items=128,
)

_cache: "OrderedDict[str, dict]" = OrderedDict()
_lock = threading.Lock()
_WEEKLY_TTL = 300
_weekly_cache: OrderedDict[tuple, tuple[float, dict]] = OrderedDict()
_weekly_inflight: dict[tuple, Future[dict]] = {}
_synthesis_slots = threading.BoundedSemaphore(2)
_pending: dict[str, Future[dict]] = {}


def weekly_brief(company_id: str, role: str, include_demo: bool, *, refresh: bool = False) -> dict:
    """Reuse the weekly report before any news ranking, including pending or empty results."""
    profile = json.dumps(get_profile_overrides(company_id), sort_keys=True)
    key = (company_id, role, include_demo, profile)
    with _lock:
        cached = _weekly_cache.get(key)
        if not refresh and cached and time.monotonic() - cached[0] < _WEEKLY_TTL:
            _weekly_cache.move_to_end(key)
            result = cached[1]
            work = None
        else:
            result = None
            work = _weekly_inflight.get(key)
            leader = work is None
            if work is None:
                work = _weekly_inflight[key] = Future()
    if result is not None:
        if result.get("status") == "draft":
            return load_brief(result["id"]) or result
        return result
    if not leader:
        return work.result()

    try:
        result = build_period_brief(company_id, role, "week", include_demo=include_demo, refresh=refresh, two_phase=True)
        with _lock:
            _weekly_cache[key] = (time.monotonic(), result)
            _weekly_cache.move_to_end(key)
            while len(_weekly_cache) > 64:
                _weekly_cache.popitem(last=False)
        work.set_result(result)
        return result
    except BaseException as exc:
        work.set_exception(exc)
        raise
    finally:
        with _lock:
            _weekly_inflight.pop(key, None)


def prewarm_weekly_brief(company_id: str, role: str, include_demo: bool) -> None:
    feed_work.submit("weekly-brief", f"{company_id}|{role}|{include_demo}",
                     lambda: weekly_brief(company_id, role, include_demo))



def _evidence(ctx: dict, ranked: list[dict]) -> tuple[dict, dict, list[dict]]:
    events: dict[str, dict] = {}
    for i, r in enumerate(ranked, 1):
        ev = r["event"]
        events[f"E{i}"] = {
            "id": ev["id"],
            "title": ev["title"],
            "summary": ev.get("summary") or "",
            "source_tag": ev.get("source_tag"),
            "link": ev.get("link"),
            "published": ev.get("published"),
            "synthetic": bool(ev.get("is_synthetic")),
            "impact": r["impact"],
            "relevance": r["relevance"],
            "why": r["why"],
            "factors": [f["factor"] for f in ev.get("factors", [])][:3],
        }
    weight: dict[str, float] = {}
    for r in ranked:
        for reason in r.get("reasons", []):
            if reason["type"] == "factor":
                code = reason["factor"]
                weight[code] = weight.get(code, 0.0) + r["relevance"] * reason.get("value", 0.5)
    top_factors = [f for f, _ in sorted(weight.items(), key=lambda x: -x[1])[:4] if f in FACTORS]
    bank: dict[str, dict] = {}
    seen: set[str] = set()
    research = get_research()
    for f in top_factors:
        for h in research.search(FACTORS[f]["label"], k=2, factors=[f]):
            if h["id"] in seen or len(bank) >= 5:
                continue
            seen.add(h["id"])
            bank[f"B{len(bank) + 1}"] = {
                "id": h["id"],
                "title": h.get("title"),
                "date": h.get("date"),
                "stale": bool(h.get("stale")),
                "quote": tidy_quote((h.get("view_quotes") or [h["text"][:300]])[0]),
                "factors": h.get("factors", []),
            }
    exposures = [
        {
            "key": f"X{i}",
            "factor": e["factor"],
            "short": e["short"],
            "weight": e["weight"],
            "direction": e["direction_text"],
        }
        for i, e in enumerate(ctx["exposures"][:6], 1)
    ]
    return events, bank, exposures


def _prompt(role: str, period: str, cards: list[dict]) -> str:
    rows = []
    for card in cards:
        headline, _ = sanitize_external(card["headline"], 240)
        context, _ = sanitize_external(card["explanation"], 240)
        rows.append({
            "id": card["id"], "headline": headline, "impact": card["impact"],
            "impact_on_business": context, "effective_date": card["effective_date"],
        })
    return f"Читатель: {ROLE_LENSES[role]['label']}. Период: {PERIODS[period][0]}.\n" + (
        json.dumps(rows, ensure_ascii=False) + "\n\n" + TASK
    )


def _model_order(data, cards: list[dict], today: str) -> list[dict] | None:
    if not isinstance(data, dict) or not isinstance(data.get("signals"), list):
        return None
    ids = data["signals"]
    by_id = {card["id"]: card for card in cards}
    if not 1 <= len(ids) <= MAX_SIGNALS or any(not isinstance(ref, str) or ref not in by_id for ref in ids):
        return None
    if len(set(ids)) != len(ids):
        return None
    first = cards[0]
    if first["impact"] in {"risk", "mixed"} and first["effective_date"] and first["effective_date"] >= today:
        if ids[0] != first["id"]:
            return None
    if first["impact"] in {"risk", "mixed"} and not any(by_id[ref]["impact"] in {"risk", "mixed"} for ref in ids):
        return None
    return [by_id[ref] for ref in ids]


def _final_result(common: dict, cards: list[dict], mode: str, meta: dict, *, preferred: list[dict] | None = None) -> dict:
    executive = executive_summary(preferred or cards)
    picked = {card["id"] for card in preferred or []}
    ordered = [*(preferred or []), *(card for card in cards if card["id"] not in picked)]
    first = ordered[0]
    contrasting = next((card for card in ordered[1:] if
                        card["impact"] in {"risk", "opportunity"} and card["impact"] != first["impact"]), None)
    overview = first["explanation"].rstrip(".") + "."
    if contrasting:
        overview += " " + contrasting["headline"].rstrip(".") + "."
    return {
        **common, "executive": executive, "status": "final", "mode": mode,
        "headline": executive["takeaway"], "overview": overview,
        **report_sections(ordered, common["bank"]),
        "usage": {
            "model": meta.get("model"), "cost_rub": meta.get("cost_rub_est", 0.0),
            "cached": meta.get("cached", False), "elapsed_sec": meta.get("elapsed_sec", 0.0),
            "error": None if mode == "llm" else meta.get("error"),
        },
    }


def _cache_result(key: str, result: dict) -> None:
    _cache[key] = result
    _cache.move_to_end(key)
    while len(_cache) > 64:
        _cache.popitem(last=False)


def _finish(bid: str, final: dict, key: str | None = None) -> dict:
    # Таймер, опрос после рестарта и ответ модели конкурируют за одну публикацию.
    with _lock:
        stored = _BRIEF_REPO.get(bid)
        if stored and stored.get("status") != "draft":
            final = stored
        else:
            save_brief(final)
        if key is not None and (_cache.get(key) or {}).get("id") == bid:
            _cache_result(key, final)
        if future := _pending.pop(bid, None):
            future.set_result(final)
        return final


def _public_brief(result: dict) -> dict:
    if result.get("status") == "draft":
        return {name: result[name] for name in (
            "id", "company_id", "role", "period", "period_label", "window", "generated_at", "status",
        ) if name in result}
    return result


def build_period_brief(
    company_id: str,
    role: str,
    period: str,
    *,
    include_demo: bool = True,
    llm: Optional[AgentLLM] = None,
    refresh: bool = False,
    two_phase: bool = False,
) -> dict:
    """Публикует только один финальный отчёт. До готовности выдаёт метаданные."""
    if period not in PERIODS:
        raise ValueError("period должен быть hour | day | week | month")
    candidates = all_events(include_demo=include_demo)
    now = now_utc()
    today = utc_now().date()
    ctx = build_context(company_id, role=role)
    pool = in_window(candidates, period, now)
    ranked = rank_events(ctx, pool, now=now, min_relevance=MIN_RELEVANCE)[:TOP_EVENTS * 4]
    stories, _ = collapse_living_stories(ranked)
    stories = stories[:TOP_EVENTS]
    by_event = {item["event"]["id"]: item for item in ranked}
    source_ids = list(dict.fromkeys(
        event_id for item in stories for event_id in [
            item["event"]["id"], *(entry["id"] for entry in (item.get("story") or {}).get("updates", [])),
        ]
    ))
    start, end = window(period, now)
    base = {
        "company_id": company_id, "role": role, "period": period, "period_label": PERIODS[period][0],
        "window": {"from": start.isoformat(timespec="minutes"), "to": end.isoformat(timespec="minutes")},
        "counts": {"in_window": len(pool), "considered": len(source_ids)},
    }
    empty = {**base, "empty": True, "mode": "none", "status": "final", "message": EMPTY_MESSAGE,
             "executive": executive_summary([])}
    if not stories:
        return empty

    events, bank, exposures = _evidence(ctx, [by_event[eid] for eid in source_ids])
    event_keys = {event["id"]: ref for ref, event in events.items()}
    profile = json.dumps(ctx["company"].get("user_overrides", {}), sort_keys=True)
    key_data = (company_id, role, period, include_demo, profile, end.date().isoformat(), today.isoformat(),
                [(event["id"], event["relevance"], event["impact"]) for event in events.values()],
                [item["id"] for item in bank.values()])
    key = hashlib.sha1(repr(key_data).encode()).hexdigest()
    def _collect_cards(allow_profile: bool) -> list[dict]:
        collected = []
        market_updates = {}
        for item in stories:
            refs = [event_keys[item["event"]["id"]]]
            refs.extend(event_keys[entry["id"]] for entry in (item.get("story") or {}).get("updates", []))
            card = build_signal(ctx, role, item, today, refs, bank, allow_profile=allow_profile)
            if not card:
                continue
            story_key = card.pop("_story_key")
            if story_key and story_key in market_updates:
                earlier = market_updates[story_key]
                earlier["events"] = list(dict.fromkeys(earlier["events"] + card["events"]))
            else:
                collected.append(card)
                if story_key:
                    market_updates[story_key] = card
        return collected

    cards = _collect_cards(allow_profile=False) or _collect_cards(allow_profile=True)
    if not cards:
        return empty
    cards.sort(key=lambda card: (
        not (card["impact"] in {"risk", "mixed"} and card["effective_date"]
             and card["effective_date"] >= today.isoformat()),
        card["impact"] == "watch",
    ))

    deadline_at = time.time() + SYNTHESIS_TIMEOUT
    llm = llm or AgentLLM(deadline=time.monotonic() + SYNTHESIS_TIMEOUT)
    with _lock:
        existing = _cache.get(key)
        if existing and (not refresh or existing.get("status") == "draft"):
            bid = existing["id"]
            future = _pending.get(bid)
        else:
            bid = "brf_" + hashlib.sha1(f"{key}|{time.time_ns()}".encode()).hexdigest()[:10]
            common = {**base, "id": bid, "events": events, "bank": bank, "exposures": exposures,
                      "generated_at": utc_now().isoformat(timespec="seconds")}
            fallback = _final_result(common, cards, "deterministic", {})
            if not (llm.available and _synthesis_slots.acquire(blocking=False)):
                save_brief(fallback)
                _cache_result(key, fallback)
                return fallback
            draft = {**base, "id": bid, "generated_at": common["generated_at"], "status": "draft",
                     "_deadline_at": deadline_at, "_fallback": fallback}
            try:
                save_brief(draft)
            except BaseException:
                _synthesis_slots.release()
                raise
            _cache_result(key, draft)
            future = _pending[bid] = Future()

    if existing and (not refresh or existing.get("status") == "draft"):
        result = future.result() if future is not None and not two_phase else load_brief(bid)
        return {**(result or _public_brief(existing)), "from_cache": True}

    timer = threading.Timer(SYNTHESIS_TIMEOUT, _finish, args=(bid, fallback, key))
    timer.daemon = True

    def synthesize():
        try:
            data, meta = llm.json_call("period_brief", _prompt(role, period, cards), SYSTEM,
                                       fast=True, max_tokens=160, temperature=0.0)
            ordered = _model_order(data, cards, today.isoformat())
            result = _final_result(common, cards, "llm" if ordered else "deterministic", meta, preferred=ordered)
            _finish(bid, result if time.time() < deadline_at else fallback, key)
        except Exception:
            logger.exception("Фоновый синтез сводки %s не удался", bid)
            _finish(bid, fallback, key)
        finally:
            timer.cancel()
            _synthesis_slots.release()

    try:
        timer.start()
        threading.Thread(target=synthesize, daemon=True, name=f"brief-{bid}").start()
    except RuntimeError:
        timer.cancel()
        _synthesis_slots.release()
        return _finish(bid, fallback, key)
    return load_brief(bid) if two_phase else future.result()


def save_brief(res: dict) -> None:
    _BRIEF_REPO.save(res["id"], res)


def load_brief(bid: str) -> Optional[dict]:
    result = _BRIEF_REPO.get(bid)
    if result and result.get("status") == "draft":
        deadline = result.get("_deadline_at")
        if deadline is None:
            try:
                generated = datetime.fromisoformat(result.get("generated_at", "")).replace(tzinfo=timezone.utc)
                deadline = generated.timestamp() + SYNTHESIS_TIMEOUT
            except ValueError:
                deadline = 0
        if time.time() >= deadline:
            fallback = result.get("_fallback") or {**result, "status": "final", "mode": "deterministic"}
            result = _finish(bid, fallback)
    return _public_brief(result) if result is not None else None


def iter_briefs():
    for stored in _BRIEF_REPO.iter_recent():
        d = load_brief(stored["id"]) if stored.get("status") == "draft" else stored
        if d is None or d.get("status") == "draft":
            continue
        yield {
            "type": "brief",
            "id": d["id"],
            "company_id": d["company_id"],
            "created_at": d.get("generated_at"),
            "title": d.get("headline"),
            "period": d.get("period"),
            "period_label": d.get("period_label"),
            "events": len(d.get("events", {})),
            "mode": d.get("mode"),
        }


def list_briefs() -> list[dict]:
    return list(iter_briefs())

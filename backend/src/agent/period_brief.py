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
import re
import threading
import time
from collections import OrderedDict
from concurrent.futures import Future
from datetime import datetime
from typing import Optional

from ..core.context import build_context, get_profile_overrides
from ..core.data import RUNTIME_DIR
from ..core.events import parse_date
from ..core.news_service import all_events
from ..core.periods import PERIODS, in_window, now_utc, utc_now, window
from ..core.ranking import rank_events
from ..core.research import get_research
from ..core.taxonomy import FACTORS, ROLE_LENSES
from ..core.text_utils import plural_ru, tidy_quote
from ..repositories.file_store import AtomicJsonStore
from . import feed_work
from .llm import AgentLLM, sanitize_external
from .prompts import PERIOD_BRIEF_SYSTEM as SYSTEM, PERIOD_BRIEF_TASK as TASK

logger = logging.getLogger("qleap.agent.period_brief")

BRIEFS_DIR = RUNTIME_DIR / "briefs"
TOP_EVENTS = 8
MIN_RELEVANCE = int(os.environ.get("QLEAP_BRIEF_MIN_REL", "30"))
OWNERS = {"cfo", "treasurer", "ceo", "accountant", "owner"}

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



def _fmt_date(s: Optional[str]) -> str:
    d = parse_date(s)
    return d.strftime("%d.%m %H:%M") if d else "без даты"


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
        for f in r["event"].get("factors", [])[:2]:
            weight[f["factor"]] = weight.get(f["factor"], 0.0) + r["relevance"] * f.get("strength", 0.5)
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


def _prompt(ctx: dict, role: str, period: str, events: dict, bank: dict, exposures: list[dict]) -> str:
    c = ctx["company"]
    lines = [
        f"Компания: {c['id']}, {c['okved']}, регион {c.get('region') or '—'}, выручка {c['revenue_fmt']}.",
        f"Продукты банка: {', '.join(c['products']) or 'нет'}. Читатель: {ROLE_LENSES[role]['label']}.",
        f"Период: {PERIODS[period][0].lower()}.",
        "",
        "Экспозиции компании:",
    ]
    for x in exposures:
        lines.append(f"- {x['key']}: {x['short']} (сила {x['weight']:.2f}): {x['direction']}")
    lines += ["", "События периода (по убыванию значимости для компании):"]
    for k, e in events.items():
        title, _ = sanitize_external(e["title"], 200)
        summ, _ = sanitize_external(e["summary"], 400)
        demo = " [ДЕМО]" if e["synthetic"] else ""
        lines.append(
            f'<event id="{k}">{demo} {title} ({e["source_tag"]}, {_fmt_date(e["published"])}). '
            f"{summ} Связь с компанией: {e['why']}.</event>"
        )
    lines += ["", "Позиция Альфа-Банка:"]
    for k, b in bank.items():
        old = " (отчёт устарел)" if b["stale"] else ""
        lines.append(f'<bank id="{k}">{b["title"]}, {b["date"]}{old}: {b["quote"]}</bank>')
    if not bank:
        lines.append("Подходящих отчётов банка не найдено — не выдумывай позицию банка.")
    return "\n".join(lines) + "\n\n" + TASK


def _clean_refs(refs, known: dict) -> list[str]:
    return [r for r in (refs or []) if isinstance(r, str) and r in known]


def _validate(data: dict, events: dict, bank: dict) -> Optional[dict]:
    if not isinstance(data, dict) or not data.get("headline") or not isinstance(data.get("themes"), list):
        return None
    dropped = 0

    def items(xs, need_text="text"):
        nonlocal dropped
        out = []
        for x in xs if isinstance(xs, list) else []:
            if not isinstance(x, dict) or not x.get(need_text):
                continue
            x = dict(x)
            x["events"] = _clean_refs(x.get("events"), events)
            x["bank"] = _clean_refs(x.get("bank"), bank)
            if not x["events"] and not x["bank"]:
                dropped += 1
                continue
            out.append(x)
        return out

    themes = items(data["themes"])
    for t in themes:
        t["title"] = str(t.get("title") or "Сюжет")[:120]
        t["impact"] = t.get("impact") if t.get("impact") in ("risk", "opportunity", "mixed", "watch") else "watch"
    if not themes:
        return None
    actions = items(data.get("actions"))
    for a in actions:
        a["owner_role"] = a.get("owner_role") if a.get("owner_role") in OWNERS else "cfo"
        a["priority"] = a.get("priority") if a.get("priority") in ("high", "medium", "low") else "medium"
    return {
        "headline": str(data["headline"])[:200],
        "overview": str(data.get("overview") or ""),
        "themes": themes,
        "risks": items(data.get("risks")),
        "opportunities": items(data.get("opportunities")),
        "bank_view": items(data.get("bank_view"), need_text="text"),
        "actions": actions,
        "caveats": [str(c) for c in (data.get("caveats") or []) if c][:4],
        "dropped_unsupported": dropped,
    }


def _events_word(n: int) -> str:
    return f"{n} {plural_ru(n, 'событие', 'события', 'событий')}"


def _first_clause(why: str) -> str:
    """Для сводки на правилах: короткая причина без технических скобок («ОКВЭД 46.51, «…»»)."""
    why = re.sub(r"\s*\([^)]*\)", "", why or "").strip().rstrip(".")
    return why.split("; ")[0][:160]


def _rules_brief(ranked: list[dict], events: dict, bank: dict) -> dict:
    """Сводка без LLM: группировка по главному фактору, тексты — из объяснений ранжирования."""
    groups: "OrderedDict[str, list[str]]" = OrderedDict()
    for k, e in events.items():
        groups.setdefault((e["factors"] or ["other"])[0], []).append(k)
    themes, risks, opps = [], [], []
    for f, ks in list(groups.items())[:4]:
        lead = events[ks[0]]
        label = FACTORS.get(f, {}).get("short", "Прочее")
        impacts = {events[k]["impact"] for k in ks}
        impact = "mixed" if {"risk", "opportunity"} <= impacts else lead["impact"]
        bk = [b for b, v in bank.items() if f in v["factors"]][:1]
        themes.append(
            {
                "title": f"{label}: {_events_word(len(ks))}",
                "impact": impact,
                "text": f"{lead['title']}. {_first_clause(lead['why'])}.",
                "events": ks[:4],
                "bank": bk,
            }
        )
        (risks if lead["impact"] == "risk" else opps if lead["impact"] == "opportunity" else []).append(
            {"text": lead["why"], "severity": "medium", "events": ks[:2]}
        )
    return {
        "headline": themes[0]["text"].split(". ")[0][:140] if themes else "Значимых событий нет",
        "overview": (
            f"За период отобрано {len(events)} событий, значимых для компании; ключевой сюжет: {themes[0]['title']}."
            if themes
            else ""
        ),
        "themes": themes,
        "risks": risks,
        "opportunities": opps,
        "bank_view": [{"text": v["quote"], "bank": [k]} for k, v in list(bank.items())[:2]],
        "actions": [],
        "caveats": ["LLM недоступен: сводка собрана правилами, без связного синтеза."],
        "dropped_unsupported": 0,
    }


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
    """Сводка за период. two_phase=True: сразу черновик на правилах (status=draft), AI-синтез — в фоне."""
    if period not in PERIODS:
        raise ValueError("period должен быть hour | day | week | month")
    candidates = all_events(include_demo=include_demo)
    now = now_utc()
    ctx = build_context(company_id, role=role)
    pool = in_window(candidates, period, now)
    ranked = [r for r in rank_events(ctx, pool, now=now, min_relevance=MIN_RELEVANCE)][:TOP_EVENTS]
    start, end = window(period, now)
    base = {
        "company_id": company_id,
        "role": role,
        "period": period,
        "period_label": PERIODS[period][0],
        "window": {"from": start.isoformat(timespec="minutes"), "to": end.isoformat(timespec="minutes")},
        "counts": {"in_window": len(pool), "considered": len(ranked)},
    }
    if not ranked:
        return {
            **base,
            "empty": True,
            "mode": "none",
            "message": (
                f"За выбранный период ({PERIODS[period][0].lower()}) нет событий, значимых для этой компании. "
                "Выберите более длинный период."
            ),
        }
    events, bank, exposures = _evidence(ctx, ranked)
    profile = json.dumps(ctx["company"].get("user_overrides", {}), sort_keys=True)
    key_data = (company_id, role, period, include_demo, profile, end.date().isoformat(),
                list((event["id"], event["relevance"], event["impact"]) for event in events.values()),
                [item["id"] for item in bank.values()])
    key = hashlib.sha1(repr(key_data).encode()).hexdigest()
    with _lock:
        if not refresh and key in _cache:
            return {**_cache[key], "from_cache": True}
    llm = llm or AgentLLM(deadline=time.monotonic() + 30 if two_phase else None)
    generated = utc_now().isoformat(timespec="seconds")
    bid = "brf_" + hashlib.sha1(f"{key}|{time.time_ns()}".encode()).hexdigest()[:10]
    common = {**base, "id": bid, "events": events, "bank": bank, "exposures": exposures, "generated_at": generated}

    def remember(out: dict) -> dict:
        save_brief(out)
        with _lock:
            _cache[key] = out
            _cache.move_to_end(key)
            while len(_cache) > 64:
                _cache.popitem(last=False)
        return out

    def synthesize() -> dict:
        data, meta = llm.json_call(
            "period_brief",
            _prompt(ctx, role, period, events, bank, exposures),
            SYSTEM,
            max_tokens=1800,
            temperature=0.2,
        )
        body = _validate(data, events, bank) if data else None
        mode = "llm" if body else "deterministic"
        out = {
            **common,
            **(body or _rules_brief(ranked, events, bank)),
            "mode": mode,
            "status": "final",
            "usage": {
                "model": meta.get("model"),
                "cost_rub": meta.get("cost_rub_est", 0.0),
                "cached": meta.get("cached", False),
                "elapsed_sec": meta.get("elapsed_sec", 0.0),
                "error": None if mode == "llm" else meta.get("error"),
            },
        }
        return remember(out)

    if two_phase:
        draft = {
            **common,
            **_rules_brief(ranked, events, bank),
            "mode": "deterministic",
            "status": "final",
            "usage": {"model": None, "cost_rub": 0.0, "cached": False, "elapsed_sec": 0.0, "error": None},
        }
        if not (llm.available and _synthesis_slots.acquire(blocking=False)):
            return remember(draft)

        fallback = draft
        draft = {**fallback, "status": "draft", "caveats": []}
        try:
            save_brief(draft)
        except BaseException:
            _synthesis_slots.release()
            raise

        def complete():
            try:
                synthesize()
            except Exception:
                logger.exception("Фоновый синтез сводки %s не удался", bid)
                remember(fallback)
            finally:
                _synthesis_slots.release()

        try:
            threading.Thread(target=complete, daemon=True, name=f"brief-{bid}").start()
        except RuntimeError:
            _synthesis_slots.release()
            return remember(fallback)
        return draft
    return synthesize()


def save_brief(res: dict) -> None:
    """Атомарное сохранение сводки на диск и в LRU-кеш."""
    _BRIEF_REPO.save(res["id"], res)


def load_brief(bid: str) -> Optional[dict]:
    return _BRIEF_REPO.get(bid)


def iter_briefs():
    for d in _BRIEF_REPO.iter_recent():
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

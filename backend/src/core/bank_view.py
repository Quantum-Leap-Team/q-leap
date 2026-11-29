"""
Позиция Альфа-Банка для компании без LLM: прогнозы ЦМИ по темам компании, дайджест под роль, календарь.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from typing import Optional

from . import actions as acts
from .business_signals import business_signal, regulatory_dates
from .context import build_context
from .data import DATA_DIR
from .feed import STRONG_RELEVANCE
from .news_service import all_events
from .periods import in_window, now_utc
from .ranking import rank_events
from .search import search_corpus
from .taxonomy import ROLE_LENSES

_VIEW_CHANGE = re.compile(r"мен(яем|яет) (наш )?взгляд|пересматрива|повыша(ем|ет) (наш )?прогноз|понижа(ем|ет) (наш )?прогноз|"
                          r"улучша(ем|ет) прогноз|ухудша(ем|ет) прогноз|смещает прогноз", re.I)
CALENDAR_RELEVANCE = 30  # в календарь — только нормы, которые касаются компании
logger = logging.getLogger(__name__)
RATE_VIEW_MAX_CHARS = 230


def forecasts(company_id: str, limit_topics: int = 6) -> dict:
    """Позиция Альфа-Банка по темам, к которым чувствительна компания: тезисы отчётов ЦМИ по датам
    и отметка «банк изменил взгляд», если в тексте отчёта прямо сказано о пересмотре прогноза."""
    if not 1 <= limit_topics <= 12:
        raise ValueError("Число тем должно быть от 1 до 12")
    return _forecasts(company_id, build_context(company_id), limit_topics)


def _forecasts(company_id: str, ctx: dict, limit_topics: int = 6) -> dict:
    topics = []
    for e in ctx["exposures"][:limit_topics]:
        seen, views = set(), []
        for b in search_corpus(e["label"], kind="bank")["bank"]:
            if not b.get("has_view") or b["title"] in seen:
                continue
            seen.add(b["title"])
            views.append({"title": b["title"], "date": b.get("date"), "stale": b.get("stale"), "quote": b["snippet"][:320],
                          "changed": bool(_VIEW_CHANGE.search(b.get("text") or b["snippet"]))})
        if views:
            views.sort(key=lambda v: str(v.get("date") or ""), reverse=True)
            topics.append({"factor": e["factor"], "label": e["label"], "short": e.get("short"), "weight": e["weight"],
                           "direction": e.get("direction_text"), "views": views[:4]})
    return {"company_id": company_id, "topics": topics,
            "changed": [{"topic": t["short"] or t["label"], **v} for t in topics for v in t["views"] if v["changed"]][:5]}


def rate_view() -> Optional[str]:
    """Свежий тезис Альфа-Банка о ключевой ставке — целыми предложениями, с явной датой выпуска отчёта ЦМИ."""
    hit = next((b for b in search_corpus("ключевая ставка прогноз", kind="bank")["bank"]
                if b.get("has_view") and not b.get("stale")), None)
    if not hit:
        return None
    text, out = re.sub(r"\s+", " ", hit["snippet"]).strip(), ""
    for match in re.finditer(r".+?[.!?](?=\s|$)", text):
        candidate = f"{out} {match.group().strip()}".strip()
        if len(candidate) > RATE_VIEW_MAX_CHARS:
            break
        out = candidate
    if not out:
        return None
    raw_date = str(hit.get("date") or "")[:10]
    try:
        y, m, d = raw_date.split("-")
        date_fmt = f"{d}.{m}.{y}"
    except ValueError:
        date_fmt = raw_date
    prefix = f"Позиция ЦМИ Альфа-Банка (выпуск от {date_fmt})" if date_fmt else "Позиция ЦМИ Альфа-Банка"
    return f"{prefix}: {out}"


def digest(company_id: str, role: str, period: str = "week", demo: bool = True) -> dict:
    """Дайджест под роль за день или неделю: главное, цифры периода, сроки вступления в силу,
    сюжеты из нескольких источников и пересмотры прогнозов Альфа-Банка."""
    lens = ROLE_LENSES.get(role)
    if lens is None:
        raise ValueError("Неизвестная роль")
    ctx = build_context(company_id, role=role)
    now = now_utc()
    events = in_window(all_events(include_demo=demo), period, now)
    fresh = rank_events(ctx, events, now=now, min_relevance=STRONG_RELEVANCE, diverse=False)
    top = fresh[:5]
    today = now.date().isoformat()
    dates = sorted(({"date": d, "days": (datetime.fromisoformat(d).date() - now.date()).days, "event_id": x["event"]["id"],
                     "title": x["event"]["title"]} for x in fresh for d in x["event"].get("effective_dates") or [] if d >= today),
                   key=lambda z: z["date"])
    stories = [{"event_id": x["event"]["id"], "title": x["event"]["title"],
                "sources": sorted({a.get("source_tag") for a in x["event"]["also_reported_by"]} | {x["event"].get("source_tag")} - {None})}
               for x in fresh if len(x["event"].get("also_reported_by") or []) >= 1][:3]
    counts = Counter(x["impact"] for x in fresh)
    revisions = list({r["title"]: r for r in reversed(_forecasts(company_id, ctx)["changed"])}.values())[::-1][:3]
    return {
        "period": period, "role": role, "role_label": lens["label"], "focus": lens.get("focus", ""),
        "company": ctx["company"], "quiet": not fresh,
        "counts": {k: counts.get(k, 0) for k in ("risk", "opportunity", "mixed", "watch")},
        "top": [{"event_id": x["event"]["id"], "title": x["event"]["title"], "published": x["event"].get("published"),
                 "impact": x["impact"], "relevance": x["relevance"], "why": x.get("why"),
                 "demo": bool(x["event"].get("is_synthetic"))} for x in top],
        "dates": dates[:5], "stories": stories, "bank_revisions": revisions,
    }


async def calendar(company_id: Optional[str], visible: Optional[set[str]], days: int = 90, demo: bool = True) -> dict:
    """Календарь на горизонт: заседания Банка России по ставке (с позицией Альфа-Банка), даты вступления
    в силу норм из новостей, которые касаются компании, сроки «Моих действий» и напоминания (просроченные тоже).
    `visible` — компании, чьи действия видит пользователь (None — все)."""
    if not 7 <= days <= 366:
        raise ValueError("Горизонт календаря должен быть от 7 до 366 дней")
    today_utc = datetime.now(timezone.utc).date()
    today = today_utc.isoformat()
    until = (today_utc + timedelta(days=days)).isoformat()
    cal, meetings = await asyncio.to_thread(_calendar_source)
    meetings = [m for m in meetings if today <= m["date"] <= until]
    view = await asyncio.to_thread(rate_view) if meetings else None
    items = [{"date": m["date"], "kind": "cbr", "note": view,
              "title": "Решение Банка России по ключевой ставке" + (" и среднесрочный прогноз" if m.get("core") else "")}
             for m in meetings]
    if company_id:
        ctx = await asyncio.to_thread(build_context, company_id)
        if (ctx["company"].get("profile_flags") or {}).get("floating_rate"):
            for item in items:
                item["company_relevant"] = True
                item["company_reason"] = "В профиле подтверждены кредиты с плавающей ставкой"
        items += await asyncio.to_thread(_norm_dates, company_id, today, until, demo, context=ctx)
        items += await _action_dates(company_id, visible, today, until)
    items.sort(key=lambda x: (x["date"], {"remind": 0, "task": 1, "cbr": 2, "norm": 3}.get(x["kind"], 9)))
    items = _dedup_calendar_items(items)
    return {"today": today, "until": until, "horizon_days": days, "items": items,
            "source": cal.get("source"), "source_url": cal.get("source_url"), "source_available": bool(cal)}


def _calendar_source() -> tuple[dict, list[dict]]:
    try:
        cal = json.loads((DATA_DIR / "calendar" / "cbr_meetings.json").read_text(encoding="utf-8"))
        if not isinstance(cal, dict) or not isinstance(cal.get("meetings"), list):
            raise ValueError("Некорректная структура календаря")
        meetings = []
        for raw in cal["meetings"]:
            meeting = raw if isinstance(raw, dict) else {"date": raw}
            value = meeting.get("date")
            if not isinstance(value, str) or date.fromisoformat(value).isoformat() != value:
                raise ValueError("Некорректная дата заседания")
            meetings.append(meeting)
        return cal, meetings
    except (OSError, ValueError):
        logger.warning("Календарь заседаний Банка России недоступен", exc_info=True)
        return {}, []


def _clean_cal_title(title: str) -> str:
    t = (title or "").strip()
    if "·" in t:
        left, _, right = t.partition("·")
        if left.strip().lower() in {"риск", "возможность", "под наблюдением", "смешанное влияние"} and right.strip():
            t = right.strip()
    return t


def _dedup_calendar_items(items: list[dict]) -> list[dict]:
    seen: set[tuple] = set()
    out: list[dict] = []
    for it in items:
        clean_title = _clean_cal_title(str(it.get("title") or ""))
        it["title"] = clean_title
        norm_t = " ".join(clean_title.lower().split())[:72]
        # Убираем точные дубликаты в рамках одной даты (по тексту или одному event_id внутри одного типа)
        key_text = (it.get("date"), norm_t)
        key_ev = (it.get("date"), it.get("kind"), it.get("event_id")) if it.get("event_id") else None
        if key_text in seen or (key_ev and key_ev in seen):
            continue
        seen.add(key_text)
        if key_ev:
            seen.add(key_ev)
        out.append(it)
    return out
def _upcoming_dates(event: dict, today: str, until: str) -> list[str]:
    return [d for d in regulatory_dates(event) if today <= d <= until]


def _norm_dates(company_id: str, today: str, until: str, demo: bool, *, context: dict | None = None) -> list[dict]:
    """Даты вступления в силу норм из новостей, которые касаются компании (ранжирование — CPU, в потоке)."""
    items = []
    dates = {e["id"]: (e, _upcoming_dates(e, today, until)) for e in all_events(include_demo=demo)
             if not e.get("duplicate_of") and e.get("effective_dates")}
    dated = [event for event, upcoming in dates.values() if upcoming]
    if not dated:
        return items
    ctx = context if context is not None else build_context(company_id)
    for x in rank_events(ctx, dated, now=now_utc(), diverse=False):
        if x["relevance"] >= CALENDAR_RELEVANCE:
            signal = business_signal(ctx, x, date.fromisoformat(today))
            items.append({"date": dates[x["event"]["id"]][1][0], "kind": "norm", "title": x["event"]["title"],
                          "note": signal["basis"] if signal else x.get("why"), "event_id": x["event"]["id"], "impact": x["impact"],
                          "relevance": x["relevance"],
                          "applicability_confirmed": bool(signal and signal["applicability"] == "confirmed"
                                                          and signal["effective_date"]),
                          "demo": bool(x["event"].get("is_synthetic"))})
    return items


async def _action_dates(company_id: str, visible: Optional[set[str]], today: str, until: str) -> list[dict]:
    """Сроки «Моих действий» и напоминания компании."""
    items = []
    scope = {company_id} if visible is None else visible & {company_id}
    for t in await acts.list_tasks(scope):
        if t["company_id"] == company_id and t["status"] != "done" and t.get("due") and t["due"] <= until:
            items.append({"date": t["due"], "kind": "task", "title": t["text"], "task_id": t["id"],
                          "note": f"Исполнитель: {t['owner']}" if t.get("owner") else "", "late": t["due"] < today,
                          "event_id": t.get("event_id") or None})
    for r in await acts.list_reminders(scope):
        if r["company_id"] == company_id and r.get("due") and r["due"] <= until:
            items.append({"date": r["due"], "kind": "remind", "title": r["title"], "reminder_id": r["id"],
                          "note": r.get("note") or "", "late": r["due"] < today, "event_id": r.get("event_id") or None})
    return items

"""
Позиция Альфа-Банка для компании без LLM: прогнозы ЦМИ по темам компании, дайджест под роль, календарь.
"""

from __future__ import annotations

import asyncio
import json
import re
from collections import Counter
from datetime import datetime, timedelta
from typing import Optional
from urllib.parse import urlsplit

from . import actions as acts
from .context import build_context
from .data import DATA_DIR
from .feed import STRONG_RELEVANCE
from .news_service import all_events
from .periods import in_window, now_utc
from .ranking import rank_events
from .research import get_research
from .search import search_corpus
from .taxonomy import ROLE_LENSES

_VIEW_CHANGE = re.compile(r"мен(яем|яет) (наш )?взгляд|пересматрива|повыша(ем|ет) (наш )?прогноз|понижа(ем|ет) (наш )?прогноз|"
                          r"улучша(ем|ет) прогноз|ухудша(ем|ет) прогноз|смещает прогноз", re.I)
CALENDAR_RELEVANCE = 30  # в календарь — только нормы, которые касаются компании


def forecasts(company_id: str, limit_topics: int = 6) -> dict:
    """Позиция Альфа-Банка по темам, к которым чувствительна компания: тезисы отчётов ЦМИ по датам
    и отметка «банк изменил взгляд», если в тексте отчёта прямо сказано о пересмотре прогноза."""
    ctx = build_context(company_id)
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
    changed = {}
    for topic in topics:
        for view in topic["views"]:
            if view["changed"]:
                changed.setdefault(view["title"], {"topic": topic["short"] or topic["label"], **view})
    return {"company_id": company_id, "topics": topics, "changed": list(changed.values())[:5]}


def meeting_view(meeting: dict) -> Optional[str]:
    """Для заседания показываем только явно сопоставленный с ним выпуск ЦМИ."""
    if not (chunk_id := meeting.get("cmi_chunk_id")):
        return None
    hit = get_research().get(chunk_id)
    if not hit or not hit.get("has_view") or hit.get("stale") or not hit.get("date"):
        return None
    if str(hit["date"])[:10] > meeting["date"]:
        return None
    note = re.sub(r"\s+", " ", hit.get("text") or "").strip()
    return f"ЦМИ Альфа-Банка, выпуск от {hit['date']}: {note[:220]}" if note else None


def digest(company_id: str, role: str, period: str = "week", demo: bool = True) -> dict:
    """Дайджест под роль за день или неделю: главное, цифры периода, сроки вступления в силу,
    сюжеты из нескольких источников и пересмотры прогнозов Альфа-Банка."""
    ctx = build_context(company_id, role=role)
    now = now_utc()
    ranked = [x for x in rank_events(ctx, all_events(include_demo=demo), now=now, diverse=False)
              if x["relevance"] >= STRONG_RELEVANCE]
    fresh = [x for x in ranked if in_window([x["event"]], period, now)]
    top = (fresh or ranked)[:5]
    today = now.date().isoformat()
    dates = sorted(({"date": d, "days": (datetime.fromisoformat(d).date() - now.date()).days, "event_id": x["event"]["id"],
                     "title": x["event"]["title"]} for x in ranked for d in x["event"].get("effective_dates") or [] if d >= today),
                   key=lambda z: z["date"])
    stories = [{"event_id": x["event"]["id"], "title": x["event"]["title"],
                "sources": sorted({a.get("source_tag") for a in x["event"]["also_reported_by"]} | {x["event"].get("source_tag")} - {None})}
               for x in (fresh or ranked) if len(x["event"].get("also_reported_by") or []) >= 1][:3]
    counts = Counter(x["impact"] for x in fresh)
    revisions = list({r["title"]: r for r in reversed(forecasts(company_id)["changed"])}.values())[::-1][:3]
    return {
        "period": period, "role": role, "role_label": ROLE_LENSES[role]["label"], "focus": ROLE_LENSES[role].get("focus", ""),
        "company": ctx["company"], "quiet": not fresh,
        "counts": {k: counts.get(k, 0) for k in ("risk", "opportunity", "mixed", "watch")},
        "top": [{"event_id": x["event"]["id"], "title": x["event"]["title"], "published": x["event"].get("published"),
                 "impact": x["impact"], "relevance": x["relevance"], "why": x.get("why"),
                 "demo": bool(x["event"].get("is_synthetic"))} for x in top],
        "dates": dates[:5], "stories": stories, "bank_revisions": revisions,
    }


async def calendar(company_id: Optional[str], visible: Optional[set[str]], days: int = 90, demo: bool = True, role: str = "cfo") -> dict:
    """Календарь на горизонт: заседания Банка России по ставке (с позицией Альфа-Банка), даты вступления
    в силу норм из новостей, которые касаются компании, сроки «Моих действий» и напоминания (просроченные тоже).
    `visible` — компании, чьи действия видит пользователь (None — все)."""
    try:
        cal = json.loads((DATA_DIR / "calendar" / "cbr_meetings.json").read_text(encoding="utf-8"))
    except Exception:
        cal = {}
    today = datetime.now().date().isoformat()
    until = (datetime.now().date() + timedelta(days=days)).isoformat()
    meetings = [m if isinstance(m, dict) else {"date": m} for m in cal.get("meetings", [])]
    meetings = [m for m in meetings if today <= m["date"] <= until]
    notes = await asyncio.to_thread(lambda: [meeting_view(m) for m in meetings])
    items = [{"date": m["date"], "kind": "cbr", "note": note, "source_url": cal.get("source_url"),
              "source_label": "Календарь Банка России",
              "title": "Решение Банка России по ключевой ставке" + (" и среднесрочный прогноз" if m.get("core") else "")}
             for m, note in zip(meetings, notes)]
    if company_id:
        items += await asyncio.to_thread(_norm_dates, company_id, today, until, demo, role)
        items += await _action_dates(company_id, visible, today, until)
    items.sort(key=lambda x: (x["date"], {"remind": 0, "task": 1, "cbr": 2, "norm": 3}.get(x["kind"], 9)))
    return {"today": today, "until": until, "horizon_days": days, "items": items,
            "source": cal.get("source"), "source_url": cal.get("source_url")}


def _norm_dates(company_id: str, today: str, until: str, demo: bool, role: str = "cfo") -> list[dict]:
    """Даты вступления в силу норм из новостей, которые касаются компании (ранжирование — CPU, в потоке)."""
    items = []
    upcoming = lambda e: [d for d in e.get("effective_dates") or [] if today <= d <= until]  # noqa: E731
    dated = [e for e in all_events(include_demo=demo) if not e.get("duplicate_of") and upcoming(e)]
    for x in rank_events(build_context(company_id, role=role), dated, now=now_utc(), diverse=False) if dated else []:
        if x["relevance"] >= CALENDAR_RELEVANCE:
            event = x["event"]
            link = event.get("link") or ""
            try:
                parsed = urlsplit(link)
                official = event.get("trust") == "official" and parsed.scheme in ("http", "https") and parsed.hostname
            except ValueError:
                official = False
            for due in sorted(set(upcoming(event))):
                items.append({"date": due, "kind": "norm", "title": event["title"],
                              "note": x.get("why"), "event_id": event["id"], "impact": x["impact"],
                              "relevance": x["relevance"], "demo": bool(event.get("is_synthetic")),
                              "source_url": link if official else None,
                              "source_label": "Официальный источник" if official else None})
    return items


async def _action_dates(company_id: str, visible: Optional[set[str]], today: str, until: str) -> list[dict]:
    """Сроки «Моих действий» и напоминания компании."""
    items = []
    for t in await acts.list_tasks(visible):
        if t["company_id"] == company_id and t["status"] != "done" and t.get("due") and t["due"] <= until:
            items.append({"date": t["due"], "kind": "task", "title": t["text"], "task_id": t["id"],
                          "note": f"Исполнитель: {t['owner']}" if t.get("owner") else "", "late": t["due"] < today,
                          "event_id": t.get("event_id") or None})
    for r in await acts.list_reminders(visible):
        if r["company_id"] == company_id and r.get("due") and r["due"] <= until:
            items.append({"date": r["due"], "kind": "remind", "title": r["title"], "reminder_id": r["id"],
                          "note": r.get("note") or "", "late": r["due"] < today, "event_id": r.get("event_id") or None})
    return items

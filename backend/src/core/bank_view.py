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

from . import actions as acts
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
    return {"company_id": company_id, "topics": topics,
            "changed": [{"topic": t["short"] or t["label"], **v} for t in topics for v in t["views"] if v["changed"]][:5]}


def rate_view() -> Optional[str]:
    """Свежий тезис Альфа-Банка о ключевой ставке — целыми предложениями, с явной датой выпуска отчёта ЦМИ."""
    hit = next((b for b in search_corpus("ключевая ставка прогноз", kind="bank")["bank"]
                if b.get("has_view") and not b.get("stale")), None)
    if not hit:
        return None
    text, out = re.sub(r"\s+", " ", hit["snippet"]).strip(), ""
    for sent in re.split(r"(?<=[.!?])\s+", text):
        if out and len(out) + len(sent) > 210:
            break
        out = f"{out} {sent}".strip()
    raw_date = str(hit.get("date") or "")[:10]
    try:
        y, m, d = raw_date.split("-")
        date_fmt = f"{d}.{m}.{y}"
    except ValueError:
        date_fmt = raw_date
    prefix = f"Позиция ЦМИ Альфа-Банка (выпуск от {date_fmt})" if date_fmt else "Позиция ЦМИ Альфа-Банка"
    return f"{prefix}: {out[:230]}"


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


async def calendar(company_id: Optional[str], visible: Optional[set[str]], days: int = 90, demo: bool = True) -> dict:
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
    view = await asyncio.to_thread(rate_view) if meetings else None
    items = [{"date": m["date"], "kind": "cbr", "note": view,
              "title": "Решение Банка России по ключевой ставке" + (" и среднесрочный прогноз" if m.get("core") else "")}
             for m in meetings]
    if company_id:
        items += await asyncio.to_thread(_norm_dates, company_id, today, until, demo)
        items += await _action_dates(company_id, visible, today, until)
    items.sort(key=lambda x: (x["date"], {"remind": 0, "task": 1, "cbr": 2, "norm": 3}.get(x["kind"], 9)))
    return {"today": today, "until": until, "horizon_days": days, "items": items,
            "source": cal.get("source"), "source_url": cal.get("source_url")}


def _norm_dates(company_id: str, today: str, until: str, demo: bool) -> list[dict]:
    """Даты вступления в силу норм из новостей, которые касаются компании (ранжирование — CPU, в потоке)."""
    items = []
    upcoming = lambda e: [d for d in e.get("effective_dates") or [] if today <= d <= until]  # noqa: E731
    dated = [e for e in all_events(include_demo=demo) if not e.get("duplicate_of") and upcoming(e)]
    for x in rank_events(build_context(company_id), dated, now=now_utc(), diverse=False) if dated else []:
        if x["relevance"] >= CALENDAR_RELEVANCE:
            items.append({"date": upcoming(x["event"])[0], "kind": "norm", "title": x["event"]["title"],
                          "note": x.get("why"), "event_id": x["event"]["id"], "impact": x["impact"],
                          "relevance": x["relevance"], "demo": bool(x["event"].get("is_synthetic"))})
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

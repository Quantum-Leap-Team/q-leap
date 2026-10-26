"""Позиция Альфа-Банка: прогнозы по темам компании, дайджест, календарь, отчёты ЦМИ."""

from __future__ import annotations

import json
import re
from collections import Counter
from datetime import datetime, timedelta
from typing import Optional

from fastapi import APIRouter, HTTPException, Query

from ....core import actions as acts
from ....core.context import build_context
from ....core.data import DATA_DIR
from ....core.news_service import all_events
from ....core.periods import in_window, now_utc
from ....core.ranking import rank_events
from ....core.research import get_research
from ....core.search import search_corpus
from ....core.taxonomy import ROLE_LENSES
from .deps import check_company, norm_role, pdf_builder, pdf_response, visible_companies

router = APIRouter()


_VIEW_CHANGE = re.compile(r"мен(яем|яет) (наш )?взгляд|пересматрива|повыша(ем|ет) (наш )?прогноз|понижа(ем|ет) (наш )?прогноз|"
                          r"улучша(ем|ет) прогноз|ухудша(ем|ет) прогноз|смещает прогноз", re.I)


@router.get("/forecasts")
def bank_forecasts(company_id: str, limit_topics: int = Query(6, ge=1, le=12)):
    """Позиция Альфа-Банка по темам, к которым чувствительна компания: тезисы отчётов ЦМИ по датам
    и отметка «банк изменил взгляд», если в тексте отчёта прямо сказано о пересмотре прогноза."""
    check_company(company_id)
    ctx = build_context(company_id)
    topics = []
    for e in ctx["exposures"][:limit_topics]:
        hits = search_corpus(e["label"], kind="bank")["bank"]
        seen, views = set(), []
        for b in hits:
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


def _rate_view() -> Optional[str]:
    """Свежий тезис Альфа-Банка о ключевой ставке — целыми предложениями, не длиннее ~220 символов."""
    hit = next((b for b in search_corpus("ключевая ставка прогноз", kind="bank")["bank"]
                if b.get("has_view") and not b.get("stale")), None)
    if not hit:
        return None
    text, out = re.sub(r"\s+", " ", hit["snippet"]).strip(), ""
    for sent in re.split(r"(?<=[.!?])\s+", text):
        if out and len(out) + len(sent) > 220:
            break
        out = f"{out} {sent}".strip()
    return f"Альфа-Банк, {hit.get('date')}: {out[:240]}"


@router.get("/digest")
def digest(company_id: str, period: str = Query("week", pattern="^(day|week)$"), role: Optional[str] = None,
           demo: bool = True):
    """Дайджест под роль за день или неделю без LLM: главное, цифры периода, сроки вступления в силу,
    сюжеты из нескольких источников и пересмотры прогнозов Альфа-Банка."""
    check_company(company_id)
    role = norm_role(role)
    ctx = build_context(company_id, role=role)
    now = now_utc()
    ranked = [x for x in rank_events(ctx, all_events(include_demo=demo), now=now, diverse=False) if x["relevance"] >= 45]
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
    return {
        "period": period, "role": role, "role_label": ROLE_LENSES[role]["label"], "focus": ROLE_LENSES[role].get("focus", ""),
        "company": ctx["company"], "quiet": not fresh,
        "counts": {k: counts.get(k, 0) for k in ("risk", "opportunity", "mixed", "watch")},
        "top": [{"event_id": x["event"]["id"], "title": x["event"]["title"], "published": x["event"].get("published"),
                 "impact": x["impact"], "relevance": x["relevance"], "why": x.get("why"),
                 "demo": bool(x["event"].get("is_synthetic"))} for x in top],
        "dates": dates[:5], "stories": stories,
        "bank_revisions": list({r["title"]: r for r in reversed(bank_forecasts(company_id, limit_topics=6)["changed"])}.values())[::-1][:3],
    }


@router.get("/digest/pdf")
def digest_pdf_file(company_id: str, period: str = Query("week", pattern="^(day|week)$"), role: Optional[str] = None,
                    demo: bool = True):
    """PDF дайджеста: скачивается сразу, без диалога печати браузера."""
    digest_pdf = pdf_builder("digest_pdf")
    data = digest(company_id, period=period, role=role, demo=demo)
    return pdf_response(digest_pdf(data), f"Дайджест_{company_id}_{period}.pdf")


@router.get("/calendar")
def calendar(company_id: Optional[str] = None, days: int = Query(90, ge=7, le=366), demo: bool = True):
    """Календарь компании на горизонт: заседания Банка России по ставке (с позицией Альфа-Банка), даты вступления
    в силу норм и изменений из новостей, которые касаются компании, и сроки «Моих действий» (просроченные тоже)."""
    try:
        cal = json.loads((DATA_DIR / "calendar" / "cbr_meetings.json").read_text(encoding="utf-8"))
    except Exception:
        cal = {}
    today = datetime.now().date().isoformat()
    until = (datetime.now().date() + timedelta(days=days)).isoformat()
    meetings = [m if isinstance(m, dict) else {"date": m} for m in cal.get("meetings", [])]
    meetings = [m for m in meetings if today <= m["date"] <= until]
    view = _rate_view() if meetings else None
    items = [{"date": m["date"], "kind": "cbr", "note": view,
              "title": "Решение Банка России по ключевой ставке" + (" и среднесрочный прогноз" if m.get("core") else "")}
             for m in meetings]
    if company_id:
        check_company(company_id)
        upcoming = lambda e: [d for d in e.get("effective_dates") or [] if today <= d <= until]  # noqa: E731
        dated = [e for e in all_events(include_demo=demo) if not e.get("duplicate_of") and upcoming(e)]
        for x in rank_events(build_context(company_id), dated, now=now_utc(), diverse=False) if dated else []:
            if x["relevance"] >= 30:  # только то, что касается компании
                items.append({"date": upcoming(x["event"])[0], "kind": "norm", "title": x["event"]["title"],
                              "note": x.get("why"), "event_id": x["event"]["id"], "impact": x["impact"],
                              "relevance": x["relevance"], "demo": bool(x["event"].get("is_synthetic"))})
        for t in acts.list_tasks(visible_companies()):
            if t["company_id"] == company_id and t["status"] != "done" and t.get("due") and t["due"] <= until:
                items.append({"date": t["due"], "kind": "task", "title": t["text"], "task_id": t["id"],
                              "note": f"Исполнитель: {t['owner']}" if t.get("owner") else "", "late": t["due"] < today,
                              "event_id": t.get("event_id") or None})
        for r in acts.list_reminders(visible_companies()):
            if r["company_id"] == company_id and r.get("due") and r["due"] <= until:
                items.append({"date": r["due"], "kind": "remind", "title": r["title"], "reminder_id": r["id"],
                              "note": r.get("note") or "", "late": r["due"] < today,
                              "event_id": r.get("event_id") or None})
    items.sort(key=lambda x: (x["date"], {"remind": 0, "task": 1, "cbr": 2, "norm": 3}.get(x["kind"], 9)))
    return {"today": today, "until": until, "horizon_days": days, "items": items,
            "source": cal.get("source"), "source_url": cal.get("source_url")}


@router.get("/research/reports")
def research_reports():
    return {"mode": get_research().mode, "items": get_research().reports()}


@router.get("/research/chunk")
def research_chunk(id: str):
    ch = get_research().get(id)
    if ch is None:
        raise HTTPException(404, "Фрагмент не найден")
    return ch

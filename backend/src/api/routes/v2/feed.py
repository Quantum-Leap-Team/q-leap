"""Лента и новости: персональная лента, тренды, поиск, своя новость, источники и обновление RSS."""

from __future__ import annotations

import time
from typing import Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from ....core.context import build_context
from ....core.feed import company_feed, sources_report
from ....core.news_service import add_user_event, all_events, refresh_rss
from ....core.periods import DEFAULT_PERIOD, normalize as norm_period
from ....core.ranking import score_event
from ....core.search import search_corpus
from ....core.trends import factor_trends
from ....core.users import norm_role
from .deps import check_company

router = APIRouter()


@router.get("/sources")
def news_sources():
    """Источники живого потока: доверие, итог опроса, сколько пришло, склеено и ушло в шум."""
    return sources_report()


@router.get("/feed")
def feed(company_id: str, role: Optional[str] = None, limit: int = Query(20, ge=1, le=100),
         demo: bool = Query(True, description="Включать синтетические демо-события"),
         period: str = Query(DEFAULT_PERIOD, description="hour | day | week | month | all")):
    check_company(company_id)
    t0 = time.time()
    out = company_feed(company_id, norm_role(role), norm_period(period), limit=limit, demo=demo)
    return {**out, "elapsed_ms": int((time.time() - t0) * 1000)}


@router.get("/trends")
def trends(company_id: str, period: str = Query("week"), demo: bool = False):
    check_company(company_id)
    period = norm_period(period)
    return {"period": period, "items": factor_trends(all_events(include_demo=demo), period, build_context(company_id)["exposures"])}


@router.get("/search")
def search(q: str = Query(..., min_length=2, max_length=200), kind: str = Query("all", pattern="^(all|news|bank)$"),
           demo: bool = False):
    return search_corpus(q, kind=kind, include_demo=demo)


class EventIn(BaseModel):
    text: str = Field(..., min_length=10, max_length=4000, description="Текст новости или ссылка на статью")
    title: Optional[str] = Field(None, max_length=300)
    company_id: Optional[str] = None
    role: Optional[str] = None


@router.post("/events")
def create_event(body: EventIn):
    if body.company_id:
        check_company(body.company_id)
    try:
        card = add_user_event(body.text, body.title)
    except ValueError as exc:
        raise HTTPException(422, str(exc))
    except Exception as exc:
        raise HTTPException(502, f"Не удалось загрузить новость: {exc}")
    out = {"event": card}
    if body.company_id:
        out["score"] = score_event(build_context(body.company_id, role=norm_role(body.role)), card)
    return out


@router.post("/news/refresh")
def news_refresh():
    """Обновить RSS-кеш (источники с разрешённым автоматическим сбором)."""
    try:
        res = refresh_rss()
    except Exception as exc:
        raise HTTPException(502, f"Не удалось обновить RSS: {exc}")
    return {**res, "events": len(all_events()), "real_events": len(all_events(include_demo=False))}

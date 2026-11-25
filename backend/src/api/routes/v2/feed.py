"""Лента и новости: персональная лента, тренды, поиск, своя новость, источники и обновление RSS."""

from __future__ import annotations

import time
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, HTTPException, Query
from pydantic import BaseModel, Field

from ....agent import triage
from ....core.context import build_context
from ....core.feed import company_feed, company_weak_feed, sources_report
from ....core.news_service import add_user_event, all_events, refresh_rss
from ....core.periods import DEFAULT_PERIOD, normalize as norm_period
from ....core.ranking import score_event
from ....core.search import search_corpus
from ....core.trends import factor_trends
from ....core import usage
from ....core.users import norm_role
from .deps import check_company, in_thread

router = APIRouter()


@router.get("/sources")
async def news_sources():
    """Источники живого потока: доверие, итог опроса, сколько пришло, склеено и ушло в шум."""
    return await in_thread(sources_report)


@router.get("/feed")
async def feed(
    tasks: BackgroundTasks,
    company_id: str,
    role: Optional[str] = None,
    limit: int = Query(20, ge=1, le=100),
    demo: bool = Query(True, description="Включать синтетические демо-события"),
    period: str = Query(DEFAULT_PERIOD, description="hour | day | week | month | all"),
    include_weak: bool = Query(False, description="Включать события ниже порога WEAK_RELEVANCE"),
):
    check_company(company_id)
    t0 = time.time()
    fb_prefs = await usage.load_feedback_adjustments(company_id)
    out = await in_thread(
        company_feed,
        company_id,
        norm_role(role),
        norm_period(period),
        limit=limit,
        demo=demo,
        include_weak=include_weak,
        feedback_prefs=fb_prefs,
    )
    # важность от модели для верхних событий — в фоне после ответа; появится при следующей загрузке ленты
    pending = [x["event"] for x in out["items"][:triage.FEED_TOP] if x.get("model_importance") is None]
    if pending:
        tasks.add_task(in_thread, triage.assess_feed, company_id, pending)
    return {**out, "elapsed_ms": int((time.time() - t0) * 1000)}


@router.get("/feed/weak")
async def weak_feed(
    company_id: str,
    role: Optional[str] = None,
    period: str = Query(DEFAULT_PERIOD),
    demo: bool = Query(True),
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
    q: str = Query("", max_length=200),
):
    """Страница слабого фона компании. Поиск применяется до разбиения на страницы."""
    check_company(company_id)
    prefs = await usage.load_feedback_adjustments(company_id)
    return await in_thread(
        company_weak_feed, company_id, norm_role(role), norm_period(period),
        demo=demo, offset=offset, limit=limit, query=q, feedback_prefs=prefs,
    )


def _trends(company_id: str, period: str, demo: bool) -> list[dict]:
    return factor_trends(all_events(include_demo=demo), period, build_context(company_id)["exposures"])


@router.get("/trends")
async def trends(company_id: str, period: str = Query("week"), demo: bool = False):
    check_company(company_id)
    period = norm_period(period)
    return {"period": period, "items": await in_thread(_trends, company_id, period, demo)}


@router.get("/search")
async def search(q: str = Query(..., min_length=2, max_length=200), kind: str = Query("all", pattern="^(all|news|bank)$"),
                 demo: bool = True):
    return await in_thread(search_corpus, q, kind=kind, include_demo=demo)


class EventIn(BaseModel):
    text: str = Field(..., min_length=10, max_length=4000, description="Текст новости или ссылка на статью")
    title: Optional[str] = Field(None, max_length=300)
    company_id: Optional[str] = None
    role: Optional[str] = None


@router.post("/events")
async def create_event(body: EventIn):
    if body.company_id:
        check_company(body.company_id)
    try:
        card = await in_thread(add_user_event, body.text, body.title)  # может скачивать статью по ссылке
    except ValueError as exc:
        raise HTTPException(422, str(exc))
    except Exception as exc:
        raise HTTPException(502, f"Не удалось загрузить новость: {exc}")
    out = {"event": card}
    if body.company_id:
        ctx = await in_thread(build_context, body.company_id, role=norm_role(body.role))
        out["score"] = score_event(ctx, card)
    return out


@router.post("/news/refresh")
async def news_refresh():
    """Обновить RSS-кеш (источники с разрешённым автоматическим сбором)."""
    try:
        res = await in_thread(refresh_rss)
    except Exception as exc:
        raise HTTPException(502, f"Не удалось обновить RSS: {exc}")
    return {**res, "events": len(all_events()), "real_events": len(all_events(include_demo=False))}

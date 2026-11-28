"""Лента и новости: персональная лента, тренды, поиск, своя новость, источники и обновление RSS."""

from __future__ import annotations

import time
from fastapi import APIRouter, BackgroundTasks, Query, Response

from ....agent import triage
from ....agent.period_brief import prewarm_weekly_brief
from ....core.context import build_context
from ....core.feed import company_feed, sources_report
from ....core.news_service import add_user_event, all_events, refresh_rss
from ....core.periods import DEFAULT_PERIOD
from ....core.ranking import score_event
from ....core.search import search_corpus
from ....core.trends import factor_trends
from ....core import usage
from .deps import check_company, failed_request, in_thread, role_for_view
from ..schemas import EventIn, FeedPeriod, Role

router = APIRouter()


@router.get("/sources")
async def news_sources():
    """Источники живого потока: доверие, итог опроса, сколько пришло, склеено и ушло в шум."""
    return await in_thread(sources_report)


@router.get("/feed")
async def feed(
    tasks: BackgroundTasks,
    response: Response,
    company_id: str,
    role: Role | None = None,
    limit: int = Query(20, ge=1, le=100),
    demo: bool = Query(True, description="Включать синтетические демо-события"),
    period: FeedPeriod = Query(DEFAULT_PERIOD, description="hour | day | week | month | all"),
    include_weak: bool = Query(False, description="Включать события ниже порога WEAK_RELEVANCE"),
    warm_weekly: bool = False,
    weak_limit: int = Query(40, ge=1, le=200, description="Лимит слабого фона в weak_items (не делит лимит основной ленты)"),
):
    check_company(company_id)
    view_role = role_for_view(role)
    t0 = time.perf_counter()
    timings: dict[str, float] = {}
    fb_prefs = await usage.load_feedback_adjustments(company_id)
    timings["feedback"] = (time.perf_counter() - t0) * 1000
    out = await in_thread(
        company_feed,
        company_id,
        view_role,
        period,
        limit=limit,
        demo=demo,
        include_weak=include_weak,
        weak_limit=weak_limit,
        feedback_prefs=fb_prefs,
        defer_llm=True,
        timings=timings,
    )
    if warm_weekly:
        tasks.add_task(prewarm_weekly_brief, company_id, view_role, demo)
    # важность от модели для верхних событий — в фоне после ответа; появится при следующей загрузке ленты
    pending = [x["event"] for x in out["items"][:triage.FEED_TOP] if x.get("model_importance") is None]
    if pending:
        tasks.add_task(in_thread, triage.assess_feed, company_id, pending)
    response.headers["Server-Timing"] = ", ".join(f"{name};dur={ms:.2f}" for name, ms in timings.items())
    return {**out, "elapsed_ms": int((time.perf_counter() - t0) * 1000)}


def _trends(company_id: str, period: str, demo: bool) -> list[dict]:
    return factor_trends(all_events(include_demo=demo), period, build_context(company_id)["exposures"])


@router.get("/trends")
async def trends(company_id: str, period: FeedPeriod = Query("week"), demo: bool = False):
    check_company(company_id)
    return {"period": period, "items": await in_thread(_trends, company_id, period, demo)}


@router.get("/search")
async def search(q: str = Query(..., min_length=2, max_length=200), kind: str = Query("all", pattern="^(all|news|bank)$"),
                 demo: bool = True):
    return await in_thread(search_corpus, q, kind=kind, include_demo=demo)


@router.post("/events")
async def create_event(body: EventIn):
    if body.company_id:
        check_company(body.company_id)
    try:
        card = await in_thread(add_user_event, body.text, body.title)  # может скачивать статью по ссылке
    except ValueError as exc:
        raise failed_request(422, "Не удалось обработать новость", exc) from exc
    except Exception as exc:
        raise failed_request(502, "Не удалось загрузить новость", exc) from exc
    out = {"event": card}
    if body.company_id:
        out["score"] = await in_thread(
            lambda: score_event(build_context(body.company_id, role=role_for_view(body.role)), card)
        )
    return out


@router.post("/news/refresh")
async def news_refresh():
    """Обновить RSS-кеш (источники с разрешённым автоматическим сбором)."""
    try:
        return await in_thread(refresh_rss)
    except Exception as exc:
        raise failed_request(502, "Не удалось обновить RSS", exc) from exc

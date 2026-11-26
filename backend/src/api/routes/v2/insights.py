"""Разборы событий: черновик сразу, уточнение AI в фоне, предзагрузка, вопросы по разбору, PDF."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from ....agent import insight_service
from ....agent.insight_agent import ask, load_insight
from ....agent.tools import EventUnavailable
from .deps import check_company, current_user, in_thread, pdf_builder, pdf_response, role_for_view
from ..schemas import InsightIn, PrefetchIn, AskIn

router = APIRouter()


async def visible_insight(iid: str, *, own_company_only: bool = False) -> dict:
    user = current_user()
    res = await in_thread(load_insight, iid)
    if res is None:
        raise HTTPException(404, "Инсайт не найден")
    if own_company_only:
        if res["company_id"] not in {c["id"] for c in user["companies"]}:
            raise HTTPException(403, "Вы можете оценивать разборы только по своим компаниям")
    else:
        check_company(res["company_id"])
    return res


@router.get("/insights/{iid}/pdf")
async def insight_pdf_file(iid: str):
    insight_pdf = pdf_builder("insight_pdf")
    res = await visible_insight(iid)
    return pdf_response(await in_thread(insight_pdf, res), f"Разбор_{res.get('company_id', '')}_{iid[:8]}.pdf")


@router.post("/insights")
async def create_insight(body: InsightIn):
    """Разбор события: готовый из кеша, иначе черновик на правилах сразу и уточнение AI в фоне."""
    check_company(body.company_id)
    try:
        return await in_thread(insight_service.get_or_create, body.company_id, body.event_id, role_for_view(body.role),
                               offline=body.offline, refresh=body.refresh, sync=body.sync)
    except EventUnavailable as exc:
        raise HTTPException(404, "Событие не найдено") from exc


@router.post("/insights/prefetch")
async def prefetch_insights(body: PrefetchIn):
    """Заранее готовит разборы главных событий ленты (в фоне): к моменту клика AI-разбор уже готов."""
    check_company(body.company_id)
    return {"started": await in_thread(insight_service.prefetch, body.company_id, body.event_ids, role_for_view(body.role))}


@router.get("/insights/{iid}")
async def get_insight(iid: str):
    return await visible_insight(iid)


@router.post("/insights/{iid}/ask")
async def ask_insight(iid: str, body: AskIn):
    res = await visible_insight(iid)
    return await in_thread(ask, res, body.question)

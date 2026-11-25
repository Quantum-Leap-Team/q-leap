"""Разборы событий: черновик сразу, уточнение AI в фоне, предзагрузка, вопросы по разбору, PDF."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ....agent import insight_service
from ....agent.insight_agent import ask, load_insight
from ....core.news_service import can_view_event, get_event
from ....core.users import norm_role
from .deps import check_company, in_thread, pdf_builder, pdf_response

router = APIRouter()


@router.get("/insights/{iid}/pdf")
async def insight_pdf_file(iid: str):
    insight_pdf = pdf_builder("insight_pdf")
    res = await in_thread(load_insight, iid)
    if res is None or not can_view_event(res.get("event_id") or ""):
        raise HTTPException(404, "Инсайт не найден")
    check_company(res["company_id"])
    return pdf_response(await in_thread(insight_pdf, res), f"Разбор_{res.get('company_id', '')}_{iid[:8]}.pdf")


class InsightIn(BaseModel):
    company_id: str
    event_id: str
    role: Optional[str] = "cfo"
    offline: bool = Field(False, description="Принудительно без LLM (детерминированный аналитик)")
    refresh: bool = Field(False, description="Пересчитать, даже если свежий разбор уже есть")
    sync: bool = Field(False, description="Дождаться полного разбора с LLM (без быстрого черновика)")


@router.post("/insights")
async def create_insight(body: InsightIn):
    """Разбор события: готовый из кеша, иначе черновик на правилах сразу и уточнение AI в фоне."""
    check_company(body.company_id)
    if get_event(body.event_id) is None:
        raise HTTPException(404, "Событие не найдено")
    return await in_thread(insight_service.get_or_create, body.company_id, body.event_id, norm_role(body.role),
                                         offline=body.offline, refresh=body.refresh, sync=body.sync)


class PrefetchIn(BaseModel):
    company_id: str
    event_ids: list[str] = Field(..., max_length=3)
    role: Optional[str] = "cfo"


@router.post("/insights/prefetch")
async def prefetch_insights(body: PrefetchIn):
    """Заранее готовит разборы главных событий ленты (в фоне): к моменту клика AI-разбор уже готов."""
    check_company(body.company_id)
    ids = [eid for eid in body.event_ids if get_event(eid) is not None]
    return {"started": await in_thread(insight_service.prefetch, body.company_id, ids, norm_role(body.role))}


@router.get("/insights/{iid}")
async def get_insight(iid: str):
    res = await in_thread(load_insight, iid)
    if res is None or not can_view_event(res.get("event_id") or ""):
        raise HTTPException(404, "Инсайт не найден")
    check_company(res["company_id"])
    return res


class AskIn(BaseModel):
    question: str = Field(..., min_length=2, max_length=500)


@router.post("/insights/{iid}/ask")
async def ask_insight(iid: str, body: AskIn):
    res = await in_thread(load_insight, iid)
    if res is None or not can_view_event(res.get("event_id") or ""):
        raise HTTPException(404, "Инсайт не найден")
    check_company(res["company_id"])
    return await in_thread(ask, res, body.question)

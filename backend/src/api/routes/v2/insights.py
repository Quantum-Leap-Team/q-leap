"""Разборы событий: черновик сразу, уточнение AI в фоне, предзагрузка, вопросы по разбору, PDF."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ....agent import insight_service
from ....agent.insight_agent import ask, load_insight
from ....core.news_service import get_event
from ....core.users import norm_role
from .deps import check_company, pdf_builder, pdf_response

router = APIRouter()


@router.get("/insights/{iid}/pdf")
def insight_pdf_file(iid: str):
    insight_pdf = pdf_builder("insight_pdf")
    res = load_insight(iid)
    if res is None:
        raise HTTPException(404, "Инсайт не найден")
    check_company(res["company_id"])
    return pdf_response(insight_pdf(res), f"Разбор_{res.get('company_id', '')}_{iid[:8]}.pdf")


class InsightIn(BaseModel):
    company_id: str
    event_id: str
    role: Optional[str] = "cfo"
    offline: bool = Field(False, description="Принудительно без LLM (детерминированный аналитик)")
    refresh: bool = Field(False, description="Пересчитать, даже если свежий разбор уже есть")
    sync: bool = Field(False, description="Дождаться полного разбора с LLM (без быстрого черновика)")


@router.post("/insights")
def create_insight(body: InsightIn):
    """Разбор события: готовый из кеша, иначе черновик на правилах сразу и уточнение AI в фоне."""
    check_company(body.company_id)
    if get_event(body.event_id) is None:
        raise HTTPException(404, "Событие не найдено")
    return insight_service.get_or_create(body.company_id, body.event_id, norm_role(body.role),
                                         offline=body.offline, refresh=body.refresh, sync=body.sync)


class PrefetchIn(BaseModel):
    company_id: str
    event_ids: list[str] = Field(..., max_length=3)
    role: Optional[str] = "cfo"


@router.post("/insights/prefetch")
def prefetch_insights(body: PrefetchIn):
    """Заранее готовит разборы главных событий ленты (в фоне): к моменту клика AI-разбор уже готов."""
    check_company(body.company_id)
    ids = [eid for eid in body.event_ids if get_event(eid) is not None]
    return {"started": insight_service.prefetch(body.company_id, ids, norm_role(body.role))}


@router.get("/insights/{iid}")
def get_insight(iid: str):
    res = load_insight(iid)
    if res is None:
        raise HTTPException(404, "Инсайт не найден")
    check_company(res["company_id"])
    return res


class AskIn(BaseModel):
    question: str = Field(..., min_length=2, max_length=500)


@router.post("/insights/{iid}/ask")
def ask_insight(iid: str, body: AskIn):
    res = load_insight(iid)
    if res is None:
        raise HTTPException(404, "Инсайт не найден")
    check_company(res["company_id"])
    return ask(res, body.question)

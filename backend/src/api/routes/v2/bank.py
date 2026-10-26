"""Позиция Альфа-Банка: прогнозы по темам компании, дайджест, календарь, отчёты ЦМИ."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException, Query

from ....core import bank_view
from ....core.research import get_research
from ....core.users import norm_role
from .deps import check_company, pdf_builder, pdf_response, visible_companies

router = APIRouter()


@router.get("/forecasts")
def bank_forecasts(company_id: str, limit_topics: int = Query(6, ge=1, le=12)):
    """Позиция Альфа-Банка по темам компании и отметка «банк изменил взгляд»."""
    check_company(company_id)
    return bank_view.forecasts(company_id, limit_topics=limit_topics)


@router.get("/digest")
def digest(company_id: str, period: str = Query("week", pattern="^(day|week)$"), role: Optional[str] = None,
           demo: bool = True):
    """Дайджест под роль за день или неделю, без LLM."""
    check_company(company_id)
    return bank_view.digest(company_id, norm_role(role), period=period, demo=demo)


@router.get("/digest/pdf")
def digest_pdf_file(company_id: str, period: str = Query("week", pattern="^(day|week)$"), role: Optional[str] = None,
                    demo: bool = True):
    """PDF дайджеста: скачивается сразу, без диалога печати браузера."""
    digest_pdf = pdf_builder("digest_pdf")
    data = digest(company_id, period=period, role=role, demo=demo)
    return pdf_response(digest_pdf(data), f"Дайджест_{company_id}_{period}.pdf")


@router.get("/calendar")
def calendar(company_id: Optional[str] = None, days: int = Query(90, ge=7, le=366), demo: bool = True):
    """Календарь компании: заседания ЦБ, вступление норм в силу, сроки действий и напоминания."""
    if company_id:
        check_company(company_id)
    return bank_view.calendar(company_id, visible_companies(), days=days, demo=demo)


@router.get("/research/reports")
def research_reports():
    return {"mode": get_research().mode, "items": get_research().reports()}


@router.get("/research/chunk")
def research_chunk(id: str):
    ch = get_research().get(id)
    if ch is None:
        raise HTTPException(404, "Фрагмент не найден")
    return ch

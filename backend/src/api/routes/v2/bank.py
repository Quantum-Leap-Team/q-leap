"""Позиция Альфа-Банка: прогнозы по темам компании, дайджест, календарь, отчёты ЦМИ."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException, Query

from ....core import bank_view
from ....core.research import get_research
from ....core.users import norm_role
from .deps import check_company, current_user, in_thread, include_demo, pdf_builder, pdf_response, visible_companies

router = APIRouter()


@router.get("/forecasts")
async def bank_forecasts(company_id: str, limit_topics: int = Query(6, ge=1, le=12)):
    """Позиция Альфа-Банка по темам компании и отметка «банк изменил взгляд»."""
    check_company(company_id)
    return await in_thread(bank_view.forecasts, company_id, limit_topics=limit_topics)


@router.get("/digest")
async def digest(company_id: str, period: str = Query("week", pattern="^(day|week)$"), role: Optional[str] = None,
                 demo: bool = True):
    """Дайджест под роль за день или неделю, без LLM."""
    check_company(company_id)
    return await in_thread(bank_view.digest, company_id, norm_role(role), period=period, demo=include_demo(demo))


@router.get("/digest/pdf")
async def digest_pdf_file(company_id: str, period: str = Query("week", pattern="^(day|week)$"), role: Optional[str] = None,
                          demo: bool = True):
    """PDF дайджеста: скачивается сразу, без диалога печати браузера."""
    digest_pdf = pdf_builder("digest_pdf")
    data = await digest(company_id, period=period, role=role, demo=demo)
    return pdf_response(await in_thread(digest_pdf, data), f"Дайджест_{company_id}_{period}.pdf")


@router.get("/calendar")
async def calendar(company_id: Optional[str] = None, days: int = Query(90, ge=7, le=366),
                   demo: bool = True, role: Optional[str] = None):
    """Календарь компании: заседания ЦБ, вступление норм в силу, сроки действий и напоминания."""
    if company_id:
        check_company(company_id)
    return await bank_view.calendar(company_id, visible_companies(), days=days, demo=include_demo(demo),
                                    role=norm_role(role or current_user().get("role")))


@router.get("/research/reports")
async def research_reports():
    research = await in_thread(get_research)
    return {"mode": research.mode, "items": research.reports()}


@router.get("/research/chunk")
async def research_chunk(id: str):
    ch = (await in_thread(get_research)).get(id)
    if ch is None:
        raise HTTPException(404, "Фрагмент не найден")
    return ch

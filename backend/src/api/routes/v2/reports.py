"""Сводки за период и история отчётов."""

from __future__ import annotations

from typing import Annotated, Optional

from fastapi import APIRouter, HTTPException, Query

from ....agent.brief_signals import expand_saved_brief, legacy_summary
from ....agent.period_brief import build_period_brief, load_brief, weekly_brief
from ....agent.report_history import collect_history
from .deps import check_company, failed_request, role_for_view, in_thread, pdf_builder, pdf_response, visible_companies
from ..schemas import BriefIn

router = APIRouter()


@router.post("/period-brief")
async def period_brief(body: BriefIn):
    """Сводка за период (LLM): объединяет значимые события окна в сюжеты для компании."""
    check_company(body.company_id)
    role = role_for_view(body.role)
    try:
        if body.period == "week" and not body.sync:
            return await in_thread(weekly_brief, body.company_id, role, body.demo, refresh=body.refresh)
        return await in_thread(build_period_brief, body.company_id, role, body.period,
                                  include_demo=body.demo, refresh=body.refresh, two_phase=not body.sync)
    except Exception as exc:
        raise failed_request(500, "Не удалось собрать сводку", exc) from exc


@router.get("/briefs/{bid}")
async def get_brief(bid: str):
    res = await in_thread(load_brief, bid)
    if res is None:
        raise HTTPException(404, "Сводка не найдена")
    check_company(res["company_id"])
    if res.get("status") == "draft":
        return res
    if "executive" in res:
        return expand_saved_brief(res)
    return {**res, "executive": legacy_summary(res)}


@router.get("/briefs/{bid}/pdf")
async def brief_pdf_file(bid: str):
    res = await in_thread(load_brief, bid)
    if res is None:
        raise HTTPException(404, "Сводка не найдена")
    check_company(res["company_id"])
    if res.get("status") == "draft":
        raise HTTPException(409, "Сводка ещё готовится")
    return pdf_response(await in_thread(pdf_builder("brief_pdf"), expand_saved_brief(res)), f"Сводка_{res.get('company_id', '')}_{res.get('period', '')}.pdf")


@router.get("/history")
async def history(
    company_id: Optional[str] = None,
    q: Annotated[Optional[str], Query(max_length=200, description="Поиск по заголовку, новости, источнику, компании и роли")] = None,
    kind: Annotated[Optional[str], Query(pattern="^(all|insight|brief)$", description="Тип отчёта: all | insight | brief")] = None,
    impact: Annotated[Optional[str], Query(pattern="^(all|risk|opportunity|mixed|watch)$", description="Влияние: all | risk | opportunity | mixed | watch")] = None,
    mode: Annotated[Optional[str], Query(pattern="^(all|llm|deterministic)$", description="Режим генерации: all | llm | deterministic")] = None,
    days: Annotated[Optional[int], Query(ge=1, le=365, description="Только отчёты за последние N дней")] = None,
    limit: Annotated[int, Query(ge=1, le=300)] = 100,
):
    """История разборов и сводок с поиском и фильтрами: новые сверху."""
    if company_id:
        check_company(company_id)
    return await in_thread(collect_history, visible=visible_companies(), company_id=company_id,
                           q=q, kind=kind, impact=impact, mode=mode, days=days, limit=limit)

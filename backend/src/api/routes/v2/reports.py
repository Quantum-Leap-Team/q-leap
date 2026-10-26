"""Сводки за период и история отчётов."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from ....agent.insight_agent import history_item, list_insights
from ....agent.period_brief import build_period_brief, list_briefs, load_brief
from ....core.periods import PERIODS
from ....core.users import norm_role
from .deps import check_company, in_thread, pdf_builder, pdf_response, visible_companies

router = APIRouter()


class BriefIn(BaseModel):
    company_id: str
    role: Optional[str] = None
    period: str = Field("week", description="hour | day | week | month")
    demo: bool = True
    refresh: bool = False
    sync: bool = Field(False, description="Дождаться AI-синтеза (без быстрого черновика)")


@router.post("/period-brief")
async def period_brief(body: BriefIn):
    """Сводка за период (LLM): объединяет значимые события окна в сюжеты для компании."""
    check_company(body.company_id)
    if body.period not in PERIODS:
        raise HTTPException(422, "period: hour | day | week | month")
    try:
        return await in_thread(build_period_brief, body.company_id, norm_role(body.role), body.period,
                                  include_demo=body.demo, refresh=body.refresh, two_phase=not body.sync)
    except Exception as exc:
        raise HTTPException(500, f"Не удалось собрать сводку: {exc}")


@router.get("/briefs/{bid}")
async def get_brief(bid: str):
    res = await in_thread(load_brief, bid)
    if res is None:
        raise HTTPException(404, "Сводка не найдена")
    check_company(res["company_id"])
    return res


@router.get("/briefs/{bid}/pdf")
async def brief_pdf_file(bid: str):
    brief_pdf = pdf_builder("brief_pdf")
    res = await in_thread(load_brief, bid)
    if res is None:
        raise HTTPException(404, "Сводка не найдена")
    check_company(res["company_id"])
    return pdf_response(await in_thread(brief_pdf, res), f"Сводка_{res.get('company_id', '')}_{res.get('period', '')}.pdf")


@router.get("/history")
async def history(company_id: Optional[str] = None, limit: int = Query(100, ge=1, le=300)):
    """История разборов и сводок: новые сверху."""
    items = await in_thread(lambda: list_briefs() + [history_item(d) for d in list_insights()])
    if company_id:
        check_company(company_id)
        items = [x for x in items if x["company_id"] == company_id]
    elif (mine := visible_companies()) is not None:
        items = [x for x in items if x["company_id"] in mine]
    items.sort(key=lambda x: x.get("created_at") or "", reverse=True)
    return {"total": len(items), "items": items[:limit]}

"""Сводки за период и история отчётов."""

from __future__ import annotations

import json
from typing import Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from ....agent.insight_agent import INSIGHTS_DIR
from ....agent.period_brief import build_period_brief, list_briefs, load_brief
from ....core.periods import PERIODS
from .deps import ACCESS_SCOPE, check_company, norm_role, pdf_builder, pdf_response, user_companies

router = APIRouter()


class BriefIn(BaseModel):
    company_id: str
    role: Optional[str] = None
    period: str = Field("week", description="hour | day | week | month")
    demo: bool = True
    refresh: bool = False
    sync: bool = Field(False, description="Дождаться AI-синтеза (без быстрого черновика)")


@router.post("/period-brief")
def period_brief(body: BriefIn):
    """Сводка за период (LLM): объединяет значимые события окна в сюжеты для компании."""
    check_company(body.company_id)
    if body.period not in PERIODS:
        raise HTTPException(422, "period: hour | day | week | month")
    try:
        return build_period_brief(body.company_id, norm_role(body.role), body.period,
                                  include_demo=body.demo, refresh=body.refresh, two_phase=not body.sync)
    except Exception as exc:
        raise HTTPException(500, f"Не удалось собрать сводку: {exc}")


@router.get("/briefs/{bid}")
def get_brief(bid: str):
    res = load_brief(bid)
    if res is None:
        raise HTTPException(404, "Сводка не найдена")
    check_company(res["company_id"])
    return res


@router.get("/briefs/{bid}/pdf")
def brief_pdf_file(bid: str):
    brief_pdf = pdf_builder("brief_pdf")
    res = load_brief(bid)
    if res is None:
        raise HTTPException(404, "Сводка не найдена")
    check_company(res["company_id"])
    return pdf_response(brief_pdf(res), f"Сводка_{res.get('company_id', '')}_{res.get('period', '')}.pdf")


@router.get("/history")
def history(company_id: Optional[str] = None, limit: int = Query(100, ge=1, le=300)):
    """История разборов и сводок: новые сверху."""
    items = list_briefs()
    if INSIGHTS_DIR.exists():
        for p in INSIGHTS_DIR.glob("ins_*.json"):
            try:
                d = json.loads(p.read_text(encoding="utf-8"))
            except Exception:
                continue
            ev = d.get("event") or {}
            items.append({"type": "insight", "id": d["id"], "company_id": d.get("company_id"),
                          "created_at": d.get("created_at"), "title": d.get("headline"), "impact": d.get("impact"),
                          "event_title": ev.get("title"), "source_tag": ev.get("source_tag"), "link": ev.get("link"),
                          "role_label": d.get("role_label"), "mode": d.get("mode")})
    if company_id:
        items = [x for x in items if x["company_id"] == company_id]
    elif ACCESS_SCOPE.get() == "mine":
        mine = {x["id"] for x in user_companies()}
        items = [x for x in items if x["company_id"] in mine]
    items.sort(key=lambda x: x.get("created_at") or "", reverse=True)
    return {"total": len(items), "items": items[:limit]}

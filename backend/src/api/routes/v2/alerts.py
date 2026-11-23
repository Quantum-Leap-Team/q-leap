"""Проактивные правила алертов и оценка сработавших триггеров мониторинга."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from ....core import alerts as alert_svc
from ....core.feed import company_feed
from ....core.periods import DEFAULT_PERIOD, normalize as norm_period
from ....core.users import norm_role
from .deps import check_company, current_user, in_thread, visible_companies

router = APIRouter()


class AlertRuleIn(BaseModel):
    company_id: str
    name: str = Field(..., min_length=3, max_length=160)
    factor: str = Field("any", max_length=40)
    min_relevance: int = Field(65, ge=20, le=95)
    impact_filter: str = Field("risk", pattern="^(risk|opportunity|any)$")
    channel: str = Field("in_app", pattern="^(in_app|push|email)$")


class AlertRulePatch(BaseModel):
    enabled: Optional[bool] = None
    min_relevance: Optional[int] = Field(None, ge=20, le=95)


@router.get("/alerts/rules")
async def list_alert_rules(company_id: Optional[str] = None):
    """Список правил алертов и готовые шаблоны для CFO / Казначея / Собственника."""
    if company_id:
        check_company(company_id)
    rules = await alert_svc.list_rules(visible_companies(), company_id=company_id)
    return {"items": rules, "templates": alert_svc.ALERT_TEMPLATES}


@router.post("/alerts/rules")
async def create_alert_rule(body: AlertRuleIn):
    check_company(body.company_id)
    rule, dup = await alert_svc.add_rule(
        body.company_id,
        body.name.strip(),
        factor=body.factor,
        min_relevance=body.min_relevance,
        impact_filter=body.impact_filter,
        channel=body.channel,
        created_by=current_user()["login"],
    )
    return {"rule": rule, "duplicate": dup}


@router.patch("/alerts/rules/{rule_id}")
async def patch_alert_rule(rule_id: int, body: AlertRulePatch):
    rule = await alert_svc.update_rule(
        rule_id,
        visible_companies(),
        enabled=body.enabled,
        min_relevance=body.min_relevance,
    )
    if not rule:
        raise HTTPException(404, "Правило не найдено")
    return {"rule": rule}


@router.delete("/alerts/rules/{rule_id}")
async def remove_alert_rule(rule_id: int):
    if not await alert_svc.delete_rule(rule_id, visible_companies()):
        raise HTTPException(404, "Правило не найдено")
    return {"ok": True}


@router.get("/alerts/evaluate")
async def evaluate_alerts(
    company_id: str,
    period: str = Query(DEFAULT_PERIOD),
    role: Optional[str] = None,
    demo: bool = True,
):
    """Оценка активных правил алертов по текущей ленте компании."""
    check_company(company_id)
    rules = await alert_svc.list_rules(visible_companies(), company_id=company_id)
    if not rules:
        return {"company_id": company_id, "rules_count": 0, "triggered": []}
    feed = await in_thread(company_feed, company_id, norm_role(role), norm_period(period), limit=80, demo=demo)
    triggered = alert_svc.evaluate_rules(rules, feed["items"])
    return {"company_id": company_id, "rules_count": len(rules), "triggered": triggered}

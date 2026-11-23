"""
Проактивные правила алертов и триггеры мониторинга (Kyriba TAI / Bloomberg ASKB style).

Позволяют руководителю / CFO настроить пороговые правила мониторинга по факторам,
значимости и типу влияния, а также мгновенно оценивать сработавшие алерты по текущей ленте.
"""

from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlalchemy import delete, select

from ..db.engine import session
from ..db.models import AlertRule
from .taxonomy import FACTORS

ALERT_TEMPLATES = [
    {
        "id": "tpl_rate",
        "name": "Риск по ключевой ставке / ОФЗ (≥ 65)",
        "factor": "key_rate",
        "min_relevance": 65,
        "impact_filter": "risk",
        "channel": "in_app",
        "role_hint": "CFO / Казначей",
    },
    {
        "id": "tpl_fx",
        "name": "Валютный и импортный шок (≥ 60)",
        "factor": "fx_rub",
        "min_relevance": 60,
        "impact_filter": "risk",
        "channel": "in_app",
        "role_hint": "Казначей / ВЭД",
    },
    {
        "id": "tpl_reg",
        "name": "Налоги, пошлины и регулирование (≥ 60)",
        "factor": "tax_regulation",
        "min_relevance": 60,
        "impact_filter": "any",
        "channel": "in_app",
        "role_hint": "Главбух / Юрист",
    },
    {
        "id": "tpl_critical",
        "name": "Любой критический риск для бизнеса (≥ 75)",
        "factor": "any",
        "min_relevance": 75,
        "impact_filter": "risk",
        "channel": "push",
        "role_hint": "Гендиректор / Собственник",
    },
]


def _dict(row: AlertRule) -> dict:
    out = {c.name: getattr(row, c.name) for c in row.__table__.columns}
    out = {k: v.isoformat(timespec="seconds") if isinstance(v, datetime) else v for k, v in out.items()}
    factor_code = out.get("factor") or "any"
    out["factor_label"] = "Любой фактор" if factor_code == "any" else FACTORS.get(factor_code, {}).get("short", factor_code)
    return out


def _visible(companies: Optional[set[str]]):
    return AlertRule.company_id.in_(companies) if companies is not None else True


async def list_rules(companies: Optional[set[str]] = None, company_id: Optional[str] = None) -> list[dict]:
    async with session() as s:
        stmt = select(AlertRule).where(_visible(companies))
        if company_id:
            stmt = stmt.where(AlertRule.company_id == company_id)
        rows = (await s.scalars(stmt.order_by(AlertRule.id.desc()))).all()
    return [_dict(r) for r in rows]


async def add_rule(
    company_id: str,
    name: str,
    *,
    factor: str = "any",
    min_relevance: int = 65,
    impact_filter: str = "risk",
    channel: str = "in_app",
    created_by: str = "",
) -> tuple[dict, bool]:
    async with session() as s:
        dup = await s.scalar(
            select(AlertRule).where(
                AlertRule.company_id == company_id,
                AlertRule.factor == factor,
                AlertRule.min_relevance == min_relevance,
                AlertRule.impact_filter == impact_filter,
            )
        )
        if dup:
            return _dict(dup), True
        rule = AlertRule(
            company_id=company_id,
            name=name,
            factor=factor,
            min_relevance=min_relevance,
            impact_filter=impact_filter,
            channel=channel,
            enabled=True,
            created_by=created_by,
            created_at=datetime.now().replace(microsecond=0),
        )
        s.add(rule)
        await s.flush()
        return _dict(rule), False


async def update_rule(
    rule_id: int,
    companies: Optional[set[str]],
    *,
    enabled: Optional[bool] = None,
    min_relevance: Optional[int] = None,
) -> Optional[dict]:
    async with session() as s:
        rule = await s.scalar(select(AlertRule).where(AlertRule.id == rule_id, _visible(companies)))
        if not rule:
            return None
        if enabled is not None:
            rule.enabled = enabled
        if min_relevance is not None:
            rule.min_relevance = min_relevance
        await s.flush()
        return _dict(rule)


async def delete_rule(rule_id: int, companies: Optional[set[str]]) -> bool:
    async with session() as s:
        res = await s.execute(delete(AlertRule).where(AlertRule.id == rule_id, _visible(companies)))
        return res.rowcount > 0


def evaluate_rules(rules: list[dict], feed_items: list[dict]) -> list[dict]:
    """Проверяет активные правила на событиях ленты и возвращает список сработавших алертов."""
    triggered: list[dict] = []
    for rule in rules:
        if not rule.get("enabled", True):
            continue
        factor = rule.get("factor", "any")
        min_rel = int(rule.get("min_relevance", 65))
        imp_f = rule.get("impact_filter", "risk")

        matches = []
        for x in feed_items:
            if x.get("relevance", 0) < min_rel:
                continue
            imp = x.get("impact", "watch")
            if imp_f == "risk" and imp not in ("risk", "mixed"):
                continue
            if imp_f == "opportunity" and imp != "opportunity":
                continue
            if factor != "any":
                ev_factors = {f.get("factor") for f in (x.get("event", {}).get("factors") or [])}
                reason_factors = {r.get("factor") for r in (x.get("reasons") or []) if r.get("type") == "factor"}
                if factor not in (ev_factors | reason_factors):
                    continue
            matches.append(
                {
                    "event_id": x["event"]["id"],
                    "title": x["event"]["title"],
                    "relevance": x["relevance"],
                    "impact": imp,
                    "published": x["event"].get("published"),
                }
            )
        if matches:
            triggered.append(
                {
                    "rule_id": rule["id"],
                    "rule_name": rule["name"],
                    "factor": factor,
                    "factor_label": rule.get("factor_label", factor),
                    "min_relevance": min_rel,
                    "matches_count": len(matches),
                    "top_matches": matches[:3],
                }
            )
    return triggered

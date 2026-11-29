"""Компании: каталог, демо-набор, контекст, отраслевой бенчмарк, уязвимость контрагентов, сводная лента и матрица холдинга."""

from __future__ import annotations

import asyncio
import time
from typing import Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from ....core import usage
from ....core.companies import counterparty_detail, search_companies, sector_benchmark
from ....core.context import build_context, get_profile_overrides, save_profile_overrides
from ....core.executive_tools import (
    build_business_network,
    build_radar_360,
    derive_preset_from_event,
    simulate_profit_impact,
)
from ....core.feed import invalidate_portfolio_cache, portfolio_feed, portfolio_matrix
from ....core.periods import DEFAULT_PERIOD, normalize as norm_period
from ....core.taxonomy import FACTORS
from ....core.users import DEMO_ROLE, norm_role
from .deps import check_company, current_user, in_thread, user_companies
from ..schemas import FeedPeriod, Role

router = APIRouter()


async def _portfolio_feedback(companies: list[dict]) -> dict[str, dict]:
    ids = [c["id"] for c in companies]
    prefs = await asyncio.gather(*(usage.load_feedback_adjustments(uid, include_hides=False) for uid in ids))
    return dict(zip(ids, prefs))


@router.get("/companies")
async def companies(
    segment: str = Query("large", description="large | all"),
    q: Optional[str] = None,
    size_band: Optional[str] = Query(None, description="large | medium | small"),
    limit: int = Query(40, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    return await in_thread(search_companies, segment, q=q, size_band=size_band, limit=limit, offset=offset)


@router.get("/companies/demo")
async def demo_companies():
    """Компании текущего пользователя: лента у каждой своя."""
    return {"items": user_companies()}


@router.get("/portfolio")
async def portfolio(
    period: FeedPeriod = Query(DEFAULT_PERIOD),
    role: Role | None = None,
    demo: bool = True,
    limit: int = Query(40, ge=1, le=100),
):
    """Сводная лента по всем компаниям пользователя: одно событие — один раз, с перечнем затронутых компаний."""
    t0 = time.perf_counter()
    user = current_user()
    eff_role = norm_role(role or user.get("role") or DEMO_ROLE)
    companies = user_companies()
    out = await in_thread(
        portfolio_feed,
        user["login"],
        companies,
        eff_role,
        norm_period(period),
        demo=demo,
        limit=limit,
        feedback_by_company=await _portfolio_feedback(companies),
    )
    return {**out, "elapsed_ms": int((time.perf_counter() - t0) * 1000)}


@router.get("/portfolio/matrix")
async def portfolio_risk_matrix(
    period: FeedPeriod = Query("week"),
    role: Role | None = None,
    demo: bool = True,
    max_events: int = Query(8, ge=3, le=15),
    max_factors: int = Query(7, ge=3, le=12),
):
    """Матрица рисков холдинга (Companies × Events и Companies × Macro Factors с оценкой ₽ под риском)."""
    t0 = time.perf_counter()
    user = current_user()
    eff_role = norm_role(role or user.get("role") or DEMO_ROLE)
    companies = user_companies()
    out = await in_thread(
        portfolio_matrix,
        user["login"],
        companies,
        eff_role,
        norm_period(period),
        demo=demo,
        max_events=max_events,
        max_factors=max_factors,
        feedback_by_company=await _portfolio_feedback(companies),
    )
    return {**out, "elapsed_ms": int((time.perf_counter() - t0) * 1000)}


@router.get("/companies/{uid}/context")
async def company_context(uid: str, role: Role | None = None):
    check_company(uid)
    return await in_thread(build_context, uid, role=norm_role(role))


class ProfileOverridesIn(BaseModel):
    has_credit: Optional[bool] = None
    floating_rate: Optional[bool] = None
    has_fts: Optional[bool] = None
    has_china_fts: Optional[bool] = None
    has_deposits: Optional[bool] = None
    trade_mode: Optional[str] = None
    currencies: list[str] = Field(default_factory=list)
    trade_countries: list[str] = Field(default_factory=list)
    import_share_pct: Optional[int] = Field(None, ge=0, le=100)
    fx_revenue_share_pct: Optional[int] = Field(None, ge=0, le=100)
    key_costs: list[str] = Field(default_factory=list)
    note: str = Field("", max_length=300)


@router.get("/companies/{uid}/profile-overrides")
async def read_profile_overrides(uid: str):
    """Текущие пользовательские уточнения профиля компании."""
    check_company(uid)
    return {"company_id": uid, "overrides": await in_thread(get_profile_overrides, uid)}


@router.put("/companies/{uid}/profile-overrides")
async def write_profile_overrides(uid: str, body: ProfileOverridesIn):
    """Заменяет уточнения профиля целиком. Пропущенные поля очищаются."""
    check_company(uid)
    saved = await in_thread(save_profile_overrides, uid, body.model_dump(exclude_none=True))
    invalidate_portfolio_cache(uid)
    ctx = await in_thread(build_context, uid)
    return {
        "company_id": uid,
        "overrides": saved,
        "profile_flags": ctx["company"]["profile_flags"],
        "exposures_count": len(ctx["exposures"]),
    }


@router.get("/companies/{uid}/benchmark")
async def company_benchmark(uid: str):
    """Отраслевой бенчмарк компании по базе 85k профилей: перцентиль выручки и проникновение продуктов банка."""
    check_company(uid)
    return await in_thread(sector_benchmark, uid)


@router.get("/companies/{uid}/counterparty/{cp_id}")
async def company_counterparty_detail(
    uid: str,
    cp_id: str,
    period: str = Query("month"),
    demo: bool = True,
):
    """Детальный профиль уязвимости контрагента / компании группы: доля потока, концентрация, факторы и события."""
    check_company(uid)
    res = await in_thread(counterparty_detail, uid, cp_id, period=norm_period(period), demo=demo)
    if res is None:
        raise HTTPException(404, f"Контрагент {cp_id} не найден среди связей компании {uid}")
    return res


@router.get("/companies/{uid}/radar360")
async def company_radar_360(
    uid: str,
    period: FeedPeriod = Query(DEFAULT_PERIOD),
    role: Role | None = None,
    demo: bool = True,
    event_id: Optional[str] = None,
):
    """Круговой локатор 360° по 5 сферам, дуэль с конкурентами отрасли (85k база) и витрина «Деньги на столе»."""
    check_company(uid)
    user = current_user()
    eff_role = norm_role(role or user.get("role") or DEMO_ROLE)
    return await in_thread(
        build_radar_360,
        uid,
        role=eff_role,
        period=norm_period(period),
        demo=demo,
        event_id=event_id,
    )


@router.get("/companies/{uid}/network-radar")
async def company_network_radar(
    uid: str,
    period: FeedPeriod = Query("week"),
    role: Role | None = None,
    demo: bool = True,
):
    """Живая карта связей бизнеса: поставщики, покупатели, рублёвые потоки, каскад Tier-2 и 3 надёжные замены."""
    check_company(uid)
    user = current_user()
    eff_role = norm_role(role or user.get("role") or DEMO_ROLE)
    return await in_thread(
        build_business_network,
        uid,
        role=eff_role,
        period=norm_period(period),
        demo=demo,
    )


class ProfitSimulationIn(BaseModel):
    key_rate_bp: int = Field(100, ge=-500, le=800)
    fx_pct: int = Field(6, ge=-25, le=50)
    logistics_pct: int = Field(7, ge=-20, le=50)
    demand_pct: int = Field(-2, ge=-35, le=35)
    event_id: Optional[str] = None
    use_event_preset: bool = False


@router.post("/companies/{uid}/simulate")
async def company_profit_simulation(uid: str, body: ProfitSimulationIn):
    """Калькулятор удара по прибыли и денежному потоку с живыми ползунками и сценариями ЦМИ."""
    check_company(uid)
    kr, fx, log, dem = body.key_rate_bp, body.fx_pct, body.logistics_pct, body.demand_pct
    if body.use_event_preset and body.event_id:
        derived = await in_thread(derive_preset_from_event, body.event_id)
        if derived:
            kr = derived["key_rate_bp"]
            fx = derived["fx_pct"]
            log = derived["logistics_pct"]
            dem = derived["demand_pct"]
    return await in_thread(
        simulate_profit_impact,
        uid,
        key_rate_bp=kr,
        fx_pct=fx,
        logistics_pct=log,
        demand_pct=dem,
        event_id=body.event_id,
    )


@router.get("/factors")
async def factors():
    return FACTORS

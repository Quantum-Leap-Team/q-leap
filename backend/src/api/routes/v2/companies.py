"""Компании: каталог, демо-набор, контекст, отраслевой бенчмарк, уязвимость контрагентов, сводная лента и матрица холдинга."""

from __future__ import annotations

import time
from datetime import date
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from ....core.companies import counterparty_detail, search_companies, sector_benchmark
from ....core.context import build_context, get_profile_overrides, save_profile_overrides
from ....core.feed import invalidate_portfolio_cache, portfolio_feed, portfolio_matrix
from ....core.periods import DEFAULT_PERIOD, normalize as norm_period
from ....core.taxonomy import FACTORS
from ....core.users import DEMO_ROLE, norm_role
from .deps import check_company, current_user, in_thread, include_demo, user_companies, visible_companies

router = APIRouter()


@router.get("/companies")
async def companies(
    segment: str = Query("large", description="large | all"),
    q: Optional[str] = None,
    size_band: Optional[str] = Query(None, description="large | medium | small"),
    limit: int = Query(40, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    return await in_thread(search_companies, segment, q=q, size_band=size_band, limit=limit, offset=offset, visible=visible_companies())


@router.get("/companies/demo")
async def demo_companies():
    """Компании текущего пользователя: лента у каждой своя."""
    return {"items": user_companies()}


@router.get("/portfolio")
async def portfolio(
    period: str = Query(DEFAULT_PERIOD),
    role: Optional[str] = None,
    demo: bool = True,
    limit: int = Query(40, ge=1, le=100),
):
    """Сводная лента по всем компаниям пользователя: одно событие — один раз, с перечнем затронутых компаний."""
    t0 = time.time()
    user = current_user()
    eff_role = norm_role(role or user.get("role") or DEMO_ROLE)
    out = await in_thread(
        portfolio_feed,
        user["login"],
        user_companies(),
        eff_role,
        norm_period(period),
        demo=include_demo(demo),
        limit=limit,
    )
    return {**out, "elapsed_ms": int((time.time() - t0) * 1000)}


@router.get("/portfolio/matrix")
async def portfolio_risk_matrix(
    period: str = Query("week"),
    role: Optional[str] = None,
    demo: bool = True,
    max_events: int = Query(8, ge=3, le=15),
    max_factors: int = Query(7, ge=3, le=12),
):
    """Матрица рисков холдинга (Companies × Events и Companies × Macro Factors с оценкой ₽ под риском)."""
    t0 = time.time()
    user = current_user()
    eff_role = norm_role(role or user.get("role") or DEMO_ROLE)
    out = await in_thread(
        portfolio_matrix,
        user["login"],
        user_companies(),
        eff_role,
        norm_period(period),
        demo=include_demo(demo),
        max_events=max_events,
        max_factors=max_factors,
    )
    return {**out, "elapsed_ms": int((time.time() - t0) * 1000)}


@router.get("/companies/{uid}/context")
async def company_context(uid: str, role: Optional[str] = None):
    check_company(uid)
    ctx = await in_thread(build_context, uid, role=norm_role(role))
    profile = await in_thread(get_profile_overrides, uid)
    ctx["company"] = {**ctx["company"], "user_overrides": profile, "has_user_overrides": bool(profile)}
    return ctx


class FxPaymentIn(BaseModel):
    amount: float = Field(gt=0, le=1e12)
    currency: Literal["USD", "EUR", "CNY"]
    due: date
    base_rate: float = Field(gt=0, le=100_000)
    alert_pct: Optional[float] = Field(None, ge=1.5, le=50)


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
    next_fx_payment: Optional[FxPaymentIn] = None
    note: str = Field("", max_length=300)


@router.get("/companies/{uid}/profile-overrides")
async def read_profile_overrides(uid: str):
    """Текущие пользовательские уточнения профиля компании."""
    check_company(uid)
    return {"company_id": uid, "overrides": await in_thread(get_profile_overrides, uid)}


@router.put("/companies/{uid}/profile-overrides")
async def write_profile_overrides(uid: str, body: ProfileOverridesIn):
    """Сохраняет уточнения профиля компании («Уточнить профиль бизнеса») и пересчитывает флаги/экспозиции."""
    check_company(uid)
    saved = await in_thread(save_profile_overrides, uid, body.model_dump(mode="json", exclude_none=True))
    invalidate_portfolio_cache()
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
    res = await in_thread(counterparty_detail, uid, cp_id, period=norm_period(period), demo=include_demo(demo))
    if res is None:
        raise HTTPException(404, f"Контрагент {cp_id} не найден среди связей компании {uid}")
    return res


@router.get("/factors")
async def factors():
    return FACTORS

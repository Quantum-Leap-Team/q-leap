"""Компании: каталог, демо-набор, контекст компании, сводная лента по всем компаниям пользователя, факторы."""

from __future__ import annotations

import time
from typing import Optional

from fastapi import APIRouter, Query

from ....core.companies import search_companies
from ....core.context import build_context
from ....core.feed import portfolio_feed
from ....core.periods import DEFAULT_PERIOD, normalize as norm_period
from ....core.taxonomy import FACTORS
from ....core.users import DEMO_ROLE, norm_role
from .deps import check_company, current_user, in_thread, user_companies

router = APIRouter()


@router.get("/companies")
async def companies(segment: str = Query("large", description="large | all"),
                    q: Optional[str] = None, size_band: Optional[str] = Query(None, description="large | medium | small"),
                    limit: int = Query(40, ge=1, le=200), offset: int = Query(0, ge=0)):
    return await in_thread(search_companies, segment, q=q, size_band=size_band, limit=limit, offset=offset)


@router.get("/companies/demo")
async def demo_companies():
    """Компании текущего пользователя: лента у каждой своя."""
    return {"items": user_companies()}


@router.get("/portfolio")
async def portfolio(period: str = Query(DEFAULT_PERIOD), demo: bool = True, limit: int = Query(40, ge=1, le=100)):
    """Сводная лента по всем компаниям пользователя: одно событие — один раз, с перечнем затронутых компаний."""
    t0 = time.time()
    out = await in_thread(portfolio_feed, current_user()["login"], user_companies(), DEMO_ROLE, norm_period(period),
                          demo=demo, limit=limit)
    return {**out, "elapsed_ms": int((time.time() - t0) * 1000)}


@router.get("/companies/{uid}/context")
async def company_context(uid: str, role: Optional[str] = None):
    check_company(uid)
    return await in_thread(build_context, uid, role=norm_role(role))


@router.get("/factors")
async def factors():
    return FACTORS

"""
Жизненный цикл приложения: пул потоков, миграции БД, прогрев данных и корректная остановка.

Прогрев запускает фоновые потоки (dense-индекс, эмбеддинги событий, RSS, разметка тем) —
все они регистрируют свои handles и останавливаются в _stop_background_threads с таймаутом.
"""

from __future__ import annotations

import asyncio
import logging
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager

from fastapi import FastAPI

from ..config import get_settings
from ..db import migrate

_CFG = get_settings()
THREAD_POOL = _CFG.thread_pool
SHUTDOWN_TIMEOUT = _CFG.shutdown_timeout_sec

logger = logging.getLogger("qleap.api")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Старт: пул потоков, миграции БД (alembic upgrade head), затем прогрев данных в пуле потоков."""
    app.state.warmed_up = False
    executor = ThreadPoolExecutor(max_workers=THREAD_POOL, thread_name_prefix="qleap")
    asyncio.get_running_loop().set_default_executor(executor)
    try:
        await migrate.upgrade()
        app.state.warmed_up = await asyncio.to_thread(_warmup)
        yield
    finally:
        app.state.warmed_up = False
        await _shutdown(executor)


async def _shutdown(executor: ThreadPoolExecutor) -> None:
    """Остановка: фоновые потоки (RSS, разметка тем, dense-индекс) — с таймаутом, затем пул потоков."""
    if not await asyncio.to_thread(_stop_background_threads):
        logger.warning("фоновые потоки не остановились за %s с", SHUTDOWN_TIMEOUT)
    executor.shutdown(wait=False, cancel_futures=True)


def _stop_background_threads() -> bool:
    from ..agent import date_checker, triage
    from ..core.news_service import stop_auto_refresh
    from ..core.research import get_research
    rss = stop_auto_refresh(SHUTDOWN_TIMEOUT / 2)
    research = get_research().shutdown(SHUTDOWN_TIMEOUT / 2)
    dates = date_checker.stop_background(SHUTDOWN_TIMEOUT / 2)
    return triage.stop_background(SHUTDOWN_TIMEOUT / 2) and rss and research and dates


def _warmup() -> bool:
    """Прогрев: профили, граф, индекс аналитики и классификация событий — до первого запроса."""
    try:
        from ..core.data import get_store
        from ..core.news_service import all_events
        from ..core.research import get_research
        from ..core.users import demo_users
        get_store()
        demo_users()
        # события собираются (и кешируются) один раз — дальше по прогреву только переиспользуем
        events = all_events()
        # dense-индекс считается фоновым потоком; он зарегистрирован и останавливается при shutdown
        get_research()._ensure_dense()
        from ..core import semantic
        from ..core.news_service import start_auto_refresh
        semantic.warm_async(lambda: [e for e in events if not e.get("duplicate_of")])
        start_auto_refresh()
        from ..agent import date_checker, triage
        # провайдер живой (не снапшот): фоновая разметка должна видеть события, пришедшие после старта
        triage.start_background(lambda: all_events(include_demo=False))
        # гибридные даты (задача #37): серая зона правил верифицируется LLM в фоне и попадает в календарь только подтверждённой
        date_checker.start_background(lambda: all_events(include_demo=False))
        from ..core import risk
        from ..core.periods import in_window, now_utc
        now = now_utc()
        for per in ("week", "month", "day"):
            risk.distribution(per, in_window(events, per, now), now)
    except Exception:
        logger.exception("прогрев не завершён")
        return False
    return True

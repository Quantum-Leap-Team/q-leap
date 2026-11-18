from __future__ import annotations

import asyncio
import logging
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager

from fastapi import FastAPI

from ..db import migrate
from ..hub import coordinator as hub_coordinator
from .config import settings

logger = logging.getLogger("qleap.api")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Старт: пул потоков, миграции БД (alembic upgrade head), затем прогрев данных в пуле потоков."""
    app.state.warmed_up = False
    # Пул по умолчанию у asyncio — CPU+4 потоков: на 2-ядерном сервере несколько медленных запросов
    # (сводная лента, LLM) занимали его целиком и все страницы ждали. 40 — как у синхронных роутов FastAPI.
    executor = ThreadPoolExecutor(max_workers=settings.thread_pool, thread_name_prefix="qleap")
    asyncio.get_running_loop().set_default_executor(executor)
    hub_loop = None
    try:
        await migrate.upgrade()
        app.state.warmed_up = await asyncio.to_thread(_warmup)
        hub_loop = asyncio.create_task(hub_coordinator.loop(), name="hub-coordinator")  # координатор хаба агентов (HUB_COORDINATOR_SEC)
        yield
    finally:
        app.state.warmed_up = False
        await _shutdown(hub_loop, executor)


async def _shutdown(hub_loop, executor: ThreadPoolExecutor) -> None:
    timeout = settings.shutdown_timeout
    if hub_loop is not None:
        hub_loop.cancel()
        await asyncio.wait({hub_loop}, timeout=timeout)
        if not hub_loop.done():
            logger.warning("координатор хаба не остановился за %s с", timeout)
        elif not hub_loop.cancelled() and hub_loop.exception() is not None:
            logger.error("координатор хаба завершился с ошибкой", exc_info=hub_loop.exception())
    stopped = await asyncio.to_thread(_stop_background_threads)
    if not stopped:
        logger.warning("фоновые потоки не остановились за отведённое время")
    executor.shutdown(wait=False, cancel_futures=True)


def _stop_background_threads() -> bool:
    from ..agent import triage
    from ..core.news_service import stop_auto_refresh
    rss = stop_auto_refresh(settings.shutdown_timeout / 2)
    return triage.stop_background(settings.shutdown_timeout / 2) and rss


def _warmup() -> bool:
    """Прогрев: профили, граф, индекс аналитики и классификация событий — до первого запроса."""
    try:
        from ..core.data import get_store
        from ..core.news_service import all_events
        from ..core.research import get_research
        from ..core.users import demo_users
        get_store()
        demo_users()
        all_events()
        # Модель эмбеддингов грузится в фоне: сервис сразу отвечает (BM25),
        # а гибридный поиск включается, как только модель готова.
        import threading
        threading.Thread(target=get_research()._ensure_dense, daemon=True).start()
        from ..core import semantic
        from ..core.news_service import start_auto_refresh
        semantic.warm_async(lambda: [e for e in all_events() if not e.get("duplicate_of")])
        start_auto_refresh()  # первый сбор RSS сразу, затем по расписанию
        from ..agent import triage
        triage.start_background(lambda: all_events(include_demo=False))  # темы новостей моделью (если есть ключ)
        # калибровка шкалы индикатора риска по крупным компаниям (в фоне, по периодам)
        from ..core import risk
        from ..core.periods import in_window, now_utc
        now = now_utc()
        for per in ("week", "month", "day"):
            risk.distribution(per, in_window(all_events(include_demo=True), per, now), now)
    except Exception:  # сервис должен подняться даже при неполных данных
        logger.exception("прогрев не завершён")
        return False
    return True

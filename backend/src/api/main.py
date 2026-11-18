"""
Приложение FastAPI: API v2 (/api/v2, роутеры в routes/v2), /health и раздача интерфейса из frontend/.

Запуск: uvicorn backend.src.api.main:app --reload --port 8000
Swagger: http://localhost:8000/docs
"""

from __future__ import annotations

import asyncio
import logging
import os
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text

from ..db import migrate
from ..db.engine import engine
from ..hub import coordinator as hub_coordinator
from ..hub.agents import HubError
from .routes import hub as hub_routes
from .routes import v2

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent.parent
STATIC_DIR = PROJECT_ROOT / "frontend"
THREAD_POOL = int(os.environ.get("QLEAP_THREAD_POOL", "40"))
SHUTDOWN_TIMEOUT = float(os.environ.get("QLEAP_SHUTDOWN_TIMEOUT_SEC", "10"))
READY_DB_TIMEOUT = float(os.environ.get("QLEAP_READY_DB_TIMEOUT_SEC", "3"))

logging.basicConfig(level=os.environ.get("QLEAP_LOG_LEVEL", "INFO").upper(),
                    format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("qleap.api")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Старт: пул потоков, миграции БД (alembic upgrade head), затем прогрев данных в пуле потоков."""
    app.state.warmed_up = False
    # Пул по умолчанию у asyncio — CPU+4 потоков: на 2-ядерном сервере несколько медленных запросов
    # (сводная лента, LLM) занимали его целиком и все страницы ждали. 40 — как у синхронных роутов FastAPI.
    executor = ThreadPoolExecutor(max_workers=THREAD_POOL, thread_name_prefix="qleap")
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
    if hub_loop is not None:
        hub_loop.cancel()
        await asyncio.wait({hub_loop}, timeout=SHUTDOWN_TIMEOUT)
        if not hub_loop.done():
            logger.warning("координатор хаба не остановился за %s с", SHUTDOWN_TIMEOUT)
        elif not hub_loop.cancelled() and hub_loop.exception() is not None:
            logger.error("координатор хаба завершился с ошибкой", exc_info=hub_loop.exception())
    stopped = await asyncio.to_thread(_stop_background_threads)
    if not stopped:
        logger.warning("фоновые потоки не остановились за отведённое время")
    executor.shutdown(wait=False, cancel_futures=True)


def _stop_background_threads() -> bool:
    from ..agent import triage
    from ..core.news_service import stop_auto_refresh
    rss = stop_auto_refresh(SHUTDOWN_TIMEOUT / 2)
    return triage.stop_background(SHUTDOWN_TIMEOUT / 2) and rss


app = FastAPI(
    lifespan=lifespan,
    title="Новостная аналитика для Альфа-Бизнеса",
    description=(
        "Сервис превращает поток внешних новостей и аналитических материалов "
        "Альфа-Банка в персонализированные бизнес-инсайты для ЛПР клиентов "
        "крупного бизнеса."
    ),
    version="1.0.0",
)

# CORS — фронтенд обслуживается тем же хостом; для dev можно расширить через env.
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o for o in os.environ.get("CORS_ORIGINS", "http://localhost:8000").split(",") if o],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.middleware("http")
async def access_scope(request, call_next):
    """Пользователь (токен демо-входа) и режим доступа: «mine» — только его компании, «all» — демо-режим (вся база)."""
    token = v2.ACCESS_SCOPE.set("all" if request.headers.get("x-qleap-scope") == "all" else "mine")
    auth = request.headers.get("authorization", "")
    user = v2.CURRENT_USER.set(v2.login_from_token(auth[7:]) if auth.lower().startswith("bearer ") else None)
    try:
        return await call_next(request)
    finally:
        v2.ACCESS_SCOPE.reset(token)
        v2.CURRENT_USER.reset(user)


app.include_router(v2.router, prefix="/api/v2", tags=["v2: персональная лента и агент"])
app.include_router(hub_routes.router, prefix="/api/hub", tags=["hub: агенты команды"])


@app.exception_handler(HubError)
async def hub_error(_request, exc: HubError):
    return JSONResponse({"detail": str(exc)}, status_code=exc.status)


# --------------------------------------------------------------------------- #
# Health + статика
# --------------------------------------------------------------------------- #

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


@app.get("/health", tags=["meta"])
async def health():
    """Healthcheck для Docker / k8s."""
    return {
        "status": "ok",
        "service": "alpha-hack-news-analytics",
        "version": "1.0.0",
    }


async def _db_ok() -> bool:
    async def ping():
        async with engine().connect() as conn:
            await conn.execute(text("SELECT 1"))
    try:
        await asyncio.wait_for(ping(), READY_DB_TIMEOUT)
        return True
    except Exception:
        logger.warning("проверка готовности: БД недоступна", exc_info=True)
        return False


@app.get("/ready", tags=["meta"])
async def ready():
    problems = {}
    if not await _db_ok():
        problems["db"] = "недоступна"
    if not getattr(app.state, "warmed_up", False):
        problems["warmup"] = "не завершён"
    if problems:
        return JSONResponse({"status": "not_ready", "problems": problems}, status_code=503)
    return {"status": "ready"}


@app.get("/", response_class=HTMLResponse, tags=["frontend"])
async def index():
    """Главная страница — UI в стилистике Альфа-Бизнеса."""
    return _page("index.html")


@app.get("/hub", response_class=HTMLResponse, tags=["frontend"])
async def hub_dashboard():
    """Dashboard хаба агентов команды: агенты, задачи, сообщения, общая память, прогресс."""
    return _page("hub.html")


def _page(name: str) -> HTMLResponse:
    path = STATIC_DIR / name
    if not path.exists():
        return HTMLResponse(f"<h1>Backend OK</h1><p>Static {name} не найден.</p>", status_code=200)
    html = path.read_text(encoding="utf-8")
    # Версия по времени изменения файлов: после обновления кода браузер не использует старые CSS/JS из кеша.
    for asset in ["styles.css", *(f"js/{p.name}" for p in sorted((STATIC_DIR / "js").glob("*.js")))]:
        f = STATIC_DIR / asset
        if f.exists():
            html = html.replace(f"/static/{asset}", f"/static/{asset}?v={int(f.stat().st_mtime)}")
    return HTMLResponse(html, headers={"Cache-Control": "no-cache"})


# Статика (CSS/JS).
if STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

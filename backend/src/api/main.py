"""
Приложение FastAPI: API v2 (/api/v2, роутеры в routes/v2), /health и раздача интерфейса из frontend/.

Запуск: uvicorn backend.src.api.main:app --reload --port 8000
Swagger: http://localhost:8000/docs
"""

from __future__ import annotations

import asyncio
import logging
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text

from ..config import get_settings
from ..core.news_service import ALLOW_SYNTHETIC, USER_EVENT_OWNER
from ..db import migrate
from ..db.engine import engine
from .middleware import request_observability_middleware
from .routes import v2

_CFG = get_settings()
PROJECT_ROOT = _CFG.project_root
FRONTEND_DIR = PROJECT_ROOT / "frontend"
STATIC_DIR = (
    FRONTEND_DIR / "dist"
    if (FRONTEND_DIR / "dist" / "index.html").exists()
    else FRONTEND_DIR
)
THREAD_POOL = _CFG.thread_pool
SHUTDOWN_TIMEOUT = _CFG.shutdown_timeout_sec
READY_DB_TIMEOUT = _CFG.ready_db_timeout_sec

logging.basicConfig(level=_CFG.log_level,
                    format="%(asctime)s %(levelname)s %(name)s: %(message)s")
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
    """Остановка: фоновые потоки (RSS, разметка тем) — с таймаутом, затем пул потоков."""
    if not await asyncio.to_thread(_stop_background_threads):
        logger.warning("фоновые потоки не остановились за %s с", SHUTDOWN_TIMEOUT)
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
    openapi_tags=v2.OPENAPI_TAGS,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(_CFG.cors_origins),
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.middleware("http")(request_observability_middleware)

_PUBLIC_API = {("GET", "/api/v2/demo-users"), ("POST", "/api/v2/login")}


@app.middleware("http")
async def access_scope(request, call_next):
    """Клиентский доступ по подписанному токену; расширенный каталог разрешён только на демо."""
    path = request.url.path.rstrip("/")
    auth = request.headers.get("authorization", "")
    login = v2.login_from_token(auth[7:].strip()) if auth.lower().startswith("bearer ") else None
    if (path == "/api/v2" or path.startswith("/api/v2/")) and request.method != "OPTIONS" and (request.method, path) not in _PUBLIC_API:
        if not login:
            return JSONResponse({"detail": "Войдите, чтобы продолжить"}, status_code=401,
                                headers={"WWW-Authenticate": "Bearer"})
    demo_tools = get_settings().demo_tools
    demo_scope = login and demo_tools and request.headers.get("x-qleap-scope") == "all"
    scope = v2.ACCESS_SCOPE.set("all" if demo_scope else "mine")
    user = v2.CURRENT_USER.set(login)
    event_owner = USER_EVENT_OWNER.set(login)
    demo = ALLOW_SYNTHETIC.set(demo_tools)
    try:
        return await call_next(request)
    finally:
        ALLOW_SYNTHETIC.reset(demo)
        USER_EVENT_OWNER.reset(event_owner)
        v2.ACCESS_SCOPE.reset(scope)
        v2.CURRENT_USER.reset(user)


app.include_router(v2.router, prefix="/api/v2")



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
        import threading
        threading.Thread(target=get_research()._ensure_dense, daemon=True).start()
        from ..core import semantic
        from ..core.news_service import start_auto_refresh
        semantic.warm_async(lambda: [e for e in all_events() if not e.get("duplicate_of")])
        start_auto_refresh()
        from ..agent import triage
        triage.start_background(lambda: all_events(include_demo=False))
        from ..core import risk
        from ..core.periods import in_window, now_utc
        now = now_utc()
        for per in ("week", "month", "day"):
            risk.distribution(per, in_window(all_events(include_demo=True), per, now), now)
    except Exception:
        logger.exception("прогрев не завершён")
        return False
    return True


@app.get("/health", tags=["System & Health"])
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


@app.get("/ready", tags=["System & Health"])
async def ready():
    problems = {}
    if not await _db_ok():
        problems["db"] = "недоступна"
    if not getattr(app.state, "warmed_up", False):
        problems["warmup"] = "не завершён"
    if problems:
        return JSONResponse({"status": "not_ready", "problems": problems}, status_code=503)
    return {"status": "ready"}


@app.get("/", response_class=HTMLResponse, tags=["System & Health"])
async def index():
    """Главная страница — UI в стилистике Альфа-Бизнеса."""
    return _page("index.html")


def _page(name: str) -> HTMLResponse:
    dist_path = FRONTEND_DIR / "dist" / name
    path = dist_path if dist_path.exists() else (STATIC_DIR / name)
    if not path.exists():
        return HTMLResponse(f"<h1>Backend OK</h1><p>Static {name} не найден.</p>", status_code=200)
    html = path.read_text(encoding="utf-8")
    js_dir = path.parent / "js"
    for asset in ["styles.css", *(f"js/{p.name}" for p in sorted(js_dir.glob("*.js")) if js_dir.exists())]:
        f = path.parent / asset
        if f.exists():
            html = html.replace(f"/static/{asset}", f"/static/{asset}?v={int(f.stat().st_mtime)}")
    return HTMLResponse(html, headers={"Cache-Control": "no-cache"})


# Статика (CSS/JS).
if STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

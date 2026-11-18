"""
Приложение FastAPI: API v2 (/api/v2, роутеры в routes/v2), /health и раздача интерфейса из frontend/.

Запуск: uvicorn backend.src.api.main:app --reload --port 8000
Swagger: http://localhost:8000/docs
"""

from __future__ import annotations

import asyncio
import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text

from ..db.engine import engine
from .config import configure_logging, settings
from .context import access_scope
from .errors import register_exception_handlers
from .lifespan import lifespan
from .routes import hub as hub_routes
from .routes import v2

STATIC_DIR = settings.static_dir

configure_logging(settings)
logger = logging.getLogger("qleap.api")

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
    allow_origins=list(settings.cors_origins),
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.middleware("http")(access_scope)

app.include_router(v2.router, prefix="/api/v2", tags=["v2: персональная лента и агент"])
app.include_router(hub_routes.router, prefix="/api/hub", tags=["hub: агенты команды"])
register_exception_handlers(app)


# --------------------------------------------------------------------------- #
# Health + статика
# --------------------------------------------------------------------------- #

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
        await asyncio.wait_for(ping(), settings.ready_db_timeout)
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

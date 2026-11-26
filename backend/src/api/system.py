"""
Системные маршруты: /health, /ready и раздача интерфейса из frontend/ (сборка Vite или dev-копия).

Ошибка сборки/деплоя фронтенда не маскируется ответом 200: если index.html не найден,
главная отвечает 503 с пояснением (мониторинг увидит проблему деплоя, а не «живой» UI).
"""

from __future__ import annotations

import asyncio
import logging

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text

from ..config import get_settings
from ..db.engine import engine

_CFG = get_settings()
FRONTEND_DIR = _CFG.project_root / "frontend"
STATIC_DIR = (
    FRONTEND_DIR / "dist"
    if (FRONTEND_DIR / "dist" / "index.html").exists()
    else FRONTEND_DIR
)
READY_DB_TIMEOUT = _CFG.ready_db_timeout_sec

logger = logging.getLogger("qleap.api")

router = APIRouter(tags=["System & Health"])


@router.get("/health")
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
    except Exception as exc:
        # без traceback: неудачный health-check повторяется часто, причины достаточно одной строкой
        logger.warning("проверка готовности: БД недоступна: %s", str(exc)[:200] or type(exc).__name__)
        return False


@router.get("/ready")
async def ready(request: Request):
    problems = {}
    if not await _db_ok():
        problems["db"] = "недоступна"
    if not getattr(request.app.state, "warmed_up", False):
        problems["warmup"] = "не завершён"
    if problems:
        return JSONResponse({"status": "not_ready", "problems": problems}, status_code=503)
    return {"status": "ready"}


@router.get("/", response_class=HTMLResponse)
async def index():
    """Главная страница — UI в стилистике Альфа-Бизнеса."""
    return _page("index.html")


def _page(name: str) -> HTMLResponse:
    dist_path = FRONTEND_DIR / "dist" / name
    path = dist_path if dist_path.exists() else (STATIC_DIR / name)
    if not path.exists():
        logger.error("frontend не найден: %s — сборка не выполнена (task frontend-build)", path)
        return HTMLResponse(
            f"<h1>Backend OK</h1><p>Интерфейс не собран: {name} не найден в frontend/dist.</p>",
            status_code=503,
        )
    html = path.read_text(encoding="utf-8")
    js_dir = path.parent / "js"
    for asset in ["styles.css", *(f"js/{p.name}" for p in sorted(js_dir.glob("*.js")) if js_dir.exists())]:
        f = path.parent / asset
        if f.exists():
            html = html.replace(f"/static/{asset}", f"/static/{asset}?v={int(f.stat().st_mtime)}")
    return HTMLResponse(html, headers={"Cache-Control": "no-cache"})


def mount_static(app) -> None:
    """Статика (CSS/JS) из собранного frontend/dist (или dev-копии frontend/)."""
    if STATIC_DIR.exists():
        app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

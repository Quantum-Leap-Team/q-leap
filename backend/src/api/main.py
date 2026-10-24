"""
FastAPI backend для новостной аналитики Альфа-Бизнеса.

Эндпоинты:
  GET  /health                — healthcheck
  GET  /api/companies         — список компаний (с фильтрами)
  GET  /api/companies/{uid}   — детальный профиль компании
  POST /api/insights          — сгенерировать инсайт для {company_id, event_text?}
  GET  /api/news              — последние новости из RSS-кеша
  GET  /api/cmi-reports       — список 9 CMI-отчётов
  GET  /api/llm/balance       — проверка баланса LLM API ключа
  GET  /                      — главная страница (HTML, стилистика Альфа-Бизнеса)

Запуск (dev):
  uvicorn backend.src.api.main:app --reload --port 8000

Запуск (prod, в Docker):
  uvicorn backend.src.api.main:app --host 0.0.0.0 --port 8000
"""

from __future__ import annotations

import os
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .routes import companies, insights, news, cmi, llm

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent.parent
STATIC_DIR = PROJECT_ROOT / "backend" / "static"

app = FastAPI(
    title="Новостная аналитика для Альфа-Бизнеса",
    description=(
        "Сервис превращает поток внешних новостей и аналитических материалов "
        "Альфа-Банка в персонализированные бизнес-инсайты для ЛПР клиентов "
        "крупного бизнеса."
    ),
    version="1.0.0",
)

# CORS — фронтенд может быть на другом порту в dev-режиме.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],   # в проде сузить
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Роутеры.
app.include_router(companies.router, prefix="/api/companies", tags=["companies"])
app.include_router(insights.router, prefix="/api/insights", tags=["insights"])
app.include_router(news.router, prefix="/api/news", tags=["news"])
app.include_router(cmi.router, prefix="/api/cmi-reports", tags=["cmi"])
app.include_router(llm.router, prefix="/api/llm", tags=["llm"])


# --------------------------------------------------------------------------- #
# Health + статика
# --------------------------------------------------------------------------- #

@app.get("/health", tags=["meta"])
def health():
    """Healthcheck для Docker / k8s."""
    return {
        "status": "ok",
        "service": "alpha-hack-news-analytics",
        "version": "1.0.0",
    }


@app.get("/", response_class=HTMLResponse, tags=["frontend"])
def index():
    """Главная страница — UI в стилистике Альфа-Бизнеса."""
    index_path = STATIC_DIR / "index.html"
    if not index_path.exists():
        return HTMLResponse(
            "<h1>Backend OK</h1><p>Static index.html не найден.</p>",
            status_code=200,
        )
    return HTMLResponse(index_path.read_text(encoding="utf-8"))


# Статика (CSS/JS).
if STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

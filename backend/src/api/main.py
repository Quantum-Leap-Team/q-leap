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

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles

from .routes import companies, insights, news, cmi, llm, v2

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

# CORS — фронтенд обслуживается тем же хостом; для dev можно расширить через env.
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o for o in os.environ.get("CORS_ORIGINS", "http://localhost:8000").split(",") if o],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Роутеры.


@app.middleware("http")
async def access_scope(request, call_next):
    """Пользователь (токен демо-входа) и режим доступа: «mine» — только его компании, «all» — демо-режим (вся база)."""
    token = v2.ACCESS_SCOPE.set("mine" if request.headers.get("x-qleap-scope") == "mine" else "all")
    auth = request.headers.get("authorization", "")
    user = v2.CURRENT_USER.set(v2.login_from_token(auth[7:]) if auth.lower().startswith("bearer ") else None)
    try:
        return await call_next(request)
    finally:
        v2.ACCESS_SCOPE.reset(token)
        v2.CURRENT_USER.reset(user)


app.include_router(companies.router, prefix="/api/companies", tags=["companies"])
app.include_router(insights.router, prefix="/api/insights", tags=["insights"])
app.include_router(news.router, prefix="/api/news", tags=["news"])
app.include_router(cmi.router, prefix="/api/cmi-reports", tags=["cmi"])
app.include_router(llm.router, prefix="/api/llm", tags=["llm"])
app.include_router(v2.router, prefix="/api/v2", tags=["v2: персональная лента и агент"])


# --------------------------------------------------------------------------- #
# Health + статика
# --------------------------------------------------------------------------- #

@app.on_event("startup")
def _warmup():
    """Прогрев: профили, граф, индекс аналитики и классификация событий — до первого запроса."""
    try:
        from ..core.data import get_store
        from ..core.news_service import all_events
        from ..core.research import get_research
        get_store()
        all_events()
        # Модель эмбеддингов грузится в фоне: сервис сразу отвечает (BM25),
        # а гибридный поиск включается, как только модель готова.
        import threading
        threading.Thread(target=get_research()._ensure_dense, daemon=True).start()
        from ..core import semantic
        from ..core.news_service import start_auto_refresh
        semantic.warm_async(lambda: [e for e in all_events() if not e.get("duplicate_of")])
        start_auto_refresh()  # первый сбор RSS сразу, затем по расписанию
        # калибровка шкалы индикатора риска по крупным компаниям (в фоне, по периодам)
        from ..core import risk
        from ..core.periods import in_window, now_utc
        now = now_utc()
        for per in ("week", "month", "day"):
            risk.distribution(per, in_window(all_events(include_demo=True), per, now), now)
    except Exception as exc:  # сервис должен подняться даже при неполных данных
        print(f"[startup] прогрев не завершён: {exc}")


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
    html = index_path.read_text(encoding="utf-8")
    # Версия по времени изменения файлов: после обновления кода браузер не использует старые CSS/JS из кеша.
    for name in ("styles.css", "app.js"):
        f = STATIC_DIR / name
        if f.exists():
            html = html.replace(f"/static/{name}", f"/static/{name}?v={int(f.stat().st_mtime)}")
    return HTMLResponse(html, headers={"Cache-Control": "no-cache"})


# Статика (CSS/JS).
if STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

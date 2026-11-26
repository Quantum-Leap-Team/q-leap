"""
Приложение FastAPI: сборка приложения, middleware и подключение роутеров.

Жизненный цикл (прогрев и остановка) — api/lifespan.py; системные маршруты
(/health, /ready) и раздача UI из frontend/ — api/system.py; наблюдаемость
HTTP и единый обработчик необработанных исключений — api/middleware.py.

Запуск: uvicorn backend.src.api.main:app --reload --port 8000
Swagger: http://localhost:8000/docs
"""

from __future__ import annotations

import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from ..config import get_settings
from .lifespan import lifespan
from .middleware import request_observability_middleware, unhandled_error_handler
from .routes import v2
from .system import mount_static
from .system import router as system_router

_CFG = get_settings()

logging.basicConfig(level=_CFG.log_level,
                    format="%(asctime)s %(levelname)s %(name)s: %(message)s")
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


app.include_router(v2.router, prefix="/api/v2")
app.include_router(system_router)

# Единый обработчик необработанных исключений: ответ 500 (JSON с request_id) формирует
# ServerErrorMiddleware, а не middleware наблюдаемости — стандартная обработка не обходится.
app.add_exception_handler(500, unhandled_error_handler)

mount_static(app)

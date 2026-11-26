"""
HTTP-наблюдаемость и сквозная корреляция запросов (Request ID, замер времени, логирование).

Добавляет к каждому ответу заголовки:
  * X-Request-ID        — сквозной идентификатор запроса (пробрасывается из входа или генерируется)
  * X-Process-Time-Ms   — время обработки запроса сервером в миллисекундах

Необработанные исключения здесь не гасятся ответом: middleware логирует их в том же формате,
что и завершённые запросы, сохраняет observability-данные в request.state и пробрасывает
исключение дальше — ответ 500 формирует стандартная обработка Starlette (ServerErrorMiddleware)
через единый обработчик unhandled_error_handler (регистрируется в main на код 500).
"""

from __future__ import annotations

import contextvars
import logging
import time
import uuid

from fastapi import Request
from fastapi.responses import JSONResponse

logger = logging.getLogger("qleap.api.http")

REQUEST_ID: contextvars.ContextVar[str] = contextvars.ContextVar("qleap_request_id", default="-")


async def request_observability_middleware(request: Request, call_next):
    req_id = (request.headers.get("x-request-id") or "").strip()[:64] or uuid.uuid4().hex[:12]
    token = REQUEST_ID.set(req_id)
    t0 = time.perf_counter()
    try:
        response = await call_next(request)
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
        response.headers["X-Request-ID"] = req_id
        response.headers["X-Process-Time-Ms"] = str(elapsed_ms)
        _log_request(request, response.status_code, elapsed_ms, req_id)
        return response
    except Exception:
        # исключение не перехватываем ответом: уйдёт в ServerErrorMiddleware (стандартная
        # обработка FastAPI/Starlette, включая проброс в тестах), здесь — только наблюдаемость
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
        request.state.request_id = req_id
        request.state.process_time_ms = elapsed_ms
        _log_request(request, 500, elapsed_ms, req_id)
        logger.exception(
            "http_unhandled_error method=%s path=%s elapsed_ms=%.1f request_id=%s",
            request.method,
            request.url.path,
            elapsed_ms,
            req_id,
        )
        raise
    finally:
        REQUEST_ID.reset(token)


def _log_request(request: Request, status_code: int, elapsed_ms: float, req_id: str) -> None:
    """Единый формат лога завершённых запросов — включая завершившиеся исключением (500)."""
    if request.url.path.startswith("/api/"):
        logger.info(
            "http_request method=%s path=%s status=%s elapsed_ms=%.1f request_id=%s",
            request.method,
            request.url.path,
            status_code,
            elapsed_ms,
            req_id,
        )


async def unhandled_error_handler(request: Request, exc: Exception) -> JSONResponse:
    """Единый обработчик необработанных исключений (ServerErrorMiddleware): JSON 500 с request_id."""
    req_id = getattr(request.state, "request_id", None) or REQUEST_ID.get()
    headers = {"X-Request-ID": req_id}
    process_ms = getattr(request.state, "process_time_ms", None)
    if process_ms is not None:
        headers["X-Process-Time-Ms"] = str(process_ms)
    return JSONResponse(
        status_code=500,
        content={"detail": "Внутренняя ошибка сервера", "request_id": req_id},
        headers=headers,
    )

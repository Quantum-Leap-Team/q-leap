"""
HTTP-наблюдаемость и сквозная корреляция запросов (Request ID, замер времени, логирование).

Добавляет к каждому ответу заголовки:
  * X-Request-ID        — сквозной идентификатор запроса (пробрасывается из входа или генерируется)
  * X-Process-Time-Ms   — время обработки запроса сервером в миллисекундах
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
        if request.url.path.startswith("/api/"):
            logger.info(
                "http_request method=%s path=%s status=%s elapsed_ms=%.1f request_id=%s",
                request.method,
                request.url.path,
                response.status_code,
                elapsed_ms,
                req_id,
            )
        return response
    except Exception:
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
        logger.exception(
            "http_unhandled_error method=%s path=%s elapsed_ms=%.1f request_id=%s",
            request.method,
            request.url.path,
            elapsed_ms,
            req_id,
        )
        return JSONResponse(
            status_code=500,
            content={"detail": "Внутренняя ошибка сервера", "request_id": req_id},
            headers={"X-Request-ID": req_id, "X-Process-Time-Ms": str(elapsed_ms)},
        )
    finally:
        REQUEST_ID.reset(token)

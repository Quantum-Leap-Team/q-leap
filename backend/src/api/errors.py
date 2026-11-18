from __future__ import annotations

from fastapi import FastAPI
from fastapi.responses import JSONResponse

from ..hub.agents import HubError


async def hub_error(_request, exc: HubError):
    return JSONResponse({"detail": str(exc)}, status_code=exc.status)


def register_exception_handlers(app: FastAPI) -> None:
    app.add_exception_handler(HubError, hub_error)

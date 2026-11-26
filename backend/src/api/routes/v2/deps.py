"""Общие зависимости роутеров: текущий пользователь и доступ к компаниям, ответы PDF.

Только то, что связано с HTTP-запросом; учётки и компании — в core/users.py и core/companies.py.
"""

from __future__ import annotations

import asyncio
import contextvars
import functools
import logging
import re
from typing import Optional
from urllib.parse import quote

from fastapi import HTTPException, Response

from ....core.data import get_store
from ....core.users import find_user

logger = logging.getLogger(__name__)

UID_RE = re.compile(r"^U_\d{1,9}$")

# Заголовок X-Qleap-Scope: «mine» — только свои компании, «all» — демо-режим жюри (вся база).
ACCESS_SCOPE: contextvars.ContextVar[str] = contextvars.ContextVar("qleap_scope", default="mine")
# Логин из токена запроса; ставит middleware в api/main.py.
CURRENT_USER: contextvars.ContextVar[Optional[str]] = contextvars.ContextVar("qleap_user", default=None)


async def in_thread(fn, *args, **kwargs):
    """Блокирующая работа (pandas, ранжирование, эмбеддинги, LLM, файлы) — в пуле потоков, не в цикле событий.
    Размер пула задаёт api/main.py (THREAD_POOL). Контекст запроса (пользователь, режим доступа) копируется в поток."""
    return await asyncio.to_thread(functools.partial(fn, *args, **kwargs))


def current_user() -> dict:
    login = CURRENT_USER.get()
    if login is None:
        raise HTTPException(401, "Войдите в систему")
    user = find_user(login)
    if user["login"] != login:
        raise HTTPException(401, "Сессия недействительна")
    return user


def role_for_view(role: str | None) -> str:
    """Роль представления меняет фокус анализа, доступ задаётся только сессией и scope."""
    return role if role is not None else current_user()["role"]


def user_companies() -> list[dict]:
    return current_user()["companies"]


def check_company(uid: str) -> None:
    user = current_user()
    if not UID_RE.match(uid or ""):
        raise HTTPException(400, "Некорректный идентификатор компании")
    if not get_store().has(uid):
        raise HTTPException(404, f"Компания {uid} не найдена")
    if ACCESS_SCOPE.get() == "mine" and uid not in {x["id"] for x in user["companies"]}:
        raise HTTPException(403, f"У пользователя нет доступа к компании {uid}")


def visible_companies() -> Optional[set[str]]:
    """Компании, чьи данные видит пользователь; None — демо-режим «все компании базы»."""
    user = current_user()
    return {x["id"] for x in user["companies"]} if ACCESS_SCOPE.get() == "mine" else None


def pdf_response(data: bytes, name: str) -> Response:
    ascii_name = "radar-" + (re.sub(r"[^A-Za-z0-9._-]+", "", name) or "report.pdf").lstrip("_.-")
    return Response(content=data, media_type="application/pdf", headers={
        "Content-Disposition": f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(name)}"})


def pdf_builder(name: str):
    try:
        from ....core import pdf_report
    except ImportError:
        raise HTTPException(503, "PDF недоступен: установите зависимости (pip install -r backend/requirements.txt)")
    builder = getattr(pdf_report, name, None)
    if name not in {"brief_pdf", "digest_pdf", "insight_pdf"} or not callable(builder):
        logger.error("Неизвестный обработчик PDF: %s", name)
        raise HTTPException(503, "Формирование PDF недоступно")
    return builder


def failed_request(status_code: int, message: str, exc: Exception) -> HTTPException:
    logger.error(message, exc_info=exc)
    return HTTPException(status_code, message)

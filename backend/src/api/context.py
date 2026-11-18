from __future__ import annotations

import contextvars
from typing import Optional

from ..core.users import login_from_token

# Заголовок X-Qleap-Scope: «mine» — только свои компании, «all» — демо-режим жюри (вся база).
ACCESS_SCOPE: contextvars.ContextVar[str] = contextvars.ContextVar("qleap_scope", default="mine")
# Логин из токена запроса; ставит middleware в api/main.py.
CURRENT_USER: contextvars.ContextVar[Optional[str]] = contextvars.ContextVar("qleap_user", default=None)


async def access_scope(request, call_next):
    """Пользователь (токен демо-входа) и режим доступа: «mine» — только его компании, «all» — демо-режим (вся база)."""
    token = ACCESS_SCOPE.set("all" if request.headers.get("x-qleap-scope") == "all" else "mine")
    auth = request.headers.get("authorization", "")
    user = CURRENT_USER.set(login_from_token(auth[7:]) if auth.lower().startswith("bearer ") else None)
    try:
        return await call_next(request)
    finally:
        ACCESS_SCOPE.reset(token)
        CURRENT_USER.reset(user)

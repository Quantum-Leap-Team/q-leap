"""
Общая подготовка тестов: без LLM и сети, временная папка для состояния. Каждый тестовый модуль
вызывает setup_env() до импорта кода сервиса.
Запуск: python -m unittest discover tests  или  python -m pytest tests
"""

import os
import tempfile


def setup_env() -> None:
    """Офлайн-режим (без LLM) и временная папка для разборов, действий и журналов."""
    os.environ.setdefault("QLEAP_RUNTIME_DIR", tempfile.mkdtemp(prefix="qleap_rt_"))
    os.environ["QLEAP_OFFLINE"] = "1"
    os.environ["QLEAP_RSS_REFRESH_MIN"] = "0"  # старт приложения в тестах не ходит в сеть


setup_env()


_migrated: set[str] = set()


def migrate() -> None:
    """Применить миграции к тестовой базе (SQLite в QLEAP_RUNTIME_DIR) — один раз на адрес базы."""
    import asyncio
    from backend.src.db import migrate as db_migrate
    from backend.src.db.engine import database_url
    if database_url() not in _migrated:
        asyncio.run(db_migrate.upgrade())
        _migrated.add(database_url())


def run(coro):
    """Выполнить корутину сервиса в синхронном тесте."""
    import asyncio
    from backend.src.api.routes.v2.deps import CURRENT_USER
    from backend.src.core.users import DEFAULT_LOGIN
    token = CURRENT_USER.set(CURRENT_USER.get() or DEFAULT_LOGIN)
    try:
        return asyncio.run(coro)
    finally:
        CURRENT_USER.reset(token)


def pick_company(prefixes):
    """Крупнейшая по выручке компания с основным ОКВЭД из списка префиксов."""
    from backend.src.core.data import get_store
    df = get_store().profiles
    m = df[df["MAINOKVED_CODE"].astype(str).str.startswith(prefixes)]
    m = m.sort_values("REVENUE_COMPANY", ascending=False)
    return m.index[0] if len(m) else None

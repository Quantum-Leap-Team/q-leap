"""Асинхронный движок и кешированная фабрика сессий. Адрес базы — DATABASE_URL; по умолчанию SQLite в RUNTIME_DIR."""

from __future__ import annotations

import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import AsyncIterator

from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

# Тот же каталог рабочих данных, что у приложения (core/data.py); db не зависит от верхних слоёв.
RUNTIME_DIR = Path(os.environ.get("QLEAP_RUNTIME_DIR") or (Path(__file__).resolve().parents[3] / "data" / "runtime"))


def database_url() -> str:
    url = os.environ.get("DATABASE_URL")
    if url:
        return url
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
    return f"sqlite+aiosqlite:///{RUNTIME_DIR / 'qleap.db'}"


_engine: dict[str, AsyncEngine] = {}
_session_factories: dict[str, async_sessionmaker[AsyncSession]] = {}


def engine() -> AsyncEngine:
    url = database_url()
    if url not in _engine:
        # SQLite: соединение на операцию — движок можно использовать из разных циклов событий (тесты, фоновые потоки)
        kw = {"poolclass": NullPool} if url.startswith("sqlite") else {"pool_pre_ping": True, "pool_size": 5}
        _engine[url] = create_async_engine(url, **kw)
        _session_factories[url] = async_sessionmaker(_engine[url], expire_on_commit=False)
    return _engine[url]


def session_factory() -> async_sessionmaker[AsyncSession]:
    url = database_url()
    if url not in _session_factories:
        engine()
    return _session_factories[url]


@asynccontextmanager
async def session() -> AsyncIterator[AsyncSession]:
    """Сессия с транзакцией: коммит при успешном выходе, откат при ошибке."""
    async with session_factory()() as s:
        async with s.begin():
            yield s

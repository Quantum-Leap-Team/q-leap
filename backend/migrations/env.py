"""Окружение Alembic: асинхронный движок приложения, метаданные моделей для --autogenerate."""

from __future__ import annotations

import asyncio

from alembic import context

from backend.src.db.engine import engine
from backend.src.db.models import Base

target_metadata = Base.metadata


def _run(connection) -> None:
    context.configure(connection=connection, target_metadata=target_metadata, render_as_batch=True)
    with context.begin_transaction():
        context.run_migrations()


async def _online() -> None:
    async with engine().connect() as conn:
        await conn.run_sync(_run)
        await conn.commit()


connection = context.config.attributes.get("connection")
if connection is not None:  # вызов из приложения: соединение уже открыто (db/migrate.py)
    _run(connection)
else:
    asyncio.run(_online())

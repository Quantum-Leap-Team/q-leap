"""
Миграции при старте приложения и разовый перенос данных из прежних JSON-файлов.

До перехода на БД действия, обращения, журнал и отзывы хранились в RUNTIME_DIR (actions/*.json,
usage/events.jsonl, feedback/feedback.jsonl). При первом запуске с БД они переносятся в таблицы,
если те пусты; файлы остаются как есть.
"""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import func, select, text

from .engine import RUNTIME_DIR, engine, session
from .models import BankRequest, Feedback, Reminder, Task, UsageEvent

ALEMBIC_INI = Path(__file__).resolve().parents[2] / "alembic.ini"


def _upgrade(connection) -> None:
    cfg = Config(str(ALEMBIC_INI))
    cfg.attributes["connection"] = connection
    command.upgrade(cfg, "head")


async def upgrade() -> None:
    """Применить все миграции (alembic upgrade head) и перенести прежние JSON-данные."""
    async with engine().begin() as conn:
        await conn.run_sync(_upgrade)
    await import_legacy_files()


def _read_json(path: Path) -> list[dict]:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []


def _read_jsonl(path: Path) -> list[dict]:
    try:
        return [json.loads(x) for x in path.read_text(encoding="utf-8").splitlines() if x.strip()]
    except (OSError, ValueError):
        return []


def _dt(value) -> datetime:
    try:
        return datetime.fromisoformat(str(value))
    except ValueError:
        return datetime.now()


def _row(model, data: dict):
    cols = {c.name for c in model.__table__.columns}
    row = {k: v for k, v in data.items() if k in cols}
    for k in ("created_at", "updated_at", "ts"):
        if k in row:
            row[k] = _dt(row[k])
    return model(**row)


async def import_legacy_files() -> None:
    sources = [(Task, _read_json(RUNTIME_DIR / "actions" / "tasks.json")),
               (Reminder, _read_json(RUNTIME_DIR / "actions" / "reminders.json")),
               (BankRequest, _read_json(RUNTIME_DIR / "actions" / "requests.json")),
               (UsageEvent, _read_jsonl(RUNTIME_DIR / "usage" / "events.jsonl")),
               (Feedback, _read_jsonl(RUNTIME_DIR / "feedback" / "feedback.jsonl"))]
    async with session() as s:
        for model, rows in sources:
            if not rows or await s.scalar(select(func.count()).select_from(model)):
                continue
            s.add_all(_row(model, {k: v for k, v in r.items() if not (model in (UsageEvent, Feedback) and k == "id")})
                      for r in rows)
            print(f"[db] перенесено из JSON в {model.__tablename__}: {len(rows)}")
            if s.bind.dialect.name == "postgresql":  # id перенесены явно — сдвигаем счётчик
                await s.flush()
                t = model.__tablename__
                await s.execute(text(f"SELECT setval(pg_get_serial_sequence('{t}', 'id'), (SELECT MAX(id) FROM {t}))"))

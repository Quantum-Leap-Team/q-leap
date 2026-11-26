"""
Миграции при старте приложения и разовый перенос данных из прежних JSON-файлов.

До перехода на БД действия, обращения, журнал и отзывы хранились в RUNTIME_DIR (actions/*.json,
usage/events.jsonl, feedback/feedback.jsonl). При первом запуске с БД они переносятся в таблицы,
если те пусты; файлы остаются как есть.
"""

from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import func, select, text

from .engine import RUNTIME_DIR, engine, session
from .models import BankRequest, Feedback, Reminder, Task, UsageEvent

logger = logging.getLogger("qleap.db.migrate")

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
        # единая конвенция проекта: naive UTC (см. core/periods.utc_now; слой db не импортирует core)
        return datetime.now(timezone.utc).replace(tzinfo=None)


def _row(model, data: dict):
    """Строка таблицы из записи JSON: лишние поля отбрасываются, строки обрезаются по длине столбца
    (PostgreSQL, в отличие от SQLite, отклоняет слишком длинные значения), даты разбираются из ISO."""
    row = {}
    for col in model.__table__.columns:
        if col.name not in data:
            continue
        v = data[col.name]
        if col.name in ("created_at", "updated_at", "ts"):
            v = _dt(v)
        elif isinstance(v, str) and getattr(col.type, "length", None):
            v = v[:col.type.length]
        elif v is None and not col.nullable:
            continue
        row[col.name] = v
    return model(**row)


async def import_legacy_files() -> None:
    """Перенос прежних JSON-данных в пустые таблицы. Ошибка в одной таблице не мешает старту приложения."""
    sources = [(Task, _read_json(RUNTIME_DIR / "actions" / "tasks.json")),
               (Reminder, _read_json(RUNTIME_DIR / "actions" / "reminders.json")),
               (BankRequest, _read_json(RUNTIME_DIR / "actions" / "requests.json")),
               (UsageEvent, _read_jsonl(RUNTIME_DIR / "usage" / "events.jsonl")),
               (Feedback, _read_jsonl(RUNTIME_DIR / "feedback" / "feedback.jsonl"))]
    for model, rows in sources:
        if not rows:
            continue
        try:
            await _import(model, rows)
        except Exception as exc:
            logger.warning("перенос в %s пропущен: %s", model.__tablename__, str(exc)[:300])


async def _import(model, rows: list[dict]) -> None:
    keep_id = model not in (UsageEvent, Feedback)
    async with session() as s:
        if await s.scalar(select(func.count()).select_from(model)):
            return
        s.add_all(_row(model, {k: v for k, v in r.items() if keep_id or k != "id"}) for r in rows if isinstance(r, dict))
        await s.flush()
        if keep_id and s.bind.dialect.name == "postgresql":  # id перенесены явно — сдвигаем счётчик
            t = model.__tablename__
            await s.execute(text(f"SELECT setval(pg_get_serial_sequence('{t}', 'id'), (SELECT MAX(id) FROM {t}))"))
    logger.info("перенесено из JSON в %s: %s", model.__tablename__, len(rows))

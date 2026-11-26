"""Общие правила хранения действий и напоминаний."""
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import text

DUE_DAYS = {"high": 7, "medium": 14, "low": 21}


class ActionConflict(ValueError):
    """Изменение конфликтует с текущим состоянием действия."""


def _now() -> datetime:
    # Поля существующей схемы хранят UTC без смещения.
    return datetime.now(timezone.utc).replace(tzinfo=None, microsecond=0)


def _dict(row) -> dict:
    return {c.name: _serialize(getattr(row, c.name)) for c in row.__table__.columns}


def _serialize(value):
    if isinstance(value, datetime):
        value = value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)
        return value.isoformat(timespec="seconds")
    return value


def _visible(model, companies):
    return model.company_id.in_(companies) if companies is not None else True


def default_due(priority: str | None) -> str:
    return (datetime.now(timezone.utc).date() + timedelta(days=DUE_DAYS.get(priority or "", 14))).isoformat()


def normalize_due(value: str) -> str:
    if value == "":
        return ""
    parsed = date.fromisoformat(value)
    if parsed.isoformat() != value:
        raise ValueError("Укажите срок в формате ГГГГ-ММ-ДД")
    return value


async def begin_write(s):
    if s.get_bind().dialect.name == "sqlite":
        # Acquire the writer lock before reading for check-then-write operations.
        await s.execute(text("BEGIN IMMEDIATE"))


async def lock_company(s, company_id: str):
    if s.get_bind().dialect.name == "postgresql":
        await s.execute(text("SELECT pg_advisory_xact_lock(37030, hashtext(:company))"), {"company": company_id})

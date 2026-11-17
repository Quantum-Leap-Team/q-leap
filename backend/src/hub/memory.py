"""
Общая память проекта: ключ → текст в области видимости, с версией и автором.

Области и права:
    project            читают все; пишут роли с правом memory_write (разработчик, ревьюер, координатор)
    decisions          читают все; пишет только координатор (архитектурные решения, договорённости)
    private:<agent>    читает и пишет только сам агент (заметки, контекст между сессиями)
"""

from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlalchemy import or_, select

from ..db.engine import session
from ..db.models import HubMemory
from .agents import HubError, require

PUBLIC = ("project", "decisions")
MAX_VALUE = 20000


def _check(agent: dict, scope: str, write: bool) -> None:
    if scope.startswith("private:"):
        if scope != f"private:{agent['id']}":
            raise HubError("Чужая личная память недоступна", 403)
        return
    if scope not in PUBLIC:
        raise HubError("scope: project, decisions или private:<свой id>")
    if write:
        require(agent, "decisions_write" if scope == "decisions" else "memory_write")


def _readable(agent: dict):
    return or_(HubMemory.scope.in_(PUBLIC), HubMemory.scope == f"private:{agent['id']}")


def view(m: HubMemory) -> dict:
    return {"scope": m.scope, "key": m.key, "value": m.value, "tags": m.tags or [], "version": m.version,
            "updated_by": m.updated_by, "updated_at": m.updated_at.isoformat(timespec="seconds") if m.updated_at else None}


async def put(agent: dict, scope: str, key: str, value: str, tags: Optional[list[str]] = None,
              expected_version: Optional[int] = None) -> dict:
    """Записать значение. expected_version — защита от перезаписи чужой правки (оптимистичная блокировка)."""
    _check(agent, scope, write=True)
    key = (key or "").strip()[:120]
    if not key or not (value or "").strip():
        raise HubError("Нужны key и value")
    async with session() as s:
        m = await s.scalar(select(HubMemory).where(HubMemory.scope == scope, HubMemory.key == key))
        if m and expected_version is not None and m.version != expected_version:
            raise HubError(f"Запись изменил {m.updated_by} (версия {m.version}) — перечитайте и повторите", 409)
        now = datetime.now().replace(microsecond=0)
        if m:
            m.value, m.version, m.updated_by, m.updated_at = value[:MAX_VALUE], m.version + 1, agent["id"], now
            if tags is not None:
                m.tags = tags
        else:
            m = HubMemory(scope=scope, key=key, value=value[:MAX_VALUE], tags=tags or [], version=1,
                          updated_by=agent["id"], updated_at=now)
            s.add(m)
        await s.flush()
        return view(m)


async def get(agent: dict, scope: str, key: str) -> Optional[dict]:
    _check(agent, scope, write=False)
    async with session() as s:
        m = await s.scalar(select(HubMemory).where(HubMemory.scope == scope, HubMemory.key == key))
        return view(m) if m else None


async def search(agent: dict, query: str = "", scope: Optional[str] = None, limit: int = 30) -> list[dict]:
    """Поиск по ключу, тексту и тегам среди доступных агенту записей."""
    async with session() as s:
        q = select(HubMemory).where(_readable(agent))
        if scope:
            _check(agent, scope, write=False)
            q = q.where(HubMemory.scope == scope)
        if query:
            like = f"%{query.lower()}%"
            q = q.where(or_(HubMemory.key.ilike(like), HubMemory.value.ilike(like)))
        rows = (await s.scalars(q.order_by(HubMemory.updated_at.desc()).limit(limit))).all()
        return [view(m) for m in rows]


async def delete(agent: dict, scope: str, key: str) -> bool:
    _check(agent, scope, write=True)
    async with session() as s:
        m = await s.scalar(select(HubMemory).where(HubMemory.scope == scope, HubMemory.key == key))
        if not m:
            return False
        await s.delete(m)
        return True


async def all_entries(limit: int = 200) -> list[dict]:
    """Общая память для Dashboard (без личных областей агентов)."""
    async with session() as s:
        rows = (await s.scalars(select(HubMemory).where(HubMemory.scope.in_(PUBLIC))
                                .order_by(HubMemory.updated_at.desc()).limit(limit))).all()
        return [view(m) for m in rows]

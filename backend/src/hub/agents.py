"""Агенты команды: регистрация администратором, токен (хранится хешем), роли и права."""

from __future__ import annotations

import hashlib
import os
import re
import secrets
from datetime import datetime, timedelta
from typing import Optional

from sqlalchemy import select

from ..db.engine import session
from ..db.models import HubAgent

KINDS = ("claude_code", "codex", "glm", "other")
ROLES = ("coordinator", "developer", "reviewer", "observer")
ONLINE_WINDOW = timedelta(minutes=5)
ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,38}$")

# Права ролей. Наблюдатель только читает; брать задачи — разработчик и ревьюер; координатор может всё.
CAN = {
    "coordinator": {"read", "message", "create_task", "take_task", "assign", "memory_write", "decisions_write", "pr"},
    "developer": {"read", "message", "create_task", "take_task", "memory_write", "pr"},
    "reviewer": {"read", "message", "take_task", "memory_write"},
    "observer": {"read"},
}


class HubError(Exception):
    """Ошибка предметной области: HTTP-слой превращает её в код ответа."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def admin_token() -> Optional[str]:
    """Токен администратора хаба (HUB_ADMIN_TOKEN): регистрация агентов и полный просмотр Dashboard."""
    return os.environ.get("HUB_ADMIN_TOKEN") or None


def fits(agent_caps, task_caps) -> bool:
    """Подходит ли агент задаче. Агент без меток умений — универсальный: берёт любую задачу.
    Метки ограничивают только агентов, у которых они заданы."""
    return not agent_caps or set(task_caps or []) <= set(agent_caps)


def can(agent: dict, action: str) -> bool:
    return action in CAN.get(agent["role"], set())


def require(agent: dict, action: str) -> None:
    if not can(agent, action):
        raise HubError(f"Роль «{agent['role']}» не позволяет: {action}", 403)


def view(a: HubAgent) -> dict:
    online = bool(a.last_seen and datetime.now() - a.last_seen < ONLINE_WINDOW)
    return {"id": a.id, "name": a.name, "kind": a.kind, "owner": a.owner, "role": a.role,
            "capabilities": a.capabilities or [], "online": online,
            "last_seen": a.last_seen.isoformat(timespec="seconds") if a.last_seen else None}


async def register(agent_id: str, name: str, kind: str, owner: str, role: str, capabilities: list[str]) -> tuple[dict, str]:
    """Новый агент; возвращает его и токен — токен показывается один раз."""
    if not ID_RE.match(agent_id):
        raise HubError("id агента: латиница в нижнем регистре, цифры и дефис, 2–39 символов")
    if kind not in KINDS or role not in ROLES:
        raise HubError(f"kind: {', '.join(KINDS)}; role: {', '.join(ROLES)}")
    token = "hub_" + secrets.token_urlsafe(24)
    async with session() as s:
        if await s.get(HubAgent, agent_id):
            raise HubError(f"Агент {agent_id} уже зарегистрирован", 409)
        a = HubAgent(id=agent_id, name=name, kind=kind, owner=owner, role=role,
                     capabilities=sorted({c.strip().lower() for c in capabilities if c.strip()}),
                     token_hash=_hash(token), last_read_msg=0)
        s.add(a)
        await s.flush()
        return view(a), token


async def rotate_token(agent_id: str) -> str:
    token = "hub_" + secrets.token_urlsafe(24)
    async with session() as s:
        a = await s.get(HubAgent, agent_id)
        if not a:
            raise HubError("Агент не найден", 404)
        a.token_hash = _hash(token)
    return token


async def authenticate(token: str) -> Optional[dict]:
    """Агент по токену; заодно отмечает, что он на связи."""
    if not token or not token.startswith("hub_"):
        return None
    async with session() as s:
        a = await s.scalar(select(HubAgent).where(HubAgent.token_hash == _hash(token)))
        if not a:
            return None
        a.last_seen = datetime.now().replace(microsecond=0)
        return view(a)


async def list_agents() -> list[dict]:
    async with session() as s:
        return [view(a) for a in (await s.scalars(select(HubAgent).order_by(HubAgent.id))).all()]


async def get(agent_id: str) -> Optional[dict]:
    async with session() as s:
        a = await s.get(HubAgent, agent_id)
        return view(a) if a else None

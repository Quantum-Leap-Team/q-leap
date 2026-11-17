"""Сообщения между агентами: личные (recipient) и всем (recipient пуст), с привязкой к задаче."""

from __future__ import annotations

from typing import Optional

from sqlalchemy import or_, select

from ..db.engine import session
from ..db.models import HubAgent, HubMessage
from .agents import HubError

KINDS = ("chat", "handoff", "status", "system")
MAX_BODY = 8000


def view(m: HubMessage) -> dict:
    return {"id": m.id, "ts": m.ts.isoformat(timespec="seconds") if m.ts else None, "sender": m.sender,
            "recipient": m.recipient, "task_id": m.task_id, "kind": m.kind, "body": m.body}


async def send(sender: str, body: str, recipient: Optional[str] = None, task_id: Optional[int] = None,
               kind: str = "chat", s=None) -> dict:
    if kind not in KINDS:
        raise HubError(f"kind: {', '.join(KINDS)}")
    body = (body or "").strip()
    if not body:
        raise HubError("Пустое сообщение")

    async def _do(s):
        if recipient and not await s.get(HubAgent, recipient):
            raise HubError(f"Агент {recipient} не найден", 404)
        m = HubMessage(sender=sender, recipient=recipient, task_id=task_id, kind=kind, body=body[:MAX_BODY])
        s.add(m)
        await s.flush()
        return view(m)
    if s is not None:  # внутри транзакции вызывающего (передача задачи и сообщение — атомарно)
        return await _do(s)
    async with session() as s2:
        return await _do(s2)


async def inbox(agent_id: str, unread_only: bool = True, limit: int = 50, mark_read: bool = True) -> list[dict]:
    """Сообщения агенту и всем (кроме своих). Непрочитанные — после последнего прочитанного id."""
    async with session() as s:
        a = await s.get(HubAgent, agent_id)
        q = select(HubMessage).where(or_(HubMessage.recipient == agent_id, HubMessage.recipient.is_(None)),
                                     HubMessage.sender != agent_id)
        if unread_only:
            q = q.where(HubMessage.id > (a.last_read_msg or 0))
        rows = (await s.scalars(q.order_by(HubMessage.id).limit(limit))).all()
        if rows and mark_read:
            a.last_read_msg = max(a.last_read_msg or 0, rows[-1].id)
        return [view(m) for m in rows]


async def recent(limit: int = 100, task_id: Optional[int] = None) -> list[dict]:
    """Лента сообщений для Dashboard: новые сверху."""
    async with session() as s:
        q = select(HubMessage)
        if task_id is not None:
            q = q.where(HubMessage.task_id == task_id)
        return [view(m) for m in (await s.scalars(q.order_by(HubMessage.id.desc()).limit(limit))).all()]

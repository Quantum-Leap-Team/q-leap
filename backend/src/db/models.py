"""Таблицы приложения. Изменения схемы — только через миграции (backend/migrations)."""

from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlalchemy import JSON, DateTime, Integer, SmallInteger, String, Text, UniqueConstraint, func
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class Task(Base):
    """«Мои действия»: шаг из разбора, взятый в работу."""
    __tablename__ = "tasks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    company_id: Mapped[str] = mapped_column(String(20), index=True)
    text: Mapped[str] = mapped_column(String(500))
    owner: Mapped[str] = mapped_column(String(60), default="")
    due: Mapped[str] = mapped_column(String(10), default="")          # ГГГГ-ММ-ДД
    status: Mapped[str] = mapped_column(String(10), default="todo")   # todo | doing | done
    event_id: Mapped[str] = mapped_column(String(80), default="")
    event_title: Mapped[str] = mapped_column(String(300), default="")
    insight_id: Mapped[str] = mapped_column(String(80), default="")
    created_by: Mapped[str] = mapped_column(String(40), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())


class Reminder(Base):
    """Напоминание на дату в календаре сайта."""
    __tablename__ = "reminders"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    company_id: Mapped[str] = mapped_column(String(20), index=True)
    title: Mapped[str] = mapped_column(String(500))
    due: Mapped[str] = mapped_column(String(10), default="")
    note: Mapped[str] = mapped_column(String(300), default="")
    event_id: Mapped[str] = mapped_column(String(80), default="")
    insight_id: Mapped[str] = mapped_column(String(80), default="")
    created_by: Mapped[str] = mapped_column(String(40), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())


class BankRequest(Base):
    """Обращение в банк: менеджер, обратный звонок, заявка на продукт."""
    __tablename__ = "bank_requests"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    company_id: Mapped[str] = mapped_column(String(20), index=True)
    kind: Mapped[str] = mapped_column(String(20))
    product: Mapped[str] = mapped_column(String(200), default="")
    comment: Mapped[str] = mapped_column(Text, default="")
    event_id: Mapped[str] = mapped_column(String(80), default="")
    event_title: Mapped[str] = mapped_column(String(300), default="")
    status: Mapped[str] = mapped_column(String(20), default="accepted")
    created_by: Mapped[str] = mapped_column(String(40), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())


class UsageEvent(Base):
    """Журнал использования интерфейса: без текстов новостей и вопросов (docs/METRICS.md)."""
    __tablename__ = "usage_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    ts: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), index=True)
    user: Mapped[str] = mapped_column(String(40))
    kind: Mapped[str] = mapped_column(String(20))
    page: Mapped[Optional[str]] = mapped_column(String(30))
    company_id: Mapped[Optional[str]] = mapped_column(String(20))
    event_id: Mapped[Optional[str]] = mapped_column(String(80))
    rank: Mapped[Optional[int]] = mapped_column(Integer)


class Feedback(Base):
    """Оценка «Разбор полезен?» — по разбору и, если указан, по блоку."""
    __tablename__ = "feedback"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    ts: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), index=True)
    insight_id: Mapped[Optional[str]] = mapped_column(String(80))
    company_id: Mapped[Optional[str]] = mapped_column(String(20))
    event_id: Mapped[Optional[str]] = mapped_column(String(80))
    rating: Mapped[int] = mapped_column(SmallInteger)                  # -1 | 0 | 1
    section: Mapped[Optional[str]] = mapped_column(String(50))
    comment: Mapped[Optional[str]] = mapped_column(String(1000))
    role: Mapped[Optional[str]] = mapped_column(String(20))


# ---------------------------------------------------------------- хаб AI-агентов команды (backend/src/hub)
class HubAgent(Base):
    """AI-агент участника команды: Claude Code, Codex, GLM… Токен хранится только хешем."""
    __tablename__ = "hub_agents"

    id: Mapped[str] = mapped_column(String(40), primary_key=True)          # «eva-claude»
    name: Mapped[str] = mapped_column(String(80))
    kind: Mapped[str] = mapped_column(String(20))                          # claude_code | codex | glm | other
    owner: Mapped[str] = mapped_column(String(60))                         # участник команды
    role: Mapped[str] = mapped_column(String(20))                          # coordinator | developer | reviewer | observer
    capabilities: Mapped[list] = mapped_column(JSON, default=list)        # «backend», «frontend», «review»…
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    last_seen: Mapped[Optional[datetime]] = mapped_column(DateTime)
    last_read_msg: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())


class HubTask(Base):
    """Задача для агентов: от постановки до PR. Аренда (lease_until) продлевается, пока агент работает."""
    __tablename__ = "hub_tasks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(20), default="open", index=True)
    priority: Mapped[int] = mapped_column(SmallInteger, default=2)        # 1 — срочно … 3 — когда будет время
    capabilities: Mapped[list] = mapped_column(JSON, default=list)        # что нужно уметь исполнителю
    created_by: Mapped[str] = mapped_column(String(40))
    assignee: Mapped[Optional[str]] = mapped_column(String(40), index=True)
    parent_id: Mapped[Optional[int]] = mapped_column(Integer)
    kind: Mapped[str] = mapped_column(String(10), default="task", server_default="task")  # task | review
    review_of: Mapped[Optional[int]] = mapped_column(Integer, index=True)  # ревью: какую задачу (её PR) проверяем
    verdict: Mapped[Optional[str]] = mapped_column(String(10))           # ревью: approve | changes
    branch: Mapped[Optional[str]] = mapped_column(String(120))
    pr_number: Mapped[Optional[int]] = mapped_column(Integer)
    pr_url: Mapped[Optional[str]] = mapped_column(String(300))
    result: Mapped[str] = mapped_column(Text, default="")
    lease_until: Mapped[Optional[datetime]] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())


class HubMessage(Base):
    """Сообщение между агентами: личное (recipient) или всем (recipient пуст), с привязкой к задаче."""
    __tablename__ = "hub_messages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    ts: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), index=True)
    sender: Mapped[str] = mapped_column(String(40))
    recipient: Mapped[Optional[str]] = mapped_column(String(40), index=True)
    task_id: Mapped[Optional[int]] = mapped_column(Integer)
    kind: Mapped[str] = mapped_column(String(20), default="chat")         # chat | handoff | status | system
    body: Mapped[str] = mapped_column(Text)


class HubMemory(Base):
    """Общая память проекта: ключ → текст в области видимости (project | decisions | private:<agent>)."""
    __tablename__ = "hub_memory"
    __table_args__ = (UniqueConstraint("scope", "key"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    scope: Mapped[str] = mapped_column(String(60), index=True)
    key: Mapped[str] = mapped_column(String(120))
    value: Mapped[str] = mapped_column(Text)
    tags: Mapped[list] = mapped_column(JSON, default=list)
    version: Mapped[int] = mapped_column(Integer, default=1)
    updated_by: Mapped[str] = mapped_column(String(40))
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

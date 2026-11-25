"""Таблицы приложения. Изменения схемы — только через миграции (backend/migrations)."""

from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlalchemy import DateTime, Integer, SmallInteger, String, Text, func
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
    role: Mapped[Optional[str]] = mapped_column(String(20))
    is_demo: Mapped[bool] = mapped_column(default=True, server_default="true")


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

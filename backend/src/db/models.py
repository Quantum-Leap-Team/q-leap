"""Таблицы приложения. Изменения схемы — только через миграции (backend/migrations)."""

from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlalchemy import Boolean, DateTime, Integer, SmallInteger, String, Text, func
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


class AlertRule(Base):
    """Проактивные правила алертов и триггеры мониторинга (Kyriba TAI / Bloomberg ASKB style)."""
    __tablename__ = "alert_rules"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    company_id: Mapped[str] = mapped_column(String(20), index=True)
    name: Mapped[str] = mapped_column(String(160))
    factor: Mapped[str] = mapped_column(String(40), default="any")         # код фактора или 'any'
    min_relevance: Mapped[int] = mapped_column(SmallInteger, default=65)   # порог значимости 20..95
    impact_filter: Mapped[str] = mapped_column(String(20), default="risk") # risk | opportunity | any
    channel: Mapped[str] = mapped_column(String(20), default="in_app")     # in_app | push | email
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[str] = mapped_column(String(40), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

"""
«Мои действия», напоминания и обращения в банк.

Действие — шаг из разбора, взятый в работу: текст, исполнитель (роль), срок, статус
«сделать → в работе → готово», ссылка на событие и разбор. Видно всем пользователям компании,
как задачи в интернет-банке.

Обращение — «Обсудить с менеджером», «Заказать обратный звонок» или «Оставить заявку» на продукт
с сообщением, собранным по разбору. В прототипе сохраняется со статусом «принято»; в банке уходит
в CRM менеджеру клиента, оттуда же приходит «менеджер связался». Клиент может отметить «решено»
или отозвать.

Хранение — таблицы tasks, reminders, bank_requests (backend/src/db, миграции backend/migrations).
"""

from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Optional

from sqlalchemy import delete, select

from ..db.engine import session
from ..db.models import BankRequest, Reminder, Task

TASK_STATUS = ("todo", "doing", "done")
REQUEST_KINDS = {"manager": "Обсудить с менеджером", "callback": "Заказать обратный звонок", "application": "Оставить заявку"}
REQUEST_STATUS = {"accepted": "Сохранено в демо", "contacted": "Связь с менеджером (демо)",
                  "resolved": "Решено", "cancelled": "Отозвано"}
# Срок по умолчанию: шаг «в первую очередь» — неделя, остальные — две
DUE_DAYS = {"high": 7, "medium": 14, "low": 21}


def _now() -> datetime:
    return datetime.now().replace(microsecond=0)


def _dict(row) -> dict:
    out = {c.name: getattr(row, c.name) for c in row.__table__.columns}
    return {k: v.isoformat(timespec="seconds") if isinstance(v, datetime) else v for k, v in out.items()}


def _visible(model, companies: Optional[set[str]]):
    return model.company_id.in_(companies) if companies is not None else True


def default_due(priority: Optional[str]) -> str:
    return (date.today() + timedelta(days=DUE_DAYS.get(priority or "", 14))).isoformat()


# ---------------------------------------------------------------- действия
async def list_tasks(companies: Optional[set[str]] = None) -> list[dict]:
    async with session() as s:
        rows = (await s.scalars(select(Task).where(_visible(Task, companies)))).all()
    # открытые сверху, внутри — по сроку
    return sorted((_dict(r) for r in rows), key=lambda r: (r["status"] == "done", r.get("due") or "9999", r["id"]))


async def add_task(company_id: str, text: str, *, owner: str = "", due: str = "", event_id: str = "",
                   event_title: str = "", insight_id: str = "", created_by: str = "") -> tuple[dict, bool]:
    """Добавляет действие; то же открытое действие по компании второй раз не создаётся (возвращает его)."""
    async with session() as s:
        dup = await s.scalar(select(Task).where(Task.company_id == company_id, Task.text == text, Task.status != "done"))
        if dup:
            return _dict(dup), True
        task = Task(company_id=company_id, text=text, owner=owner, due=due, status="todo", event_id=event_id,
                    event_title=event_title, insight_id=insight_id, created_by=created_by,
                    created_at=_now(), updated_at=_now())
        s.add(task)
        await s.flush()
        return _dict(task), False


async def update_task(task_id: int, companies: Optional[set[str]], **fields) -> Optional[dict]:
    async with session() as s:
        task = await s.scalar(select(Task).where(Task.id == task_id, _visible(Task, companies)))
        if not task:
            return None
        for k, v in fields.items():
            if v is not None:
                setattr(task, k, v)
        task.updated_at = _now()
        await s.flush()
        return _dict(task)


async def delete_task(task_id: int, companies: Optional[set[str]]) -> bool:
    async with session() as s:
        res = await s.execute(delete(Task).where(Task.id == task_id, _visible(Task, companies)))
        return res.rowcount > 0


# ---------------------------------------------------------------- напоминания в календаре сайта
async def list_reminders(companies: Optional[set[str]] = None) -> list[dict]:
    async with session() as s:
        rows = (await s.scalars(select(Reminder).where(_visible(Reminder, companies)))).all()
    return sorted((_dict(r) for r in rows), key=lambda r: (r.get("due") or "9999", r["id"]))


async def add_reminder(company_id: str, title: str, *, due: str = "", note: str = "", event_id: str = "",
                       insight_id: str = "", created_by: str = "") -> tuple[dict, bool]:
    """Напоминание на дату в календаре сайта. То же напоминание компании второй раз не создаётся."""
    async with session() as s:
        dup = await s.scalar(select(Reminder).where(Reminder.company_id == company_id, Reminder.title == title))
        if dup:
            return _dict(dup), True
        item = Reminder(company_id=company_id, title=title, due=due, note=note, event_id=event_id,
                        insight_id=insight_id, created_by=created_by, created_at=_now())
        s.add(item)
        await s.flush()
        return _dict(item), False


async def delete_reminder(reminder_id: int, companies: Optional[set[str]]) -> bool:
    """Удалить напоминание из календаря. Удалять можно только для своих компаний."""
    async with session() as s:
        res = await s.execute(delete(Reminder).where(Reminder.id == reminder_id, _visible(Reminder, companies)))
        return res.rowcount > 0


# ---------------------------------------------------------------- обращения в банк
def _request_view(r: dict) -> dict:
    return {**r, "ticket": f"AB-{r['id']:06d}", "title": REQUEST_KINDS.get(r["kind"], r["kind"]),
            "status_label": REQUEST_STATUS.get(r["status"], r["status"])}


async def list_requests(companies: Optional[set[str]] = None) -> list[dict]:
    async with session() as s:
        rows = (await s.scalars(select(BankRequest).where(_visible(BankRequest, companies))
                                .order_by(BankRequest.id.desc()).limit(50))).all()
    return [_request_view(_dict(r)) for r in rows]


async def add_request(company_id: str, kind: str, *, product: str = "", comment: str = "", event_id: str = "",
                      event_title: str = "", created_by: str = "") -> dict:
    async with session() as s:
        req = BankRequest(company_id=company_id, kind=kind, product=product, comment=comment, event_id=event_id,
                          event_title=event_title, status="accepted", created_by=created_by,
                          created_at=_now(), updated_at=_now())
        s.add(req)
        await s.flush()
        return _request_view(_dict(req))


async def update_request(req_id: int, companies: Optional[set[str]], status: str) -> Optional[dict]:
    async with session() as s:
        req = await s.scalar(select(BankRequest).where(BankRequest.id == req_id, _visible(BankRequest, companies)))
        if not req:
            return None
        req.status, req.updated_at = status, _now()
        await s.flush()
        return _request_view(_dict(req))

"""Напоминания компаний в календаре."""
from typing import Optional

from sqlalchemy import delete, func, select

from ...db.engine import session
from ...db.models import Reminder
from ._common import _dict, _now, _visible, begin_write, lock_company, normalize_due

async def list_reminders(companies: Optional[set[str]] = None) -> list[dict]:
    async with session() as s:
        rows = (await s.scalars(select(Reminder).where(_visible(Reminder, companies)).order_by(func.nullif(Reminder.due, "").asc().nulls_last(), Reminder.id))).all()
    return [_dict(r) for r in rows]


async def add_reminder(company_id: str, title: str, *, due: str = "", note: str = "", event_id: str = "",
                       insight_id: str = "", created_by: str = "") -> tuple[dict, bool]:
    """Напоминание на дату в календаре сайта. То же напоминание компании второй раз не создаётся."""
    due = normalize_due(due)
    async with session() as s:
        await begin_write(s)
        await lock_company(s, company_id)
        dup = await s.scalar(select(Reminder).where(
            Reminder.company_id == company_id, Reminder.title == title,
            Reminder.due == due, Reminder.event_id == event_id,
        ).order_by(Reminder.id).limit(1))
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

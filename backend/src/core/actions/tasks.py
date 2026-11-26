"""Действия компаний и разрешённые переходы."""
from typing import Optional

from sqlalchemy import and_, delete, func, or_, select

from ...db.engine import session
from ...db.models import Task
from ._common import ActionConflict, _dict, _now, _visible, begin_write, lock_company, normalize_due

TASK_STATUS = ("todo", "doing", "done")

async def list_tasks(companies: Optional[set[str]] = None) -> list[dict]:
    async with session() as s:
        rows = (await s.scalars(select(Task).where(_visible(Task, companies)).order_by(Task.status == "done", func.nullif(Task.due, "").asc().nulls_last(), Task.id))).all()
    return [_dict(r) for r in rows]


async def add_task(company_id: str, text: str, *, owner: str = "", due: str = "", event_id: str = "",
                   event_title: str = "", insight_id: str = "", created_by: str = "") -> tuple[dict, bool]:
    """Добавляет действие, если такой шаг ещё не открыт для компании и события."""
    due = normalize_due(due)
    async with session() as s:
        await begin_write(s)
        await lock_company(s, company_id)
        dup = await _open_duplicate(s, company_id, text, event_id=event_id, insight_id=insight_id)
        if dup:
            return _dict(dup), True
        task = Task(company_id=company_id, text=text, owner=owner, due=due, status="todo", event_id=event_id,
                    event_title=event_title, insight_id=insight_id, created_by=created_by,
                    created_at=_now(), updated_at=_now())
        s.add(task)
        await s.flush()
        return _dict(task), False


async def _open_duplicate(s, company_id, text, *, event_id, insight_id, exclude_id=None):
    query = select(Task).where(Task.company_id == company_id, Task.text == text, Task.status != "done")
    if event_id:
        same_event = Task.event_id == event_id
        if insight_id:
            same_event = or_(same_event, and_(Task.event_id == "", Task.insight_id == insight_id))
        query = query.where(same_event)
    elif insight_id:
        query = query.where(Task.insight_id == insight_id)
    else:
        query = query.where(Task.event_id == "", Task.insight_id == "")
    if exclude_id is not None:
        query = query.where(Task.id != exclude_id)
    return await s.scalar(query.order_by(Task.id).limit(1))


async def update_task(task_id: int, companies: set[str] | None, *, status: str | None = None,
                      owner: str | None = None, due: str | None = None) -> dict | None:
    async with session() as s:
        await begin_write(s)
        scope = (Task.id == task_id, _visible(Task, companies))
        company_id = await s.scalar(select(Task.company_id).where(*scope))
        if company_id is None:
            return None
        await lock_company(s, company_id)
        task = await s.scalar(select(Task).where(*scope).with_for_update())
        if task is None:
            return None
        if status is not None and status != task.status:
            if status not in TASK_STATUS or task.status not in TASK_STATUS or abs(TASK_STATUS.index(status) - TASK_STATUS.index(task.status)) != 1:
                raise ActionConflict("Переместите действие на соседний этап")
            if task.status == "done" and await _open_duplicate(
                s, company_id, task.text, event_id=task.event_id,
                insight_id=task.insight_id, exclude_id=task.id,
            ):
                raise ActionConflict("Такое действие уже открыто")
            task.status = status
        if owner is not None:
            task.owner = owner
        if due is not None:
            task.due = normalize_due(due)
        task.updated_at = _now()
        await s.flush()
        return _dict(task)


async def delete_task(task_id: int, companies: Optional[set[str]]) -> bool:
    async with session() as s:
        res = await s.execute(delete(Task).where(Task.id == task_id, _visible(Task, companies)))
        return res.rowcount > 0

"""«Мои действия», напоминания и обращения в банк."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, field_validator

from ....core import actions as acts
from ....core.actions._common import normalize_due
from ....core.news_service import event_title
from .deps import check_company, current_user, in_thread, visible_companies

router = APIRouter()


class DatedAction(BaseModel):
    @field_validator("due", check_fields=False)
    @classmethod
    def valid_due(cls, due: str | None) -> str | None:
        return None if due is None else normalize_due(due)


class TaskIn(DatedAction):
    company_id: str
    text: str = Field(..., min_length=3, max_length=500)
    owner: str = Field("", max_length=60)
    due: Optional[str] = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    priority: Optional[str] = None
    event_id: Optional[str] = Field(None, max_length=80)
    insight_id: Optional[str] = Field(None, max_length=80)


class TaskPatch(DatedAction):
    status: Optional[str] = Field(None, pattern="^(todo|doing|done)$")
    owner: Optional[str] = Field(None, max_length=60)
    due: Optional[str] = Field(None, pattern=r"^(\d{4}-\d{2}-\d{2})?$")


@router.get("/tasks")
async def list_tasks():
    """Действия по всем компаниям пользователя: открытые сверху, по сроку."""
    return {"tasks": await acts.list_tasks(visible_companies()), "statuses": {"todo": "Сделать", "doing": "В работе", "done": "Готово"}}


@router.post("/tasks")
async def create_task(body: TaskIn):
    check_company(body.company_id)
    ev_title = await in_thread(event_title, body.event_id) if body.event_id else ""
    task, dup = await acts.add_task(body.company_id, body.text.strip(), owner=body.owner.strip(),
                              due=body.due or acts.default_due(body.priority), event_id=body.event_id or "",
                              event_title=ev_title, insight_id=body.insight_id or "",
                              created_by=current_user()["login"])
    return {"task": task, "duplicate": dup}


@router.patch("/tasks/{task_id}")
async def patch_task(task_id: int, body: TaskPatch):
    try:
        task = await acts.update_task(task_id, visible_companies(), status=body.status,
                                 owner=None if body.owner is None else body.owner.strip(), due=body.due)
    except acts.ActionConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(422, "Укажите существующую дату в формате ГГГГ-ММ-ДД") from exc
    if not task:
        raise HTTPException(404, "Действие не найдено")
    return {"task": task}


class ReminderIn(DatedAction):
    company_id: str
    title: str = Field(..., min_length=3, max_length=500)
    due: Optional[str] = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    note: str = Field("", max_length=300)
    event_id: Optional[str] = Field(None, max_length=80)
    insight_id: Optional[str] = Field(None, max_length=80)
    priority: Optional[str] = None


@router.post("/reminders")
async def create_reminder(body: ReminderIn):
    """Напоминание попадает в календарь на сайте, без файла для внешнего календаря."""
    check_company(body.company_id)
    item, dup = await acts.add_reminder(body.company_id, body.title.strip(), due=body.due or acts.default_due(body.priority),
                                  note=body.note.strip(), event_id=body.event_id or "", insight_id=body.insight_id or "",
                                  created_by=current_user()["login"])
    return {"reminder": item, "duplicate": dup}


@router.delete("/reminders/{reminder_id}")
async def remove_reminder(reminder_id: int):
    """Удалить напоминание из календаря (кнопка «×» у события в календаре)."""
    if not await acts.delete_reminder(reminder_id, visible_companies()):
        raise HTTPException(404, "Напоминание не найдено")
    return {"ok": True}


@router.delete("/tasks/{task_id}")
async def remove_task(task_id: int):
    if not await acts.delete_task(task_id, visible_companies()):
        raise HTTPException(404, "Действие не найдено")
    return {"ok": True}


class RequestIn(BaseModel):
    company_id: str
    kind: str = Field(..., pattern="^(manager|callback|application)$")
    product: str = Field("", max_length=200)
    comment: str = Field("", max_length=1000)
    event_id: Optional[str] = Field(None, max_length=80)


class RequestPatch(BaseModel):
    status: str = Field(..., pattern="^(accepted|resolved|cancelled)$")


@router.get("/requests")
async def list_requests():
    """Мои обращения в банк: номер, тип, продукт, событие, статус."""
    return {"items": await acts.list_requests(visible_companies()), "statuses": acts.REQUEST_STATUS}


@router.post("/requests")
async def create_request(body: RequestIn):
    """Обращение к менеджеру после разбора. В прототипе сохраняется; в банке уходит в CRM менеджеру клиента."""
    check_company(body.company_id)
    ev_title = await in_thread(event_title, body.event_id) if body.event_id else ""
    req = await acts.add_request(body.company_id, body.kind, product=body.product.strip(), comment=body.comment.strip(),
                           event_id=body.event_id or "", event_title=ev_title,
                           created_by=current_user()["login"])
    return {"request": req, "message": "Менеджер свяжется в течение рабочего дня. В демо обращение сохранено со статусом «принято»."}


@router.patch("/requests/{req_id}")
async def patch_request(req_id: int, body: RequestPatch):
    try:
        req = await acts.update_request(req_id, visible_companies(), body.status)
    except acts.ActionConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    if not req:
        raise HTTPException(404, "Обращение не найдено")
    return {"request": req}

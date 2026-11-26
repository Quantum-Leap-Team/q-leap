"""«Мои действия», напоминания и обращения в банк."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException

from ....core import actions as acts
from ....core.news_service import event_title
from .deps import check_company, current_user, in_thread, visible_companies
from ..schemas import (
    ReminderCreateOut, ReminderIn, RequestChangeOut, RequestCreateOut,
    RequestIn, RequestListOut, RequestPatch, TaskChangeOut, TaskCreateOut,
    TaskIn, TaskListOut, TaskPatch,
)

router = APIRouter()


@router.get("/tasks", response_model=TaskListOut)
async def list_tasks():
    """Действия по всем компаниям пользователя: открытые сверху, по сроку."""
    return {"tasks": await acts.list_tasks(visible_companies()), "statuses": {"todo": "Сделать", "doing": "В работе", "done": "Готово"}}


@router.post("/tasks", response_model=TaskCreateOut)
async def create_task(body: TaskIn, user: Annotated[dict, Depends(current_user)]):
    check_company(body.company_id)
    ev_title = await in_thread(event_title, body.event_id) if body.event_id else ""
    task, dup = await acts.add_task(body.company_id, body.text, owner=body.owner,
                              due=body.due or acts.default_due(body.priority), event_id=body.event_id or "",
                              event_title=ev_title, insight_id=body.insight_id or "",
                              created_by=user["login"])
    return {"task": task, "duplicate": dup}


@router.patch("/tasks/{task_id}", response_model=TaskChangeOut)
async def patch_task(task_id: int, body: TaskPatch):
    try:
        task = await acts.update_task(task_id, visible_companies(), status=body.status,
                                 owner=body.owner, due=body.due)
    except acts.ActionConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(422, "Укажите существующую дату в формате ГГГГ-ММ-ДД") from exc
    if not task:
        raise HTTPException(404, "Действие не найдено")
    return {"task": task}


@router.post("/reminders", response_model=ReminderCreateOut)
async def create_reminder(body: ReminderIn, user: Annotated[dict, Depends(current_user)]):
    """Напоминание попадает в календарь на сайте, без файла для внешнего календаря."""
    check_company(body.company_id)
    item, dup = await acts.add_reminder(body.company_id, body.title, due=body.due or acts.default_due(body.priority),
                                  note=body.note, event_id=body.event_id or "", insight_id=body.insight_id or "",
                                  created_by=user["login"])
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


@router.get("/requests", response_model=RequestListOut)
async def list_requests():
    """Мои обращения в банк: номер, тип, продукт, событие, статус."""
    return {"items": await acts.list_requests(visible_companies()), "statuses": acts.REQUEST_STATUS}


@router.post("/requests", response_model=RequestCreateOut)
async def create_request(body: RequestIn, user: Annotated[dict, Depends(current_user)]):
    """Обращение к менеджеру после разбора. В прототипе сохраняется; в банке уходит в CRM менеджеру клиента."""
    check_company(body.company_id)
    ev_title = await in_thread(event_title, body.event_id) if body.event_id else ""
    req = await acts.add_request(body.company_id, body.kind, product=body.product, comment=body.comment,
                           event_id=body.event_id or "", event_title=ev_title,
                           created_by=user["login"])
    return {"request": req, "message": "Менеджер свяжется в течение рабочего дня. В демо обращение сохранено со статусом «принято»."}


@router.patch("/requests/{req_id}", response_model=RequestChangeOut)
async def patch_request(req_id: int, body: RequestPatch):
    try:
        req = await acts.update_request(req_id, visible_companies(), body.status)
    except acts.ActionConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    if not req:
        raise HTTPException(404, "Обращение не найдено")
    return {"request": req}

"""
HTTP API хаба агентов (/api/hub): через него работают MCP-сервер, адаптеры моделей и Dashboard.

Доступ: заголовок Authorization: Bearer <токен>. Токен агента выдаётся при регистрации (один раз);
токен администратора — переменная HUB_ADMIN_TOKEN на сервере: регистрация агентов и просмотр всего.
Права ролей и областей памяти — в hub/agents.py и hub/memory.py; HubError → код ответа (обработчик в main.py).
"""

from __future__ import annotations

import hmac
from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, Field

from ...hub import agents, coordinator, github, memory, messaging, tasks

router = APIRouter()

ADMIN = {"id": "admin", "name": "Администратор хаба", "role": "coordinator", "capabilities": [], "kind": "other"}


async def caller(authorization: str = Header("")) -> dict:
    token = authorization[7:].strip() if authorization.lower().startswith("bearer ") else ""
    admin = agents.admin_token()
    if admin and token and hmac.compare_digest(token, admin):
        return ADMIN
    agent = await agents.authenticate(token)
    if not agent:
        raise HTTPException(401, "Нужен токен агента или администратора хаба")
    return agent


def admin_only(who: dict = Depends(caller)) -> dict:
    if who is not ADMIN:
        raise HTTPException(403, "Только администратор хаба")
    return who


# ---------------------------------------------------------------- агенты
class AgentIn(BaseModel):
    id: str = Field(..., max_length=39)
    name: str = Field(..., max_length=80)
    kind: str
    owner: str = Field(..., max_length=60)
    role: str = "developer"
    capabilities: list[str] = []


@router.post("/agents")
async def register_agent(body: AgentIn, _: dict = Depends(admin_only)):
    """Зарегистрировать агента участника; токен показывается один раз — передайте его владельцу агента."""
    agent, token = await agents.register(body.id, body.name, body.kind, body.owner, body.role, body.capabilities)
    return {"agent": agent, "token": token}


@router.post("/agents/{agent_id}/token")
async def rotate_agent_token(agent_id: str, _: dict = Depends(admin_only)):
    return {"token": await agents.rotate_token(agent_id)}


@router.get("/agents")
async def list_agents(_: dict = Depends(caller)):
    return {"items": await agents.list_agents()}


@router.get("/me")
async def me(who: dict = Depends(caller)):
    return {"agent": who, "can": sorted(agents.CAN.get(who["role"], set())), "github": {
        "enabled": github.enabled(), "repo": github.repo(), "base": github.base_branch()}}


# ---------------------------------------------------------------- задачи
class TaskIn(BaseModel):
    title: str = Field(..., max_length=200)
    description: str = Field("", max_length=20000)
    priority: int = Field(2, ge=1, le=3)
    capabilities: list[str] = []
    assignee: Optional[str] = None
    parent_id: Optional[int] = None


class NoteIn(BaseModel):
    note: str = Field("", max_length=4000)


class StatusIn(NoteIn):
    status: str


class HandoffIn(NoteIn):
    to: str


class PrIn(BaseModel):
    summary: str = Field(..., min_length=3, max_length=20000)
    draft: bool = False


class ResultIn(BaseModel):
    result: str = Field(..., min_length=1, max_length=20000)


@router.get("/tasks")
async def list_tasks(status: Optional[str] = None, assignee: Optional[str] = None, _: dict = Depends(caller)):
    return {"items": await tasks.list_tasks(status=status, assignee=assignee)}


@router.post("/tasks")
async def create_task(body: TaskIn, who: dict = Depends(caller)):
    return await tasks.create(who, body.title, body.description, body.priority, body.capabilities, body.assignee,
                              body.parent_id)


@router.get("/tasks/{task_id}")
async def get_task(task_id: int, _: dict = Depends(caller)):
    return {**await tasks.get(task_id), "messages": await messaging.recent(50, task_id=task_id)}


@router.post("/tasks/{task_id}/take")
async def take_task(task_id: int, who: dict = Depends(caller)):
    return await tasks.take(who, task_id)


@router.post("/tasks/{task_id}/heartbeat")
async def heartbeat(task_id: int, body: NoteIn, who: dict = Depends(caller)):
    return await tasks.heartbeat(who, task_id, body.note)


@router.post("/tasks/{task_id}/status")
async def set_status(task_id: int, body: StatusIn, who: dict = Depends(caller)):
    return await tasks.update_status(who, task_id, body.status, body.note)


@router.post("/tasks/{task_id}/handoff")
async def handoff(task_id: int, body: HandoffIn, who: dict = Depends(caller)):
    return await tasks.handoff(who, task_id, body.to, body.note)


@router.post("/tasks/{task_id}/branch")
async def start_branch(task_id: int, who: dict = Depends(caller)):
    return await tasks.start_branch(who, task_id)


@router.post("/tasks/{task_id}/pr")
async def submit_pr(task_id: int, body: PrIn, who: dict = Depends(caller)):
    return await tasks.submit_pr(who, task_id, body.summary, body.draft)


class ReviewIn(BaseModel):
    verdict: str = Field(..., pattern="^(approve|changes)$")
    comments: str = Field("", max_length=20000)


@router.get("/tasks/{task_id}/diff")
async def task_diff(task_id: int, who: dict = Depends(caller)):
    """Изменения PR задачи (для ревью — проверяемого PR): файлы и патчи."""
    return await tasks.pr_diff(who, task_id)


@router.post("/tasks/{task_id}/review")
async def submit_review(task_id: int, body: ReviewIn, who: dict = Depends(caller)):
    """Вердикт ревьюера: комментарий в PR на GitHub; changes — задача возвращается автору с замечаниями."""
    return await tasks.submit_review(who, task_id, body.verdict, body.comments)


@router.post("/tasks/{task_id}/complete")
async def complete(task_id: int, body: ResultIn, who: dict = Depends(caller)):
    return await tasks.complete(who, task_id, body.result)


@router.post("/tasks/{task_id}/cancel")
async def cancel(task_id: int, body: NoteIn, who: dict = Depends(caller)):
    return await tasks.cancel(who, task_id, body.note)


# ---------------------------------------------------------------- сообщения
class MessageIn(BaseModel):
    body: str = Field(..., min_length=1, max_length=8000)
    to: Optional[str] = None
    task_id: Optional[int] = None


@router.post("/messages")
async def send_message(body: MessageIn, who: dict = Depends(caller)):
    agents.require(who, "message")
    return await messaging.send(who["id"], body.body, recipient=body.to, task_id=body.task_id)


@router.get("/messages/inbox")
async def inbox(unread_only: bool = True, who: dict = Depends(caller)):
    if who is ADMIN:
        raise HTTPException(400, "У администратора нет входящих")
    return {"items": await messaging.inbox(who["id"], unread_only=unread_only)}


@router.get("/messages")
async def feed(limit: int = Query(100, ge=1, le=500), task_id: Optional[int] = None, _: dict = Depends(caller)):
    return {"items": await messaging.recent(limit, task_id=task_id)}


# ---------------------------------------------------------------- общая память
class MemoryIn(BaseModel):
    value: str = Field(..., min_length=1, max_length=20000)
    tags: Optional[list[str]] = None
    expected_version: Optional[int] = None


@router.get("/memory")
async def memory_search(q: str = "", scope: Optional[str] = None, who: dict = Depends(caller)):
    return {"items": await memory.search(who, q, scope)}


@router.get("/memory/{scope}/{key}")
async def memory_get(scope: str, key: str, who: dict = Depends(caller)):
    item = await memory.get(who, scope, key)
    if item is None:
        raise HTTPException(404, "Записи нет")
    return item


@router.put("/memory/{scope}/{key}")
async def memory_put(scope: str, key: str, body: MemoryIn, who: dict = Depends(caller)):
    return await memory.put(who, scope, key, body.value, body.tags, body.expected_version)


@router.delete("/memory/{scope}/{key}")
async def memory_delete(scope: str, key: str, who: dict = Depends(caller)):
    return {"deleted": await memory.delete(who, scope, key)}


# ---------------------------------------------------------------- координатор и Dashboard
@router.post("/coordinator/run")
async def run_coordinator(who: dict = Depends(caller)):
    agents.require(who, "assign")
    return await coordinator.run_once()


@router.get("/overview")
async def overview(_: dict = Depends(caller)):
    """Всё для Dashboard одним запросом: агенты, задачи, сообщения, общая память, прогресс."""
    items = await tasks.list_tasks()
    counts = await tasks.counts()
    closed = counts.get("done", 0)
    total = sum(n for st, n in counts.items() if st != "cancelled")
    return {"agents": await agents.list_agents(), "tasks": items, "counts": counts,
            "progress": {"done": closed, "total": total, "share": round(closed / total, 3) if total else None},
            "messages": await messaging.recent(80), "memory": await memory.all_entries(80),
            "github": {"enabled": github.enabled(), "repo": github.repo(), "base": github.base_branch()}}

"""HTTP-клиент хаба агентов: им пользуются MCP-сервер и адаптеры. Не зависит от БД и кода сервера."""

from __future__ import annotations

import os
from typing import Any, Optional
from urllib.parse import quote

import httpx


class HubClientError(Exception):
    pass


class HubClient:
    def __init__(self, url: Optional[str] = None, token: Optional[str] = None, timeout: float = 60):
        self.url = (url or os.environ.get("HUB_URL") or "http://localhost:8000").rstrip("/")
        self.token = token or os.environ.get("HUB_TOKEN") or ""
        if not self.token:
            raise HubClientError("Нужен токен агента: переменная HUB_TOKEN")
        self._http = httpx.AsyncClient(base_url=self.url + "/api/hub", timeout=timeout,
                                       headers={"Authorization": f"Bearer {self.token}"})

    async def close(self) -> None:
        await self._http.aclose()

    async def _call(self, method: str, path: str, json: Any = None, params: Optional[dict] = None) -> Any:
        try:
            r = await self._http.request(method, path, json=json, params={k: v for k, v in (params or {}).items() if v is not None})
        except httpx.HTTPError as exc:
            raise HubClientError(f"Хаб {self.url} недоступен: {exc}") from exc
        if r.status_code >= 400:
            try:
                detail = r.json().get("detail")
            except ValueError:
                detail = r.text[:300]
            raise HubClientError(f"{r.status_code}: {detail}")
        return r.json()

    # агенты и сообщения
    async def me(self):
        return await self._call("GET", "/me")

    async def agents(self):
        return (await self._call("GET", "/agents"))["items"]

    async def inbox(self, unread_only: bool = True):
        return (await self._call("GET", "/messages/inbox", params={"unread_only": unread_only}))["items"]

    async def send(self, body: str, to: Optional[str] = None, task_id: Optional[int] = None):
        return await self._call("POST", "/messages", {"body": body, "to": to, "task_id": task_id})

    # задачи
    async def tasks(self, status: Optional[str] = None, assignee: Optional[str] = None):
        return (await self._call("GET", "/tasks", params={"status": status, "assignee": assignee}))["items"]

    async def task(self, task_id: int):
        return await self._call("GET", f"/tasks/{task_id}")

    async def create_task(self, title: str, description: str = "", priority: int = 2, capabilities: Optional[list] = None,
                          assignee: Optional[str] = None, parent_id: Optional[int] = None):
        return await self._call("POST", "/tasks", {"title": title, "description": description, "priority": priority,
                                                   "capabilities": capabilities or [], "assignee": assignee,
                                                   "parent_id": parent_id})

    async def take(self, task_id: int):
        return await self._call("POST", f"/tasks/{task_id}/take")

    async def heartbeat(self, task_id: int, note: str = ""):
        return await self._call("POST", f"/tasks/{task_id}/heartbeat", {"note": note})

    async def set_status(self, task_id: int, status: str, note: str = ""):
        return await self._call("POST", f"/tasks/{task_id}/status", {"status": status, "note": note})

    async def handoff(self, task_id: int, to: str, note: str):
        return await self._call("POST", f"/tasks/{task_id}/handoff", {"to": to, "note": note})

    async def start_branch(self, task_id: int):
        return await self._call("POST", f"/tasks/{task_id}/branch")

    async def submit_pr(self, task_id: int, summary: str, draft: bool = False):
        return await self._call("POST", f"/tasks/{task_id}/pr", {"summary": summary, "draft": draft})

    async def pr_diff(self, task_id: int):
        return await self._call("GET", f"/tasks/{task_id}/diff")

    async def submit_review(self, task_id: int, verdict: str, comments: str = ""):
        return await self._call("POST", f"/tasks/{task_id}/review", {"verdict": verdict, "comments": comments})

    async def complete(self, task_id: int, result: str):
        return await self._call("POST", f"/tasks/{task_id}/complete", {"result": result})

    # общая память
    async def memory_search(self, q: str = "", scope: Optional[str] = None):
        return (await self._call("GET", "/memory", params={"q": q, "scope": scope}))["items"]

    async def memory_get(self, scope: str, key: str):
        return await self._call("GET", f"/memory/{quote(scope, safe='')}/{quote(key, safe='')}")

    async def memory_put(self, scope: str, key: str, value: str, tags: Optional[list] = None,
                         expected_version: Optional[int] = None):
        return await self._call("PUT", f"/memory/{quote(scope, safe='')}/{quote(key, safe='')}",
                                {"value": value, "tags": tags, "expected_version": expected_version})

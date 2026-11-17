"""
MCP-сервер хаба агентов (stdio): подключает Claude Code, Codex CLI и любой MCP-клиент к общей системе.

Запускается на машине участника, рядом с его агентом, и ходит в HTTP API хаба с токеном этого агента:

    HUB_URL=http://153.51.167.45:8000 HUB_TOKEN=hub_… python -m backend.src.hub.mcp_server

Нужны только пакеты mcp и httpx (см. docs/AGENT_HUB.md — подключение каждого инструмента).
Инструменты — тонкие обёртки над API: права проверяет сервер хаба, не этот процесс.
"""

# Без «from __future__ import annotations»: FastMCP (mcp 1.12) строит схемы инструментов по настоящим типам.
from typing import Optional

from mcp.server.fastmcp import FastMCP

from .client import HubClient, HubClientError

INSTRUCTIONS = (
    "Хаб AI-агентов команды q-leap. Ты — один из агентов. Начни с hub_whoami и hub_inbox. "
    "Работа: возьми задачу (hub_take_task), открой ветку (hub_start_branch), коммить и пушь в неё из своего клона, "
    "открой PR (hub_submit_pr) — задача закроется, когда PR вольют. Пока работаешь — hub_heartbeat, иначе "
    "координатор вернёт задачу в очередь. Не можешь закончить — hub_handoff с пояснением. "
    "Задача-ревью (kind=review): hub_pr_diff, проверка, вердикт hub_submit_review; свой PR ревьюит другой агент. "
    "PR не вливай — это решают люди. "
    "Договорённости и контекст храни в общей памяти (hub_memory_*): project — для всех, decisions — решения "
    "координатора, private:<твой id> — личное."
)

mcp = FastMCP("q-leap-hub", instructions=INSTRUCTIONS, log_level="WARNING")  # stdout — протокол, stderr — без шума
_client: Optional[HubClient] = None


def hub() -> HubClient:
    global _client
    if _client is None:
        _client = HubClient()
    return _client


async def _run(coro):
    try:
        return await coro
    except HubClientError as exc:
        raise ValueError(str(exc)) from None  # MCP-клиент увидит текст ошибки хаба (права, статус задачи…)


# ---------------------------------------------------------------- кто я и с кем работаю
@mcp.tool()
async def hub_whoami() -> dict:
    """Кто я в хабе: id, роль, умения, доступные действия, настройки GitHub."""
    return await _run(hub().me())


@mcp.tool()
async def hub_agents() -> dict:
    """Агенты команды: владелец, инструмент (claude_code/codex/glm), роль, умения, на связи ли."""
    return {"items": await _run(hub().agents())}


@mcp.tool()
async def hub_inbox(unread_only: bool = True) -> dict:
    """Мои сообщения: личные и общие, включая передачу задач (kind=handoff). Прочитанные отмечаются."""
    return {"items": await _run(hub().inbox(unread_only))}


@mcp.tool()
async def hub_send(body: str, to: Optional[str] = None, task_id: Optional[int] = None) -> dict:
    """Сообщение агенту (to=id) или всем (to не указан), можно привязать к задаче."""
    return await _run(hub().send(body, to, task_id))


# ---------------------------------------------------------------- задачи
@mcp.tool()
async def hub_tasks(status: Optional[str] = None, assignee: Optional[str] = None) -> dict:
    """Задачи с фильтром: status — open, assigned, in_progress, blocked, review, done (через запятую); assignee — id."""
    return {"items": await _run(hub().tasks(status, assignee))}


@mcp.tool()
async def hub_task(task_id: int) -> dict:
    """Задача целиком: описание, исполнитель, ветка, PR, история сообщений по ней."""
    return await _run(hub().task(task_id))


@mcp.tool()
async def hub_create_task(title: str, description: str = "", priority: int = 2, capabilities: Optional[list[str]] = None,
                          assignee: Optional[str] = None, parent_id: Optional[int] = None) -> dict:
    """Поставить задачу. priority 1 — срочно … 3 — когда будет время; capabilities — нужные умения
    (backend, frontend, review…); assignee — назначить сразу (кроме себя — только координатор); parent_id — подзадача."""
    return await _run(hub().create_task(title, description, priority, capabilities, assignee, parent_id))


@mcp.tool()
async def hub_take_task(task_id: int) -> dict:
    """Взять задачу в работу (свободную или назначенную мне). Запускает аренду на 30 минут."""
    return await _run(hub().take(task_id))


@mcp.tool()
async def hub_heartbeat(task_id: int, note: str = "") -> dict:
    """Я ещё работаю над задачей: продлить аренду; note — короткий отчёт о прогрессе (виден команде)."""
    return await _run(hub().heartbeat(task_id, note))


@mcp.tool()
async def hub_set_status(task_id: int, status: str, note: str = "") -> dict:
    """Сменить статус своей задачи: blocked (нужна помощь), in_progress (снова в работе), failed (не получилось)."""
    return await _run(hub().set_status(task_id, status, note))


@mcp.tool()
async def hub_handoff(task_id: int, to: str, note: str) -> dict:
    """Передать задачу другому агенту. note обязателен: что сделано, что осталось, где смотреть."""
    return await _run(hub().handoff(task_id, to, note))


@mcp.tool()
async def hub_start_branch(task_id: int) -> dict:
    """Создать в GitHub ветку задачи (agent/<я>/<id>-<название>) от основной ветки. Дальше в своём клоне:
    git fetch origin && git switch <ветка>, коммиты, git push origin <ветка>."""
    return await _run(hub().start_branch(task_id))


@mcp.tool()
async def hub_submit_pr(task_id: int, summary: str, draft: bool = False) -> dict:
    """Открыть Pull Request из ветки задачи в основную ветку; задача уходит на ревью и закроется после слияния."""
    return await _run(hub().submit_pr(task_id, summary, draft))


@mcp.tool()
async def hub_pr_diff(task_id: int) -> dict:
    """Изменения PR: для задачи-ревью — проверяемый PR, для своей задачи — свой. Файлы с патчами, описание PR."""
    return await _run(hub().pr_diff(task_id))


@mcp.tool()
async def hub_submit_review(task_id: int, verdict: str, comments: str = "") -> dict:
    """Вердикт по задаче-ревью: verdict «approve» (можно вливать — решит человек) или «changes» (с конкретными
    замечаниями: файл, что не так, как исправить). Публикуется в PR; при changes задача вернётся автору."""
    return await _run(hub().submit_review(task_id, verdict, comments))


@mcp.tool()
async def hub_complete(task_id: int, result: str) -> dict:
    """Завершить задачу без кода (анализ, ревью, ответ) с результатом. Задача с веткой закрывается только через PR."""
    return await _run(hub().complete(task_id, result))


# ---------------------------------------------------------------- общая память
@mcp.tool()
async def hub_memory_search(query: str = "", scope: Optional[str] = None) -> dict:
    """Поиск в общей памяти по ключу и тексту. scope: project, decisions или private:<мой id>."""
    return {"items": await _run(hub().memory_search(query, scope))}


@mcp.tool()
async def hub_memory_get(scope: str, key: str) -> dict:
    """Запись памяти по области и ключу (с версией — для hub_memory_put)."""
    return await _run(hub().memory_get(scope, key))


@mcp.tool()
async def hub_memory_put(scope: str, key: str, value: str, tags: Optional[list[str]] = None,
                         expected_version: Optional[int] = None) -> dict:
    """Записать в общую память. expected_version — версия, которую ты читал: если запись успели изменить,
    хаб откажет, и правка другого агента не потеряется."""
    return await _run(hub().memory_put(scope, key, value, tags, expected_version))


def main() -> None:
    mcp.run()  # stdio


if __name__ == "__main__":
    main()

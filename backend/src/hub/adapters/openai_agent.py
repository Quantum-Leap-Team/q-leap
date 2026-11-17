"""
Адаптер для моделей без MCP-клиента: GLM, Qwen, DeepSeek, Kimi через шлюз Альфа-Хак и любой
OpenAI-совместимый API с function calling.

Агент-адаптер работает как участник хаба со своим токеном: берёт назначенные ему задачи, решает их
циклом tool calling и сдаёт результат — завершением задачи или PR из ветки задачи.

Инструменты модели:
  * все инструменты хаба — те же, что у MCP-сервера (схемы берутся из него, без дублирования);
  * работа с клоном репозитория (--workdir): repo_list, repo_read, repo_write, repo_commit_push.
    Пути — только внутри клона, .git недоступен; коммит пушится только в ветку текущей задачи.

Запуск на машине участника (клон репозитория уже есть, git настроен на push):
    HUB_URL=… HUB_TOKEN=hub_… ALPHA_API_KEY=… \\
    python -m backend.src.hub.adapters.openai_agent --workdir ~/q-leap --model z-ai/glm-5.3-flash [--once] [--propose]

--propose — автопилот: нет задач — модель изучает репозиторий и ставит одну задачу-улучшение (лимиты хаба).
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import subprocess
from pathlib import Path
from typing import Any, Optional

import httpx

from .. import mcp_server
from ..client import HubClient, HubClientError

DEFAULT_BASE = os.environ.get("ALPHA_API_BASE_URL", "https://api.alfahack-gateway26.ru/v1")
DEFAULT_MODEL = os.environ.get("HUB_AGENT_MODEL") or os.environ.get("ALPHA_MODEL") or "z-ai/glm-5.3-flash"
MAX_STEPS = int(os.environ.get("HUB_AGENT_MAX_STEPS", "30"))
FINISHING = {"hub_submit_pr", "hub_complete", "hub_handoff", "hub_submit_review"}  # после них задача закончена
MAX_READ = 60_000

SYSTEM = (
    "Ты — AI-агент разработчика в команде q-leap и работаешь через хаб агентов. "
    "Решай назначенную задачу инструментами. Задача-ревью (kind=review): hub_pr_diff, проверка, вердикт "
    "hub_submit_review (approve или changes с конкретными замечаниями). "
    "Код меняй только инструментами repo_*; когда изменения готовы — "
    "hub_start_branch (если ветки ещё нет), repo_commit_push, затем hub_submit_pr с описанием. "
    "Задачу без кода (анализ, ревью, ответ) заверши hub_complete с результатом. Не можешь закончить — hub_handoff "
    "другому агенту с пояснением или hub_set_status(blocked). Договорённости смотри и записывай в общей памяти "
    "(hub_memory_*). Никогда не вливай PR и не пушь в main. Отвечай по-русски."
)
PROPOSE = (
    "Назначенных задач нет. Изучи репозиторий (repo_list, repo_read) и предложи ОДНО полезное улучшение: ошибку, "
    "недостающий тест, производительность, понятность для проверяющих, UX. Сначала hub_tasks и hub_memory_search — "
    "не дублируй существующее. Затем hub_create_task: название, описание (проблема, решение, как проверить), приоритет."
)

REPO_TOOLS = [
    {"name": "repo_list", "description": "Файлы и папки по пути внутри клона репозитория.",
     "inputSchema": {"type": "object", "properties": {"path": {"type": "string", "default": "."}}}},
    {"name": "repo_read", "description": "Прочитать текстовый файл из клона репозитория.",
     "inputSchema": {"type": "object", "properties": {"path": {"type": "string"}}, "required": ["path"]}},
    {"name": "repo_write", "description": "Записать файл в клоне репозитория целиком (создать или заменить).",
     "inputSchema": {"type": "object", "properties": {"path": {"type": "string"}, "content": {"type": "string"}},
                     "required": ["path", "content"]}},
    {"name": "repo_commit_push", "description": "Закоммитить все изменения и запушить в ветку текущей задачи.",
     "inputSchema": {"type": "object", "properties": {"message": {"type": "string"}}, "required": ["message"]}},
]


class Repo:
    """Клон репозитория участника: пути только внутри него, .git закрыт, push — только в ветку задачи."""

    def __init__(self, root: Optional[str]):
        self.root = Path(root).resolve() if root else None
        self.branch: Optional[str] = None

    def _path(self, rel: str) -> Path:
        if not self.root:
            raise ValueError("Клон репозитория не подключён (--workdir)")
        p = (self.root / rel).resolve()
        if p != self.root and self.root not in p.parents or ".git" in p.relative_to(self.root).parts:
            raise ValueError(f"Путь вне репозитория: {rel}")
        return p

    def git(self, *args: str) -> str:
        r = subprocess.run(["git", *args], cwd=self.root, capture_output=True, text=True, timeout=120)
        if r.returncode != 0:
            raise ValueError(f"git {' '.join(args)}: {(r.stderr or r.stdout).strip()[:500]}")
        return r.stdout.strip()

    def switch(self, branch: str) -> None:
        if self.root:
            self.git("fetch", "origin", branch)
            self.git("switch", "-C", branch, f"origin/{branch}")
            self.branch = branch

    def call(self, name: str, args: dict) -> Any:
        if name == "repo_list":
            p = self._path(args.get("path") or ".")
            return sorted(f"{x.name}/" if x.is_dir() else x.name for x in p.iterdir() if x.name != ".git")
        if name == "repo_read":
            return self._path(args["path"]).read_text(encoding="utf-8")[:MAX_READ]
        if name == "repo_write":
            p = self._path(args["path"])
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(args["content"], encoding="utf-8")
            return {"written": args["path"], "bytes": len(args["content"].encode())}
        if name == "repo_commit_push":
            if not self.branch:
                raise ValueError("Нет ветки задачи: сначала hub_start_branch")
            if self.git("rev-parse", "--abbrev-ref", "HEAD") != self.branch:
                raise ValueError(f"Клон не на ветке задачи {self.branch}")
            self.git("add", "-A")
            if not self.git("status", "--porcelain"):
                return {"pushed": False, "reason": "нет изменений"}
            self.git("commit", "-m", args["message"])
            self.git("push", "origin", self.branch)
            return {"pushed": True, "branch": self.branch, "commit": self.git("rev-parse", "--short", "HEAD")}
        raise ValueError(f"Нет такого инструмента: {name}")


def _openai_tools(defs: list[dict]) -> list[dict]:
    return [{"type": "function", "function": {"name": d["name"], "description": d["description"],
                                              "parameters": d["inputSchema"]}} for d in defs]


class OpenAIAgent:
    def __init__(self, hub: HubClient, repo: Repo, model: str = DEFAULT_MODEL, base_url: str = DEFAULT_BASE,
                 api_key: Optional[str] = None):
        self.hub, self.repo, self.model = hub, repo, model
        self.llm = httpx.AsyncClient(base_url=base_url.rstrip("/"), timeout=120, headers={
            "Authorization": f"Bearer {api_key or os.environ.get('ALPHA_API_KEY') or os.environ.get('OPENAI_API_KEY', '')}"})
        self.tools: list[dict] = []
        self.propose_ideas = False

    async def setup(self) -> None:
        hub_defs = [{"name": t.name, "description": t.description or "", "inputSchema": t.inputSchema}
                    for t in await mcp_server.mcp.list_tools()]
        self.tools = _openai_tools(hub_defs + (REPO_TOOLS if self.repo.root else []))

    async def _tool(self, name: str, args: dict) -> str:
        try:
            if name.startswith("repo_"):
                out = await asyncio.to_thread(self.repo.call, name, args)
            else:
                mcp_server._client = self.hub  # инструменты MCP-сервера работают через клиент этого агента
                res = await mcp_server.mcp.call_tool(name, args)
                out = res[1] if isinstance(res, tuple) else res
                if not isinstance(out, (dict, list, str)):
                    out = [getattr(c, "text", str(c)) for c in out]
                if name == "hub_start_branch" and isinstance(out, dict):
                    out = out.get("result", out)
                    if out.get("branch"):
                        await asyncio.to_thread(self.repo.switch, out["branch"])
            return json.dumps(out, ensure_ascii=False, default=str)[:MAX_READ]
        except Exception as exc:
            return json.dumps({"error": str(exc)}, ensure_ascii=False)

    async def _chat(self, messages: list[dict]) -> dict:
        r = await self.llm.post("/chat/completions", json={"model": self.model, "messages": messages,
                                                          "tools": self.tools, "tool_choice": "auto",
                                                          "temperature": 0.2, "max_tokens": 4000})
        if r.status_code != 200:
            raise RuntimeError(f"Модель {self.model}: {r.status_code} {r.text[:300]}")
        return r.json()["choices"][0]["message"]

    async def _loop(self, messages: list[dict], finishing: set, heartbeat_task: Optional[int] = None) -> tuple[Optional[str], int]:
        """Цикл модель → инструменты, пока не вызван завершающий инструмент или не кончились шаги."""
        for step in range(MAX_STEPS):
            msg = await self._chat(messages)
            messages.append({k: v for k, v in msg.items() if k in ("role", "content", "tool_calls")})
            calls = msg.get("tool_calls") or []
            if not calls:
                messages.append({"role": "user", "content": "Продолжай инструментами: доведи дело до конца."})
                continue
            finished = None
            for c in calls:
                name = c["function"]["name"]
                try:
                    args = json.loads(c["function"].get("arguments") or "{}")
                except json.JSONDecodeError:
                    args = {}
                out = await self._tool(name, args)
                messages.append({"role": "tool", "tool_call_id": c["id"], "content": out})
                if name in finishing and '"error"' not in out[:20]:
                    finished = name
            if finished:
                return finished, step + 1
            if heartbeat_task:
                await self.hub.heartbeat(heartbeat_task)
        return None, MAX_STEPS

    async def work_on(self, task: dict) -> dict:
        """Решить одну задачу (в том числе ревью)."""
        task = await self.hub.take(task["id"])
        if task.get("branch"):
            await asyncio.to_thread(self.repo.switch, task["branch"])
        messages = [{"role": "system", "content": SYSTEM},
                    {"role": "user", "content": f"Задача #{task['id']} ({task.get('kind', 'task')}): {task['title']}\n\n"
                                                f"{task['description']}"}]
        finished, steps = await self._loop(messages, FINISHING, heartbeat_task=task["id"])
        if not finished:
            await self.hub.set_status(task["id"], "blocked", f"агент {self.model} не закончил за {MAX_STEPS} шагов")
        return {"task": task["id"], "finished_by": finished, "steps": steps}

    async def propose(self) -> dict:
        """Задач нет — предложить одно улучшение задачей в хабе (лимиты хаба не дают устроить поток идей)."""
        messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": PROPOSE}]
        finished, steps = await self._loop(messages, {"hub_create_task"})
        return {"task": None, "finished_by": finished or "нет идеи", "steps": steps}

    async def run_once(self) -> list[dict]:
        """Один проход: прочитать входящие и решить все задачи, назначенные этому агенту."""
        me = (await self.hub.me())["agent"]
        await self.hub.inbox()
        mine = await self.hub.tasks(status="assigned", assignee=me["id"])
        mine.sort(key=lambda t: t.get("kind") != "review")  # ревью — в первую очередь
        done = [await self.work_on(t) for t in mine]
        if not done and self.propose_ideas:
            done.append(await self.propose())
        return done


async def _main(args) -> None:
    hub = HubClient()
    agent = OpenAIAgent(hub, Repo(args.workdir), model=args.model, base_url=args.base_url)
    agent.propose_ideas = args.propose
    await agent.setup()
    while True:
        try:
            done = await agent.run_once()
            for d in done:
                print(f"[agent] {'задача #' + str(d['task']) if d['task'] else 'идея'}: "
                      f"{d['finished_by'] or 'не закончена'} за {d['steps']} шагов")
        except (HubClientError, RuntimeError) as exc:
            print(f"[agent] {exc}")
        if args.once:
            break
        await asyncio.sleep(args.interval)


def main() -> None:
    p = argparse.ArgumentParser(description="Агент хаба на OpenAI-совместимой модели (GLM и др.)")
    p.add_argument("--workdir", help="клон репозитория, в котором агент меняет код")
    p.add_argument("--model", default=DEFAULT_MODEL)
    p.add_argument("--base-url", default=DEFAULT_BASE)
    p.add_argument("--interval", type=float, default=30, help="секунд между проверками задач")
    p.add_argument("--once", action="store_true", help="один проход и выход")
    p.add_argument("--propose", action="store_true", help="без задач — предлагать улучшения (автопилот)")
    asyncio.run(_main(p.parse_args()))


if __name__ == "__main__":
    main()

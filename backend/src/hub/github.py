"""
GitHub для задач агентов: отдельная ветка на задачу, Pull Request в основную ветку, статус PR.

Настройка (переменные окружения хаба):
    HUB_GITHUB_REPO    owner/name, по умолчанию Quantum-Leap-Team/q-leap
    HUB_GITHUB_TOKEN   токен с правом contents:write и pull_requests:write (только своя переменная хаба —
                       случайный GITHUB_TOKEN окружения не подхватывается)
    HUB_GITHUB_API     адрес API, по умолчанию https://api.github.com (GitHub Enterprise — свой)
    HUB_BASE_BRANCH    куда открываются PR, по умолчанию main

Без токена хаб работает, но ветки и PR не создаёт: агент получает понятную ошибку, а не вымышленный PR.
Коммиты агенты пушат сами из своих клонов в ветку задачи; хаб создаёт ветку, PR и следит за его статусом.
"""

from __future__ import annotations

import os
import re
from typing import Optional

import httpx

from .agents import HubError


def repo() -> str:
    return os.environ.get("HUB_GITHUB_REPO", "Quantum-Leap-Team/q-leap")


def base_branch() -> str:
    return os.environ.get("HUB_BASE_BRANCH", "main")


def _token() -> Optional[str]:
    return os.environ.get("HUB_GITHUB_TOKEN") or None


def enabled() -> bool:
    return bool(_token())


def branch_name(agent_id: str, task_id: int, title: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", title.lower().encode("ascii", "ignore").decode()).strip("-")[:40] or "task"
    return f"agent/{agent_id}/{task_id}-{slug}"


def _client() -> httpx.AsyncClient:
    if not enabled():
        raise HubError("GitHub не настроен: задайте HUB_GITHUB_TOKEN на сервере хаба", 503)
    return httpx.AsyncClient(base_url=os.environ.get("HUB_GITHUB_API", "https://api.github.com"), timeout=20,
                             headers={"Authorization": f"Bearer {_token()}", "Accept": "application/vnd.github+json",
                                      "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "q-leap-agent-hub"})


def _fail(r: httpx.Response, what: str) -> HubError:
    try:
        msg = r.json().get("message", "")
    except ValueError:
        msg = r.text[:200]
    return HubError(f"GitHub: {what} — {r.status_code} {msg}", 502)


async def ensure_branch(branch: str) -> dict:
    """Ветка задачи от текущей вершины основной ветки; если уже есть — оставляем как есть."""
    async with _client() as c:
        r = await c.get(f"/repos/{repo()}/git/ref/heads/{branch}")
        if r.status_code == 200:
            return {"branch": branch, "created": False, "sha": r.json()["object"]["sha"]}
        base = await c.get(f"/repos/{repo()}/git/ref/heads/{base_branch()}")
        if base.status_code != 200:
            raise _fail(base, f"не найдена основная ветка {base_branch()}")
        sha = base.json()["object"]["sha"]
        r = await c.post(f"/repos/{repo()}/git/refs", json={"ref": f"refs/heads/{branch}", "sha": sha})
        if r.status_code not in (200, 201):
            raise _fail(r, f"не удалось создать ветку {branch}")
        return {"branch": branch, "created": True, "sha": sha}


async def open_pr(branch: str, title: str, body: str, draft: bool = False) -> dict:
    """PR из ветки задачи в основную; если PR из этой ветки уже открыт — возвращаем его."""
    async with _client() as c:
        owner = repo().split("/")[0]
        r = await c.get(f"/repos/{repo()}/pulls", params={"head": f"{owner}:{branch}", "state": "open"})
        if r.status_code == 200 and r.json():
            pr = r.json()[0]
            return {"number": pr["number"], "url": pr["html_url"], "created": False}
        r = await c.post(f"/repos/{repo()}/pulls", json={"title": title, "head": branch, "base": base_branch(),
                                                         "body": body, "draft": draft})
        if r.status_code != 201:
            raise _fail(r, "не удалось открыть PR (в ветке есть коммиты?)")
        pr = r.json()
        return {"number": pr["number"], "url": pr["html_url"], "created": True}


async def pr_state(number: int) -> str:
    """open | merged | closed."""
    async with _client() as c:
        r = await c.get(f"/repos/{repo()}/pulls/{number}")
        if r.status_code != 200:
            raise _fail(r, f"PR #{number} не найден")
        pr = r.json()
        return "merged" if pr.get("merged") else pr["state"]


async def pr_diff(number: int, max_chars: int = 60_000) -> dict:
    """Изменённые файлы PR с патчами — для ревью агентом."""
    async with _client() as c:
        pr = await c.get(f"/repos/{repo()}/pulls/{number}")
        if pr.status_code != 200:
            raise _fail(pr, f"PR #{number} не найден")
        files = await c.get(f"/repos/{repo()}/pulls/{number}/files", params={"per_page": 100})
        if files.status_code != 200:
            raise _fail(files, f"файлы PR #{number}")
    out, used = [], 0
    for f in files.json():
        patch = f.get("patch") or ""
        if used + len(patch) > max_chars:
            patch = patch[: max(0, max_chars - used)] + "\n… (обрезано)"
        used += len(patch)
        out.append({"file": f["filename"], "status": f["status"], "additions": f["additions"],
                    "deletions": f["deletions"], "patch": patch})
    p = pr.json()
    return {"number": number, "title": p["title"], "body": p.get("body") or "", "head": p["head"]["ref"],
            "url": p["html_url"], "state": "merged" if p.get("merged") else p["state"], "files": out}


async def post_review(number: int, body: str) -> dict:
    """Ревью агента в PR. Всегда как комментарий (COMMENT): одобряют и вливают PR люди."""
    async with _client() as c:
        r = await c.post(f"/repos/{repo()}/pulls/{number}/reviews", json={"body": body, "event": "COMMENT"})
        if r.status_code not in (200, 201):
            raise _fail(r, f"не удалось оставить ревью в PR #{number}")
        return {"id": r.json().get("id"), "url": r.json().get("html_url")}

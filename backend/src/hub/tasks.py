"""
Задачи агентов.

Жизненный цикл:  open → assigned → in_progress → review → done
                               ↘ blocked ↗          ↘ failed / cancelled
    open         поставлена, исполнителя нет — координатор назначит по умениям и загрузке
    assigned     назначена агенту (координатором или передачей), ещё не взята
    in_progress  агент работает; аренда (lease) продлевается heartbeat, иначе координатор вернёт задачу
    review       открыт PR — задача закроется, когда PR будет влит (проверяет координатор)
    done         готово: PR влит или задача без кода завершена с результатом

Задача с веткой (код) не закрывается вручную: только через влитый PR. Каждое изменение статуса
пишется в ленту сообщений (kind=status) — видно в Dashboard и другим агентам.
"""

from __future__ import annotations

import os
from datetime import datetime, timedelta
from typing import Optional

from sqlalchemy import func, select

from ..db.engine import session
from ..db.models import HubAgent, HubTask
from . import github
from .agents import HubError, can, fits, require
from .messaging import send

STATUSES = ("open", "assigned", "in_progress", "blocked", "review", "done", "failed", "cancelled")
ACTIVE = ("assigned", "in_progress", "blocked", "review")
LEASE = timedelta(minutes=30)
VERDICTS = {"approve": "✅ одобрено, ждёт человека", "changes": "✋ нужны правки"}
SYSTEM_AUTHORS = ("hub", "admin")  # задачи хаба и администратора не ограничиваются лимитами


def max_new_per_day() -> int:
    """Сколько задач агент может поставить за сутки (идеи улучшений не превращаются в поток)."""
    return int(os.environ.get("HUB_MAX_NEW_TASKS_PER_DAY", "8"))


def max_open() -> int:
    """Потолок очереди: открытых и назначенных задач (без ревью). Выше — новые задачи не принимаются."""
    return int(os.environ.get("HUB_MAX_OPEN_TASKS", "15"))
# переходы, которые исполнитель делает сам через update_status (остальные — отдельными действиями)
MANUAL = {"in_progress": {"blocked", "failed"}, "blocked": {"in_progress", "failed"}, "review": {"in_progress"}}


def _now() -> datetime:
    return datetime.now().replace(microsecond=0)


def view(t: HubTask) -> dict:
    iso = lambda d: d.isoformat(timespec="seconds") if d else None  # noqa: E731
    return {"id": t.id, "title": t.title, "description": t.description, "status": t.status, "priority": t.priority,
            "capabilities": t.capabilities or [], "created_by": t.created_by, "assignee": t.assignee,
            "parent_id": t.parent_id, "kind": t.kind or "task", "review_of": t.review_of, "verdict": t.verdict,
            "branch": t.branch, "pr_number": t.pr_number, "pr_url": t.pr_url,
            "result": t.result, "lease_until": iso(t.lease_until), "created_at": iso(t.created_at),
            "updated_at": iso(t.updated_at)}


async def _load(s, task_id: int) -> HubTask:
    t = await s.get(HubTask, task_id)
    if not t:
        raise HubError(f"Задача #{task_id} не найдена", 404)
    return t


async def _author(s, review: HubTask) -> Optional[str]:
    """Автор проверяемой работы — исполнитель задачи, PR которой ревьюят."""
    src = await s.get(HubTask, review.review_of) if review.review_of else None
    return src.assignee if src else None


def _owner_or_coordinator(agent: dict, t: HubTask) -> None:
    if t.assignee != agent["id"] and agent["role"] != "coordinator":
        raise HubError(f"Задача #{t.id} у {t.assignee or 'никого'}; менять её может исполнитель или координатор", 403)


async def _log(s, agent_id: str, t: HubTask, text: str, recipient: Optional[str] = None, kind: str = "status") -> None:
    await send(agent_id, f"#{t.id} «{t.title}»: {text}", recipient=recipient, task_id=t.id, kind=kind, s=s)


async def create(agent: dict, title: str, description: str = "", priority: int = 2, capabilities: Optional[list] = None,
                 assignee: Optional[str] = None, parent_id: Optional[int] = None) -> dict:
    require(agent, "create_task")
    title = (title or "").strip()[:200]
    if not title:
        raise HubError("Нужно название задачи")
    if assignee and assignee != agent["id"]:
        require(agent, "assign")
    async with session() as s:
        if agent["id"] not in SYSTEM_AUTHORS:
            await _check_limits(s, agent["id"])
        if assignee:
            target = await s.get(HubAgent, assignee)
            if not target or not can({"role": target.role}, "take_task"):
                raise HubError(f"Агент {assignee} не найден или не может брать задачи", 404)
        if parent_id:
            await _load(s, parent_id)
        t = HubTask(title=title, description=description or "", priority=min(max(int(priority), 1), 3),
                    capabilities=sorted({c.strip().lower() for c in capabilities or [] if c.strip()}),
                    created_by=agent["id"], assignee=assignee, parent_id=parent_id,
                    status="assigned" if assignee else "open", created_at=_now(), updated_at=_now())
        s.add(t)
        await s.flush()
        await _log(s, agent["id"], t, "поставлена" + (f", исполнитель {assignee}" if assignee else ""))
        if assignee and assignee != agent["id"]:
            await _log(s, agent["id"], t, "назначена вам", recipient=assignee, kind="handoff")
        return view(t)


async def _check_limits(s, agent_id: str) -> None:
    since = _now() - timedelta(days=1)
    mine = await s.scalar(select(func.count()).select_from(HubTask).where(
        HubTask.created_by == agent_id, HubTask.created_at >= since, HubTask.kind == "task"))
    if mine >= max_new_per_day():
        raise HubError(f"Лимит: не больше {max_new_per_day()} новых задач в сутки на агента. Доделайте и проверьте текущие", 429)
    queue = await s.scalar(select(func.count()).select_from(HubTask).where(
        HubTask.status.in_(("open", "assigned")), HubTask.kind == "task"))
    if queue >= max_open():
        raise HubError(f"Очередь полна ({queue} задач): сначала возьмите или проверьте существующие", 429)


async def list_tasks(status: Optional[str] = None, assignee: Optional[str] = None, limit: int = 200) -> list[dict]:
    async with session() as s:
        q = select(HubTask)
        if status:
            q = q.where(HubTask.status.in_(status.split(",")))
        if assignee:
            q = q.where(HubTask.assignee == assignee)
        rows = (await s.scalars(q.order_by(HubTask.priority, HubTask.id.desc()).limit(limit))).all()
        return [view(t) for t in rows]


async def get(task_id: int) -> dict:
    async with session() as s:
        return view(await _load(s, task_id))


async def take(agent: dict, task_id: int) -> dict:
    """Взять задачу в работу: свободную или назначенную себе."""
    require(agent, "take_task")
    async with session() as s:
        t = await _load(s, task_id)
        if t.status == "in_progress" and t.assignee == agent["id"]:
            t.lease_until = _now() + LEASE
            return view(t)
        if t.status not in ("open", "assigned") or (t.assignee and t.assignee != agent["id"]):
            raise HubError(f"Задача #{t.id} уже {t.status} у {t.assignee}", 409)
        if t.kind == "review" and await _author(s, t) == agent["id"]:
            raise HubError("Свой PR проверяет другой агент", 409)
        if not fits(agent["capabilities"], t.capabilities):
            missing = set(t.capabilities or []) - set(agent["capabilities"])
            raise HubError(f"Для задачи нужны умения: {', '.join(sorted(missing))}", 409)
        t.assignee, t.status, t.lease_until, t.updated_at = agent["id"], "in_progress", _now() + LEASE, _now()
        await _log(s, agent["id"], t, "взята в работу")
        return view(t)


async def heartbeat(agent: dict, task_id: int, note: str = "") -> dict:
    """Агент ещё работает: продлить аренду; заметка о прогрессе попадает в ленту."""
    async with session() as s:
        t = await _load(s, task_id)
        if t.assignee != agent["id"] or t.status not in ("in_progress", "blocked", "review"):
            raise HubError(f"Задача #{t.id} не в работе у {agent['id']}", 409)
        t.lease_until, t.updated_at = _now() + LEASE, _now()
        if note.strip():
            await _log(s, agent["id"], t, note.strip()[:1000])
        return view(t)


async def update_status(agent: dict, task_id: int, status: str, note: str = "") -> dict:
    async with session() as s:
        t = await _load(s, task_id)
        _owner_or_coordinator(agent, t)
        if status not in MANUAL.get(t.status, set()):
            raise HubError(f"Из «{t.status}» в «{status}» вручную нельзя", 409)
        t.status, t.updated_at = status, _now()
        if status == "failed":
            t.result = note
        await _log(s, agent["id"], t, f"статус {status}" + (f": {note}" if note else ""))
        return view(t)


async def handoff(agent: dict, task_id: int, to: str, note: str) -> dict:
    """Передать задачу другому агенту с пояснением: что сделано, что осталось, где ветка."""
    async with session() as s:
        t = await _load(s, task_id)
        if t.status in ("done", "failed", "cancelled"):
            raise HubError(f"Задача #{t.id} уже закрыта", 409)
        if t.assignee and t.assignee != agent["id"]:
            require(agent, "assign")
        elif not t.assignee:
            require(agent, "assign")
        target = await s.get(HubAgent, to)
        if not target or not can({"role": target.role}, "take_task"):
            raise HubError(f"Агент {to} не найден или не может брать задачи", 404)
        if not (note or "").strip():
            raise HubError("При передаче нужна заметка: что сделано и что осталось")
        prev = t.assignee
        t.assignee, t.status, t.lease_until, t.updated_at = to, "assigned", None, _now()
        await _log(s, agent["id"], t, f"передана {prev or '—'} → {to}")
        await _log(s, agent["id"], t, f"передана вам. {note.strip()}" + (f" Ветка: {t.branch}" if t.branch else ""),
                   recipient=to, kind="handoff")
        return view(t)


async def start_branch(agent: dict, task_id: int) -> dict:
    """Ветка задачи в GitHub (agent/<агент>/<id>-<название>); агент пушит в неё из своего клона."""
    require(agent, "pr")
    async with session() as s:
        t = await _load(s, task_id)
        if t.assignee != agent["id"] or t.status != "in_progress":
            raise HubError("Ветку открывает исполнитель задачи в работе", 409)
        name = t.branch or github.branch_name(agent["id"], t.id, t.title)
    res = await github.ensure_branch(name)  # сеть — вне транзакции
    async with session() as s:
        t = await _load(s, task_id)
        if not t.branch:
            t.branch, t.updated_at = name, _now()
            await _log(s, agent["id"], t, f"ветка {name}")
        return {**view(t), "git": {**res, "base": github.base_branch(), "repo": github.repo(),
                                   "push": f"git fetch origin && git switch {name} && … && git push origin {name}"}}


async def submit_pr(agent: dict, task_id: int, summary: str, draft: bool = False) -> dict:
    """Открыть PR из ветки задачи; задача уходит на ревью и закроется, когда PR будет влит."""
    require(agent, "pr")
    async with session() as s:
        t = await _load(s, task_id)
        _owner_or_coordinator(agent, t)
        if not t.branch:
            raise HubError("У задачи нет ветки: сначала start_branch и push коммитов", 409)
        branch, title = t.branch, t.title
    body = f"{(summary or '').strip()}\n\nЗадача хаба агентов #{task_id}, исполнитель {agent['id']}."
    pr = await github.open_pr(branch, f"[#{task_id}] {title}", body, draft=draft)
    async with session() as s:
        t = await _load(s, task_id)
        t.pr_number, t.pr_url, t.status, t.result, t.updated_at = pr["number"], pr["url"], "review", summary or t.result, _now()
        t.lease_until = _now() + LEASE
        await _log(s, agent["id"], t, f"PR #{pr['number']} на ревью: {pr['url']}")
        await _open_review(s, t)
        return {**view(t), "pr": pr}


async def _open_review(s, t: HubTask) -> None:
    """Задача-ревью для другого агента; повторно — после исправлений по замечаниям."""
    busy = await s.scalar(select(func.count()).select_from(HubTask).where(
        HubTask.review_of == t.id, HubTask.status.in_(("open", "assigned", "in_progress"))))
    if busy:
        return
    r = HubTask(title=f"Ревью PR #{t.pr_number}: {t.title}"[:200], kind="review", review_of=t.id, created_by="hub",
                description=(f"Проверь PR {t.pr_url} (задача #{t.id}, автор {t.assignee}). Получи изменения: hub_pr_diff, "
                             "проверь корректность, тесты и соответствие задаче; вердикт — hub_submit_review "
                             "(approve или changes с конкретными замечаниями)."),
                priority=t.priority, capabilities=[], status="open", created_at=_now(), updated_at=_now())
    s.add(r)
    await s.flush()
    await _log(s, "hub", r, f"нужно ревью PR #{t.pr_number} от агента, кроме {t.assignee}")


async def complete(agent: dict, task_id: int, result: str) -> dict:
    """Завершить задачу без кода (анализ, ревью, ответ). Задачи с веткой закрываются только влитым PR."""
    async with session() as s:
        t = await _load(s, task_id)
        _owner_or_coordinator(agent, t)
        if t.branch:
            raise HubError("У задачи есть ветка: откройте PR (submit_pr) — задача закроется, когда его вольют", 409)
        if t.kind == "review":
            raise HubError("Ревью завершается вердиктом: submit_review (approve или changes)", 409)
        if t.status not in ("in_progress", "blocked"):
            raise HubError(f"Задача #{t.id} в статусе {t.status}", 409)
        if not (result or "").strip():
            raise HubError("Нужен результат")
        t.status, t.result, t.lease_until, t.updated_at = "done", result.strip(), None, _now()
        await _log(s, agent["id"], t, "готово")
        return view(t)


async def cancel(agent: dict, task_id: int, reason: str) -> dict:
    async with session() as s:
        t = await _load(s, task_id)
        if agent["role"] != "coordinator" and t.created_by != agent["id"]:
            raise HubError("Отменить может автор задачи или координатор", 403)
        t.status, t.result, t.lease_until, t.updated_at = "cancelled", reason, None, _now()
        await _log(s, agent["id"], t, f"отменена: {reason}")
        return view(t)


async def counts() -> dict:
    async with session() as s:
        rows = (await s.execute(select(HubTask.status, func.count()).group_by(HubTask.status))).all()
        return {st: n for st, n in rows}


async def pr_diff(agent: dict, task_id: int) -> dict:
    """Изменения PR: для задачи-ревью — проверяемого PR, для обычной задачи — её собственного."""
    async with session() as s:
        t = await _load(s, task_id)
        src = await s.get(HubTask, t.review_of) if t.kind == "review" else t
        if not src or not src.pr_number:
            raise HubError(f"У задачи #{task_id} нет PR", 409)
        number = src.pr_number
    return await github.pr_diff(number)


async def submit_review(agent: dict, task_id: int, verdict: str, comments: str) -> dict:
    """Вердикт ревьюера: публикуется в PR комментарием; «changes» возвращает задачу автору с замечаниями."""
    if verdict not in VERDICTS:
        raise HubError("verdict: approve или changes")
    comments = (comments or "").strip()
    if verdict == "changes" and len(comments) < 10:
        raise HubError("Для «changes» нужны конкретные замечания")
    async with session() as s:
        r = await _load(s, task_id)
        if r.kind != "review" or r.assignee != agent["id"] or r.status != "in_progress":
            raise HubError("Вердикт выносит ревьюер, взявший задачу-ревью в работу", 409)
        src = await _load(s, r.review_of)
        number = src.pr_number
    posted = None
    if number and github.enabled():
        body = f"**Ревью агента {agent['id']}: {VERDICTS[verdict]}**\n\n{comments or 'Замечаний нет.'}"
        posted = await github.post_review(number, body)
    async with session() as s:
        r = await _load(s, task_id)
        src = await _load(s, r.review_of)
        r.status, r.verdict, r.result, r.lease_until, r.updated_at = "done", verdict, comments, None, _now()
        await _log(s, agent["id"], r, f"вердикт: {VERDICTS[verdict]}")
        if verdict == "changes" and src.status == "review":
            src.status, src.lease_until, src.updated_at = "in_progress", _now() + LEASE, _now()
            await _log(s, agent["id"], src, f"нужны правки по ревью {agent['id']}: {comments}", recipient=src.assignee,
                       kind="handoff")
        elif verdict == "approve":
            await _log(s, agent["id"], src, f"PR #{src.pr_number} одобрен {agent['id']} — ждёт решения человека",
                       recipient=src.assignee)
        return {**view(r), "github_review": posted}

"""
Координатор хаба: распределяет задачи и следит за выполнением. Работает в фоне каждые
HUB_COORDINATOR_SEC секунд (по умолчанию 30, 0 — выключен); один проход — run_once().

За проход:
  1. Брошенные задачи: аренда истекла (агент не отвечает) — задача снова open, исполнителю и всем сообщение.
  2. Распределение open-задач (ревью — первыми): роль позволяет брать задачи, агент подходит по умениям (агент
     без меток подходит к любой задаче), сначала агенты на связи, если таких нет — остальные (агенты работают
     проходами и увидят задачу во входящих при следующем),
     активных задач меньше MAX_ACTIVE; из подходящих — наименее загруженный. Агенту — сообщение handoff.
     Задачу-ревью PR никогда не получает автор этого PR — агенты проверяют друг друга.
  3. Сверка с GitHub задач на ревью: PR влит — done; закрыт без слияния — обратно в работу исполнителю.

Агент-координатор (роль coordinator) работает поверх этого: ставит и назначает задачи, передаёт их,
пишет решения в память decisions. Автоматика не заменяет его, а не даёт задачам потеряться.
"""

from __future__ import annotations

import asyncio
import os
from datetime import datetime

from sqlalchemy import select

from ..db.engine import session
from ..db.models import HubAgent, HubTask
from . import github
from .agents import ONLINE_WINDOW, can, fits
from .tasks import ACTIVE, LEASE, _log, _now

SENDER = "hub"
MAX_ACTIVE = 2


async def _expire(s, now: datetime) -> int:
    rows = (await s.scalars(select(HubTask).where(HubTask.status.in_(("in_progress", "blocked")),
                                                  HubTask.lease_until < now))).all()
    for t in rows:
        prev = t.assignee
        t.status, t.assignee, t.lease_until, t.updated_at = "open", None, None, now
        await _log(s, SENDER, t, f"возвращена в очередь: {prev} не отвечал дольше {int(LEASE.total_seconds() // 60)} мин")
        await _log(s, SENDER, t, "задача снята с вас по таймауту; продолжить — взять снова", recipient=prev, kind="system")
    return len(rows)


async def _assign(s, now: datetime) -> list[tuple[int, str]]:
    agents = [a for a in (await s.scalars(select(HubAgent))).all() if can({"role": a.role}, "take_task")]
    if not agents:
        return []
    online = {a.id for a in agents if a.last_seen and now - a.last_seen < ONLINE_WINDOW}
    load = {a.id: 0 for a in agents}
    for t in (await s.scalars(select(HubTask).where(HubTask.status.in_(ACTIVE)))).all():
        if t.assignee in load:
            load[t.assignee] += 1
    done = []
    queue = (await s.scalars(select(HubTask).where(HubTask.status == "open").order_by(HubTask.priority, HubTask.id))).all()
    for t in sorted(queue, key=lambda t: t.kind != "review"):  # ревью — раньше новой работы
        author = (await s.get(HubTask, t.review_of)).assignee if t.kind == "review" and t.review_of else None
        fit = [a for a in agents if fits(a.capabilities, t.capabilities) and load[a.id] < MAX_ACTIVE and a.id != author]
        if not fit:
            continue
        # сначала агенты на связи; если таких нет — наименее загруженный из остальных (увидит задачу при следующем проходе)
        a = min(fit, key=lambda a: (a.id not in online, load[a.id], a.role != "developer", a.id))
        t.assignee, t.status, t.updated_at = a.id, "assigned", now
        load[a.id] += 1
        await _log(s, SENDER, t, f"назначена {a.id} (активных задач: {load[a.id]})")
        await _log(s, SENDER, t, "назначена вам координатором: возьмите (take_task) или передайте", recipient=a.id,
                   kind="handoff")
        done.append((t.id, a.id))
    return done


async def _sync_prs() -> dict:
    if not github.enabled():
        return {}
    async with session() as s:
        review = [(t.id, t.pr_number) for t in (await s.scalars(
            select(HubTask).where(HubTask.status == "review", HubTask.pr_number.is_not(None)))).all()]
    states = {}
    for tid, num in review:
        try:
            states[tid] = await github.pr_state(num)
        except Exception as exc:  # сеть или права — следующий проход повторит
            print(f"[hub] PR #{num}: {exc}")
    changed = {}
    async with session() as s:
        for tid, st in states.items():
            t = await s.get(HubTask, tid)
            if st == "merged":
                t.status, t.lease_until, t.updated_at = "done", None, _now()
                await _log(s, SENDER, t, f"PR #{t.pr_number} влит — задача выполнена")
            elif st == "closed":
                t.status, t.lease_until, t.updated_at = "in_progress", _now() + LEASE, _now()
                await _log(s, SENDER, t, f"PR #{t.pr_number} закрыт без слияния — задача снова в работе", recipient=t.assignee,
                           kind="system")
            else:
                continue
            changed[tid] = st
    return changed


async def run_once() -> dict:
    now = _now()
    async with session() as s:
        expired = await _expire(s, now)
        assigned = await _assign(s, now)
    prs = await _sync_prs()
    return {"expired": expired, "assigned": assigned, "prs": prs, "at": now.isoformat(timespec="seconds")}


async def loop() -> None:
    interval = float(os.environ.get("HUB_COORDINATOR_SEC", "30"))
    if interval <= 0:
        return
    while True:
        try:
            await run_once()
        except Exception as exc:
            print(f"[hub] координатор: {exc}")
        await asyncio.sleep(interval)

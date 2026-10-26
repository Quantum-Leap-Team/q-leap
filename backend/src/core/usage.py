"""
Журнал использования интерфейса и обратная связь — источник продуктовых метрик (docs/METRICS.md).

В журнал пишется только тип события, страница, компания, id события и позиция в ленте — без текста
новостей и вопросов; пользователь — логин демо-учётки (в банке — псевдоним клиента).
Хранение — таблицы usage_events и feedback.
"""

from __future__ import annotations

from datetime import datetime, timedelta

from sqlalchemy import select

from ..db.engine import session
from ..db.models import Feedback, UsageEvent
from . import actions as acts

USAGE_KINDS = {"page", "insight_open", "brief_open", "hide", "pdf", "ask", "notify_on"}


def _ts(r) -> str:
    return r.ts.isoformat(timespec="seconds")


async def record_usage(user: str, event: dict) -> None:
    if event.get("kind") not in USAGE_KINDS:
        raise ValueError("Неизвестный тип события")
    async with session() as s:
        s.add(UsageEvent(ts=datetime.now().replace(microsecond=0), user=user, **event))


async def record_feedback(feedback: dict) -> None:
    async with session() as s:
        s.add(Feedback(ts=datetime.now().replace(microsecond=0), **feedback))


async def load_feedback(since: datetime = datetime.min) -> list[dict]:
    async with session() as s:
        rows = (await s.scalars(select(Feedback).where(Feedback.ts >= since))).all()
    return [{"ts": _ts(r), "rating": r.rating, "section": r.section, "insight_id": r.insight_id} for r in rows]


async def product_metrics(days: int = 7) -> dict:
    """Продуктовые метрики за последние `days` дней. Визит — пара «пользователь × день»."""
    since_dt = datetime.now() - timedelta(days=days)
    since = since_dt.isoformat()
    async with session() as s:
        rows = [{"ts": _ts(r), "user": r.user, "kind": r.kind, "page": r.page, "event_id": r.event_id, "rank": r.rank}
                for r in (await s.scalars(select(UsageEvent).where(UsageEvent.ts >= since_dt))).all()]
    visits = {(r["user"], r["ts"][:10]) for r in rows}
    feed_visits = {(r["user"], r["ts"][:10]) for r in rows if r["kind"] == "page" and r.get("page") == "radar"}
    open_visits = {(r["user"], r["ts"][:10]) for r in rows if r["kind"] == "insight_open"}
    opens = [r for r in rows if r["kind"] == "insight_open"]
    hides = sum(r["kind"] == "hide" for r in rows)
    ranks = sorted(r["rank"] for r in opens if r.get("rank"))
    users = {r["user"] for r in rows}
    first_day = {}
    for r in sorted(rows, key=lambda r: r["ts"]):
        first_day.setdefault(r["user"], r["ts"][:10])
    returned = {u for u, d in visits if d > first_day[u]}
    tasks = [t for t in await acts.list_tasks() if t["created_at"] >= since]
    reqs = [x for x in await acts.list_requests() if x["created_at"] >= since]
    opened_events = {r.get("event_id") for r in opens if r.get("event_id")}
    acted_events = {t["event_id"] for t in tasks if t.get("event_id")} | {x["event_id"] for x in reqs if x.get("event_id")}
    fb = await load_feedback(since_dt)
    share = lambda a, b: round(a / b, 3) if b else None  # noqa: E731
    return {
        "days": days, "events": len(rows),
        "active_users": len(users),
        "returning_share": share(len(returned), len(users)),
        "feed_to_insight": share(len(feed_visits & open_visits), len(feed_visits)),
        "median_open_rank": ranks[len(ranks) // 2] if ranks else None,
        "insights_opened": len(opens),
        "action_rate": share(len(opened_events & acted_events), len(opened_events)),
        "tasks_created": len(tasks), "tasks_done_share": share(sum(t["status"] == "done" for t in tasks), len(tasks)),
        "bank_requests": len(reqs),
        "hide_rate": share(hides, len(opens) + hides),
        "useful_share": share(sum(f["rating"] > 0 for f in fb), len(fb)),
        "pdf_exports": sum(r["kind"] == "pdf" for r in rows),
    }

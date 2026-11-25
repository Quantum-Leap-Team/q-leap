"""
Журнал использования интерфейса и обратная связь — источник продуктовых метрик (docs/METRICS.md).

В журнал пишется только тип события, страница, компания, id события и позиция в ленте — без текста
новостей и вопросов; пользователь — логин демо-учётки (в банке — псевдоним клиента).
Хранение — таблицы usage_events и feedback.
"""

from __future__ import annotations

import logging
import threading
import time
from collections import OrderedDict, defaultdict
from datetime import datetime, timedelta
from typing import Optional

from sqlalchemy import select

from ..db.engine import session
from ..db.models import Feedback, UsageEvent
from . import actions as acts

logger = logging.getLogger("qleap.core.usage")

USAGE_KINDS = {"page", "insight_open", "brief_open", "hide", "pdf", "ask", "notify_on"}

# Ограниченный потокобезопасный LRU-кеш предпочтений компании по обратной связи (max 512 компаний, TTL 60 с).
_FB_CACHE_MAX = 512
_FB_CACHE_TTL_SEC = 60.0
_FB_CACHE: OrderedDict[str, tuple[float, dict]] = OrderedDict()
_FB_LOCK = threading.Lock()


def invalidate_feedback_cache(company_id: Optional[str] = None) -> None:
    with _FB_LOCK:
        if company_id is None:
            _FB_CACHE.clear()
        else:
            _FB_CACHE.pop(company_id, None)


def _ts(r) -> str:
    return r.ts.isoformat(timespec="seconds")


async def record_usage(user: str, event: dict) -> None:
    if event.get("kind") not in USAGE_KINDS:
        raise ValueError("Неизвестный тип события")
    async with session() as s:
        s.add(UsageEvent(ts=datetime.now().replace(microsecond=0), user=user, **event))
    if event.get("kind") == "hide":
        invalidate_feedback_cache(event.get("company_id"))


async def record_feedback(feedback: dict) -> None:
    async with session() as s:
        s.add(Feedback(ts=datetime.now().replace(microsecond=0), **feedback))
    invalidate_feedback_cache(feedback.get("company_id"))


async def load_feedback_adjustments(company_id: str, days: int = 90) -> dict:
    """Агрегирует обратную связь и скрытия компании для учёта в серверном скоринге ленты.

    Возвращает:
      * `hidden_events`: set[str] — события, помеченные «Не про мой бизнес» (отсекаются на бэкенде);
      * `event_multipliers`: dict[str, float] — корректировка веса конкретного события (rating +1 / -1);
      * `factor_multipliers`: dict[str, float] — мягкий сдвиг [0.75..1.15] по факторам из истории оценок;
      * `samples`: int — сколько сигналов обратной связи учтено.
    """
    now_ts = time.time()
    with _FB_LOCK:
        hit = _FB_CACHE.get(company_id)
        if hit and now_ts - hit[0] < _FB_CACHE_TTL_SEC:
            _FB_CACHE.move_to_end(company_id)
            return hit[1]

    since_dt = datetime.now() - timedelta(days=days)
    fb_rows: list[Feedback] = []
    hide_rows: list[UsageEvent] = []
    try:
        async with session() as s:
            fb_rows = list(
                (
                    await s.scalars(
                        select(Feedback).where(Feedback.company_id == company_id, Feedback.ts >= since_dt)
                    )
                ).all()
            )
            hide_rows = list(
                (
                    await s.scalars(
                        select(UsageEvent).where(
                            UsageEvent.company_id == company_id,
                            UsageEvent.kind == "hide",
                            UsageEvent.ts >= since_dt,
                        )
                    )
                ).all()
            )
    except Exception as exc:
        logger.warning("Не удалось загрузить обратную связь для скоринга %s: %s", company_id, exc)
        return {"hidden_events": set(), "event_multipliers": {}, "factor_multipliers": {}, "samples": 0}

    hidden_events = {r.event_id for r in hide_rows if r.event_id}
    event_scores: dict[str, int] = defaultdict(int)
    for r in fb_rows:
        if r.event_id and r.rating:
            event_scores[r.event_id] += int(r.rating)

    event_multipliers: dict[str, float] = {}
    for eid, net in event_scores.items():
        if net > 0:
            event_multipliers[eid] = 1.12
        elif net < 0:
            event_multipliers[eid] = 0.65

    # Проецируем оценки и скрытия на факторы событий, чтобы улучшать ранжирование похожих новостей.
    factor_signals: dict[str, list[float]] = defaultdict(list)
    if hidden_events or event_scores:
        from .news_service import get_event

        for eid in hidden_events:
            ev = get_event(eid)
            for f in (ev or {}).get("factors", [])[:2]:
                factor_signals[f["factor"]].append(-1.0)
        for eid, net in event_scores.items():
            ev = get_event(eid)
            sig = 1.0 if net > 0 else -1.0 if net < 0 else 0.0
            if sig:
                for f in (ev or {}).get("factors", [])[:2]:
                    factor_signals[f["factor"]].append(sig)

    factor_multipliers: dict[str, float] = {}
    for fcode, sigs in factor_signals.items():
        # Плавная корректировка: 1 сигнал сдвигает вес умеренно (~8–10%), максимум [-25%, +15%].
        net = sum(sigs)
        delta = max(-0.25, min(0.15, net * 0.08))
        if abs(delta) >= 0.01:
            factor_multipliers[fcode] = round(1.0 + delta, 3)

    prefs = {
        "hidden_events": hidden_events,
        "event_multipliers": event_multipliers,
        "factor_multipliers": factor_multipliers,
        "samples": len(fb_rows) + len(hide_rows),
    }
    with _FB_LOCK:
        _FB_CACHE[company_id] = (now_ts, prefs)
        _FB_CACHE.move_to_end(company_id)
        while len(_FB_CACHE) > _FB_CACHE_MAX:
            _FB_CACHE.popitem(last=False)
    return prefs


async def load_feedback(since: datetime = datetime.min) -> list[dict]:
    async with session() as s:
        rows = (await s.scalars(select(Feedback).where(Feedback.ts >= since))).all()
    return [{"ts": _ts(r), "rating": r.rating, "section": r.section, "insight_id": r.insight_id} for r in rows]


def _action_conversion(opens: list[dict], actions: list[dict]) -> dict:
    """Считаем пары пользователь–компания–событие после первого открытия, с разбивкой по роли."""
    first_open: dict[tuple, dict] = {}
    for row in sorted(opens, key=lambda item: item["ts"]):
        if row.get("company_id") and row.get("event_id"):
            key = (row["user"], row["company_id"], row["event_id"])
            first_open.setdefault(key, row)
    confirmed = {
        key for action in actions
        if (key := (action.get("created_by"), action.get("company_id"), action.get("event_id"))) in first_open
        and action["created_at"] >= first_open[key]["ts"]
    }

    def counts(keys: list[tuple]) -> dict:
        total = len(keys)
        acted = sum(key in confirmed for key in keys)
        return {"opened": total, "acted": acted, "rate": round(acted / total, 3) if total else None}

    by_role: dict[str, list[tuple]] = defaultdict(list)
    for key, row in first_open.items():
        by_role[row.get("role") or "unknown"].append(key)
    return {**counts(list(first_open)), "by_role": {role: counts(keys) for role, keys in by_role.items()}}


async def product_metrics(days: int = 7) -> dict:
    """Продуктовые метрики за последние `days` дней. Визит — пара «пользователь × день»."""
    since_dt = datetime.now() - timedelta(days=days)
    since = since_dt.isoformat()
    async with session() as s:
        rows = [{"ts": _ts(r), "user": r.user, "kind": r.kind, "page": r.page, "event_id": r.event_id,
                 "rank": r.rank, "company_id": r.company_id, "role": r.role, "is_demo": r.is_demo}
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
    conversion = _action_conversion(opens, tasks)
    pilot_conversion = _action_conversion([row for row in opens if not row["is_demo"]], tasks)
    fb = await load_feedback(since_dt)
    share = lambda a, b: round(a / b, 3) if b else None  # noqa: E731
    return {
        "days": days, "events": len(rows),
        "active_users": len(users),
        "returning_share": share(len(returned), len(users)),
        "feed_to_insight": share(len(feed_visits & open_visits), len(feed_visits)),
        "median_open_rank": ranks[len(ranks) // 2] if ranks else None,
        "insights_opened": len(opens),
        "action_rate": conversion["rate"],
        "action_conversion": conversion,
        "pilot_action_conversion": pilot_conversion,
        "tasks_created": len(tasks), "tasks_done_share": share(sum(t["status"] == "done" for t in tasks), len(tasks)),
        "bank_requests": len(reqs),
        "hide_rate": share(hides, len(opens) + hides),
        "useful_share": share(sum(f["rating"] > 0 for f in fb), len(fb)),
        "pdf_exports": sum(r["kind"] == "pdf" for r in rows),
    }

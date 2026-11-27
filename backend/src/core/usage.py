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
from sqlalchemy.dialects.postgresql import insert as insert_postgresql
from sqlalchemy.dialects.sqlite import insert as insert_sqlite

from ..db.engine import session
from ..db.models import Feedback, UsageEvent
from .periods import utc_now
from . import actions as acts

logger = logging.getLogger("qleap.core.usage")

USAGE_KINDS = {"page", "insight_open", "brief_open", "hide", "pdf", "ask", "notify_on"}

# Ограниченный потокобезопасный LRU-кеш предпочтений компании по обратной связи (max 512 компаний, TTL 60 с).
_FB_CACHE_MAX = 512
_FB_CACHE_TTL_SEC = 60.0
_FB_CACHE: OrderedDict[tuple[str, int, bool], tuple[float, dict]] = OrderedDict()
_FB_LOCK = threading.Lock()
_FB_GENERATION = 0


def invalidate_feedback_cache(company_id: Optional[str] = None) -> None:
    global _FB_GENERATION
    with _FB_LOCK:
        _FB_GENERATION += 1
        if company_id is None:
            _FB_CACHE.clear()
        else:
            for key in list(_FB_CACHE):
                if key[0] == company_id:
                    _FB_CACHE.pop(key)


def _ts(r) -> str:
    return r.ts.isoformat(timespec="seconds")


async def record_usage(user: str, event: dict) -> None:
    if event.get("kind") not in USAGE_KINDS:
        raise ValueError("Неизвестный тип события")
    async with session() as s:
        s.add(UsageEvent(ts=utc_now().replace(microsecond=0), user=user, **event))
    if event.get("kind") == "hide":
        invalidate_feedback_cache(event.get("company_id"))


async def feedback_rating(login: str, insight_id: str) -> int | None:
    async with session() as s:
        return await s.scalar(select(Feedback.rating).where(
            Feedback.voter_login == login, Feedback.insight_id == insight_id
        ))


async def record_feedback(login: str, feedback: dict) -> None:
    async with session() as s:
        insert = insert_sqlite if s.get_bind().dialect.name == "sqlite" else insert_postgresql
        vote = insert(Feedback).values(voter_login=login, ts=utc_now(), **feedback)
        await s.execute(vote.on_conflict_do_update(
            index_elements=[Feedback.voter_login, Feedback.insight_id],
            set_={key: getattr(vote.excluded, key) for key in ("rating", "ts", "section", "comment")},
            where=Feedback.rating != vote.excluded.rating,
        ))
    invalidate_feedback_cache(feedback.get("company_id"))


async def load_feedback_adjustments(company_id: str, days: int = 90, *, include_hides: bool = True) -> dict:
    """Агрегирует обратную связь и скрытия компании для учёта в серверном скоринге ленты.

    Возвращает:
      * `hidden_events`: set[str] — события, помеченные «Не про мой бизнес» (отсекаются на бэкенде);
      * `event_multipliers`: dict[str, float] — корректировка веса конкретного события (rating +1 / -1);
      * `factor_multipliers`: dict[str, float] — мягкий сдвиг [0.75..1.15] по факторам из истории оценок;
      * `samples`: int — сколько сигналов обратной связи учтено.
    """
    now_ts = time.monotonic()
    cache_key = (company_id, days, include_hides)
    with _FB_LOCK:
        generation = _FB_GENERATION
        hit = _FB_CACHE.get(cache_key)
        if hit and now_ts - hit[0] < _FB_CACHE_TTL_SEC:
            _FB_CACHE.move_to_end(cache_key)
            return hit[1]

    since_dt = utc_now() - timedelta(days=days)
    fb_rows: list[Feedback] = []
    hide_rows: list[UsageEvent] = []
    try:
        async with session() as s:
            fb_rows = list(
                (
                    await s.scalars(
                        select(Feedback).where(
                            Feedback.company_id == company_id,
                            Feedback.ts >= since_dt,
                            Feedback.voter_login.is_not(None),
                        ).order_by(Feedback.ts, Feedback.id)
                    )
                ).all()
            )
            if include_hides:
                hide_rows = list((await s.scalars(select(UsageEvent).where(
                    UsageEvent.company_id == company_id,
                    UsageEvent.kind == "hide",
                    UsageEvent.ts >= since_dt,
                ))).all())
    except Exception as exc:
        logger.warning("Не удалось загрузить обратную связь для скоринга %s: %s", company_id, exc)
        return {"hidden_events": set(), "event_multipliers": {}, "factor_multipliers": {}, "samples": 0}

    hidden_events = {r.event_id for r in hide_rows if r.event_id}
    event_scores: dict[str, int] = defaultdict(int)
    # Один пользователь может открыть разные версии разбора одного события.
    # В ленту от него поступает последний подтверждённый сигнал по событию.
    latest = {(r.voter_login, r.event_id): r.rating for r in fb_rows if r.event_id}
    for (_, event_id), rating in latest.items():
        event_scores[event_id] += rating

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
        "samples": len(latest) + len(hide_rows),
    }
    with _FB_LOCK:
        if generation == _FB_GENERATION:
            _FB_CACHE[cache_key] = (now_ts, prefs)
            _FB_CACHE.move_to_end(cache_key)
            while len(_FB_CACHE) > _FB_CACHE_MAX:
                _FB_CACHE.popitem(last=False)
    return prefs


async def load_feedback(since: datetime = datetime.min) -> list[dict]:
    async with session() as s:
        rows = (await s.scalars(select(Feedback).where(
            Feedback.ts >= since, Feedback.voter_login.is_not(None)
        ))).all()
    return [{"ts": _ts(r), "rating": r.rating, "section": r.section, "insight_id": r.insight_id} for r in rows]


async def load_ltr_feedback_pairs(days: int = 180) -> list[dict]:
    """Собирает размеченные пары (company_id, event_id, role, label) из отзывов и кликов/скрытий БД для Stage 4 LTR."""
    since_dt = utc_now() - timedelta(days=days)
    pairs: dict[tuple[str, str, str], float] = {}
    async with session() as s:
        events = (await s.scalars(select(UsageEvent).where(
            UsageEvent.ts >= since_dt,
            UsageEvent.kind.in_(("hide", "insight_open")),
            UsageEvent.company_id.is_not(None),
            UsageEvent.event_id.is_not(None),
        ))).all()
        for r in events:
            key = (str(r.company_id), str(r.event_id), "cfo")
            if r.kind == "hide":
                pairs[key] = 0.0
            elif r.kind == "insight_open" and key not in pairs:
                pairs[key] = 1.5
        fb_rows = (await s.scalars(select(Feedback).where(
            Feedback.ts >= since_dt,
            Feedback.company_id.is_not(None),
            Feedback.event_id.is_not(None),
        ))).all()
        for r in fb_rows:
            key = (str(r.company_id), str(r.event_id), str(r.role or "cfo"))
            pairs[key] = 2.0 if int(r.rating or 0) > 0 else 0.0
    return [
        {"company_id": cid, "event_id": eid, "role": role, "label": label}
        for (cid, eid, role), label in pairs.items()
    ]


async def product_metrics(days: int = 7) -> dict:
    """Продуктовые метрики за последние `days` дней. Визит — пара «пользователь × день»."""
    since_dt = utc_now() - timedelta(days=days)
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

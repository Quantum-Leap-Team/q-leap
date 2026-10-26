"""
Журнал использования интерфейса и обратная связь — источник продуктовых метрик (docs/METRICS.md).

В журнал пишется только тип события, страница, компания, id события и позиция в ленте — без текста
новостей и вопросов; пользователь — логин демо-учётки (в банке — псевдоним клиента).
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta
from pathlib import Path

from . import actions as acts
from .data import RUNTIME_DIR

USAGE_FILE = RUNTIME_DIR / "usage" / "events.jsonl"
FEEDBACK_FILE = RUNTIME_DIR / "feedback" / "feedback.jsonl"
USAGE_KINDS = {"page", "insight_open", "brief_open", "hide", "pdf", "ask", "notify_on"}


def _append(path: Path, rec: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as f:
        f.write(json.dumps({"ts": datetime.now().isoformat(timespec="seconds"), **rec}, ensure_ascii=False) + "\n")


def _read(path: Path) -> list[dict]:
    try:
        return [json.loads(x) for x in path.read_text(encoding="utf-8").splitlines() if x.strip()]
    except OSError:
        return []


def record_usage(user: str, event: dict) -> None:
    if event.get("kind") not in USAGE_KINDS:
        raise ValueError("Неизвестный тип события")
    _append(USAGE_FILE, {"user": user, **event})


def record_feedback(feedback: dict) -> None:
    _append(FEEDBACK_FILE, feedback)


def load_feedback() -> list[dict]:
    return _read(FEEDBACK_FILE)


def product_metrics(days: int = 7) -> dict:
    """Продуктовые метрики за последние `days` дней. Визит — пара «пользователь × день»."""
    since = (datetime.now() - timedelta(days=days)).isoformat()
    rows = [r for r in _read(USAGE_FILE) if r["ts"] >= since]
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
    tasks = [t for t in acts.list_tasks() if t["created_at"] >= since]
    reqs = [x for x in acts.list_requests() if x["created_at"] >= since]
    opened_events = {r.get("event_id") for r in opens if r.get("event_id")}
    acted_events = {t["event_id"] for t in tasks if t.get("event_id")} | {x["event_id"] for x in reqs if x.get("event_id")}
    fb = [f for f in load_feedback() if f["ts"] >= since]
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

"""
Выдача разборов: кеш, двухэтапный разбор и предзагрузка.

Проверенный разбор на правилах выдаётся сразу. Уточнение использует тот же снимок доказательств
и публикуется под тем же id после проверки.
"""

from __future__ import annotations

import json
import logging
import threading
import time
from concurrent.futures import Future
from copy import deepcopy

from ..core.context import build_context, get_profile_overrides
from ..core.news_service import get_event
from ..core.ranking import score_event
from .insight_agent import InsightAgent, find_insight, save_insight
from .llm import AgentLLM

logger = logging.getLogger("qleap.agent.insight_service")

INTERACTIVE_BUDGET_SEC = 9.0
_INFLIGHT: dict[tuple, Future[dict]] = {}
_INFLIGHT_LOCK = threading.Lock()
_LLM_SLOTS = threading.BoundedSemaphore(4)
_PREFETCH_SLOTS = threading.BoundedSemaphore(1)


def _finish(prepared: dict, report: dict, deadline: float, slot: threading.BoundedSemaphore, key: tuple) -> None:
    try:
        refined = None
        if time.monotonic() < deadline:
            refined = InsightAgent(llm=AgentLLM(deadline=deadline)).refine(prepared)
        if refined:
            return
        save_insight({**report, "status": "final"})
    except Exception:
        logger.exception("Уточнение разбора %s не удалось", report["id"])
        save_insight({**report, "status": "final"})
    finally:
        slot.release()
        with _INFLIGHT_LOCK:
            _INFLIGHT.pop(key, None)


def _cached(company_id: str, event_id: str, role: str, overrides: dict, *, sync: bool) -> dict | None:
    report = find_insight(company_id, event_id, role)
    if not report or "confirmed_effective_dates" not in report:
        return None
    if (sync and report.get("status") == "draft") or report["company"].get("user_overrides", {}) != overrides:
        return None
    event = get_event(event_id)
    if event and all(report["event"].get(field) == event.get(field) for field in ("effective_dates", "verified_notice")):
        return report
    return None


def get_or_create(
    company_id: str,
    event_id: str,
    role: str,
    offline: bool = False,
    refresh: bool = False,
    sync: bool = False,
    *,
    is_prefetch: bool = False,
) -> dict:
    """Share foreground preparation across clicks and the optional prefetch."""
    deadline = time.monotonic() + INTERACTIVE_BUDGET_SEC
    overrides = get_profile_overrides(company_id)
    profile = json.dumps(overrides, sort_keys=True)
    key = (company_id, event_id, role, profile, offline, sync)
    with _INFLIGHT_LOCK:
        work = _INFLIGHT.get(key)
        leader = work is None
        if work is None:
            work = _INFLIGHT[key] = Future()
    if not leader:
        return work.result()

    background = False
    try:
        result = None if (offline or refresh) else _cached(company_id, event_id, role, overrides, sync=sync)
        if result is None:
            if sync and not offline and AgentLLM().available:
                # Explicit batch callers retain the full synchronous analysis path.
                result = InsightAgent().run(company_id, event_id, role=role, status="final")
            else:
                rules = InsightAgent(llm=AgentLLM(force_offline=True))
                prepared = rules.prepare(company_id, event_id, role)
                result = rules.compose(deepcopy(prepared), status="final", persist=False)
                slot = _PREFETCH_SLOTS if is_prefetch else _LLM_SLOTS
                refine = not offline and time.monotonic() < deadline and AgentLLM().available
                if refine and slot.acquire(blocking=False):
                    result["status"] = "draft"
                    try:
                        save_insight(result)
                        threading.Thread(
                            target=_finish, args=(prepared, result, deadline, slot, key),
                            daemon=True, name=f"insight-{result['id']}",
                        ).start()
                        background = True
                    except BaseException:
                        slot.release()
                        raise
                else:
                    save_insight(result)
        work.set_result(result)
        return result
    except BaseException as exc:
        work.set_exception(exc)
        raise
    finally:
        if not background:
            with _INFLIGHT_LOCK:
                _INFLIGHT.pop(key, None)


def prefetch(company_id: str, event_ids: list[str], role: str) -> int:
    """Заранее готовит разборы главных событий ленты в фоне; возвращает, сколько запущено."""
    if not AgentLLM().available:
        return 0
    todo = []
    context = build_context(company_id, role=role)
    for eid in dict.fromkeys(event_ids[:3]):
        event = get_event(eid)
        if event is None or not score_event(context, event)["relevance_tier"]:
            continue
        if find_insight(company_id, eid, role):
            continue
        with _INFLIGHT_LOCK:
            if any(key[:3] == (company_id, eid, role) for key in _INFLIGHT):
                continue
        todo.append(eid)

    def work():
        for eid in todo:
            try:
                get_or_create(company_id, eid, role, is_prefetch=True)
            except Exception as exc:
                logger.warning("Предзагрузка разбора %s для %s не удалась: %s", eid, company_id, exc)

    if todo:
        threading.Thread(target=work, daemon=True, name=f"prefetch-{company_id}").start()
    return len(todo)

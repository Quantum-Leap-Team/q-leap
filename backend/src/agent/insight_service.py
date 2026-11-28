"""
Выдача разборов: кеш, двухэтапный разбор и предзагрузка.

Двухэтапный разбор: сразу отдаётся проверенный правилами черновик (≈1 с), AI доводит его в фоне под тем же id.
Тот же разбор не запускается дважды (повторный клик, две вкладки), одновременно — не больше трёх уточнений LLM.
"""

from __future__ import annotations

import logging
import threading
import uuid

from ..core.context import build_context, get_profile_overrides
from ..core.news_service import get_event
from ..core.ranking import score_event
from .insight_agent import InsightAgent, find_insight, load_insight, save_insight
from .llm import AgentLLM

logger = logging.getLogger("qleap.agent.insight_service")

_INFLIGHT: dict[tuple, str] = {}           # (компания, событие, роль) → id разбора, который уточняется сейчас
_INFLIGHT_LOCK = threading.Lock()
_LLM_SLOTS = threading.BoundedSemaphore(4)       # приоритетные слоты для реальных кликов пользователя
_PREFETCH_SLOTS = threading.BoundedSemaphore(1)  # отдельный слот для фонового prefetch (не блокирует клики)


def _finish(company_id: str, event_id: str, role: str, iid: str, draft: dict, *, is_prefetch: bool = False) -> None:
    """Фоновое уточнение разбора с LLM; при сбое остаётся черновик на правилах."""
    sem = _PREFETCH_SLOTS if is_prefetch else _LLM_SLOTS
    try:
        with sem:
            InsightAgent(llm=AgentLLM()).run(company_id, event_id, role=role, session=iid, status="final")
    except Exception as exc:
        logger.warning("Уточнение LLM для %s (%s/%s) не удалось: %s", iid, company_id, event_id, exc)
        save_insight({**draft, "status": "final", "ai_error": "Не удалось уточнить разбор"})
    finally:
        with _INFLIGHT_LOCK:
            _INFLIGHT.pop((company_id, event_id, role), None)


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
    """Разбор события для компании и роли. offline — без LLM, refresh — пересчитать, sync — дождаться LLM."""
    llm_ok = AgentLLM().available
    if not refresh and not offline:
        cached = find_insight(company_id, event_id, role)
        if cached and "business_signal" in cached and "confirmed_effective_dates" in cached:
            profile_unchanged = cached["company"].get("user_overrides", {}) == get_profile_overrides(company_id)
            event = get_event(event_id)
            if profile_unchanged and event and all(
                cached["event"].get(field) == event.get(field) for field in ("effective_dates", "verified_notice")
            ):
                return cached
    if offline or sync or not llm_ok:
        return InsightAgent(llm=AgentLLM(force_offline=offline)).run(
            company_id, event_id, role=role, status="final"
        )
    key = (company_id, event_id, role)
    with _INFLIGHT_LOCK:
        busy = _INFLIGHT.get(key)
    if busy and not refresh:
        existing = load_insight(busy)
        if existing:
            return existing
    iid = "ins_" + uuid.uuid4().hex[:10]
    with _INFLIGHT_LOCK:
        _INFLIGHT[key] = iid
    try:
        draft = InsightAgent(llm=AgentLLM(force_offline=True)).run(
            company_id, event_id, role=role, session=iid, fetch_article=False, status="draft"
        )
    except Exception:
        with _INFLIGHT_LOCK:
            if _INFLIGHT.get(key) == iid:
                _INFLIGHT.pop(key)
        raise
    threading.Thread(
        target=_finish,
        args=(company_id, event_id, role, iid, draft),
        kwargs={"is_prefetch": is_prefetch},
        daemon=True,
        name=f"insight-{iid}",
    ).start()
    return draft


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
            if (company_id, eid, role) in _INFLIGHT:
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

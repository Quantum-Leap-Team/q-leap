"""
Фоновая LLM-верификация неоднозначных дат начала действия (шаг 2 гибрида, задача хаба #37).

Неоднозначные кандидаты правил (event["dates_review"] — серая зона косинусного сходства
core/dates.py) проверяются быстрой моделью через шлюз Альфа-Хак: подтверждённая дата
переносится в event["effective_dates"] и попадает в календарь (news_service.resolve_effective_date).
Ответы кешируются (LLM-кеш), повторная сборка потока не платит повторно. LLM недоступен —
кандидаты остаются в dates_review и в календарь не попадают: недостающие данные — не факты.
"""

from __future__ import annotations

import logging
import threading
from typing import Optional

from ..core.news_service import resolve_effective_date

logger = logging.getLogger("qleap.agent.date_checker")

BATCH = 10          # дат за один проход фонового потока
PAUSE_SEC = 300     # пауза между проходами

_worker: dict = {"stop": None, "thread": None}

DATE_SYSTEM = ("Ты аналитик Альфа-Банка. Проверяешь, относится ли дата из новости к началу "
               "действия нормы, тарифа или требования. Отвечай строго JSON без пояснений.")


def verify_date(event: dict, iso_date: str, llm) -> Optional[bool]:
    """LLM-проверка одной неоднозначной даты: True — начало действия, False — нет, None — ответ невалиден."""
    from .llm import sanitize_external
    text, _ = sanitize_external(f"{event.get('title', '')}. {event.get('summary', '')}", 1200)
    prompt = (f"Новость:\n«{text}»\n\nДата из новости: {iso_date}\n\n"
              'Верни JSON: {"is_effective": true|false, "reason": "короткое обоснование"}. '
              "is_effective=true, только если с этой даты начинает действовать норма, тариф, ставка "
              "или требование (вступает в силу, начинает применяться). Даты событий, заседаний, "
              "публикаций и данные за период — false.")
    data, _ = llm.json_call("date_check", prompt, DATE_SYSTEM, fast=True, max_tokens=200, temperature=0.0)
    if not isinstance(data, dict) or not isinstance(data.get("is_effective"), bool):
        return None
    return data["is_effective"]


def verify_pending(events: list[dict], limit: int = BATCH, llm=None) -> int:
    """Проверить неоднозначные даты событий (новые сначала); возвращает, сколько дат решено."""
    from .llm import AgentLLM
    llm = llm or AgentLLM()
    if not llm.available:
        return 0
    done = 0
    for event in events:
        review = event.get("dates_review") or []
        if not review or event.get("duplicate_of"):
            continue
        for iso_date in sorted(review):
            if done >= limit:
                return done
            verdict = verify_date(event, iso_date, llm)
            if verdict is None:
                continue  # не решено — останется в dates_review, повторим в следующем проходе
            if resolve_effective_date(event["id"], iso_date, confirmed=verdict):
                done += 1
    return done


def start_background(events_provider) -> None:
    """Фоновый поток: верификация дат после каждого прохода (без ключа LLM — тихо, без работы)."""
    if _worker["thread"] is not None:
        return
    stop = threading.Event()

    def loop():
        while not stop.is_set():
            try:
                verify_pending(events_provider())
            except Exception as exc:
                logger.warning("Ошибка фоновой верификации дат: %s", exc)
            stop.wait(PAUSE_SEC)

    thread = threading.Thread(target=loop, daemon=True, name="date-checker")
    _worker.update(stop=stop, thread=thread)
    thread.start()


def stop_background(timeout: float = 5.0) -> bool:
    stop, thread = _worker["stop"], _worker["thread"]
    _worker.update(stop=None, thread=None)
    if stop is None:
        return True
    stop.set()
    thread.join(timeout)
    return not thread.is_alive()

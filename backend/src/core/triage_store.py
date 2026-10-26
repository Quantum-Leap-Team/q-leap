"""
Результаты модельной сортировки новостей (agent/triage.py) и их применение к карточкам событий.

Две стадии, обе необязательные — без ключа LLM лента работает на правилах:
  * темы новости: «про бизнес / не про бизнес» и 1–3 фактора; новость «не про бизнес» теряет факторы
    (ложные совпадения правил вроде «ФОТ» в «фотографии»), темы, найденные моделью, дополняют правила;
  * важность для пары «новость — компания»: high / medium / low с опорой на фрагмент новости и факт
    о компании — показывается в ленте рядом с оценкой правил.

Хранение — JSON в RUNTIME_DIR/triage (пишет фоновый поток агента, читает лента).
"""

from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Optional

from .data import RUNTIME_DIR
from .taxonomy import FACTORS

DIR = RUNTIME_DIR / "triage"
TOPICS_FILE = DIR / "topics.json"
IMPORTANCE_FILE = DIR / "importance.json"
NOT_BUSINESS = "not_business"
LLM_TOPIC_STRENGTH = 0.45  # фактор, который нашла только модель: средняя сила, направление не определено

_lock = threading.Lock()
_mem: dict[str, Optional[dict]] = {"topics": None, "importance": None}


def _load(name: str, path: Path) -> dict:
    with _lock:
        if _mem[name] is None:
            try:
                _mem[name] = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                _mem[name] = {}
        return _mem[name]


def _save(name: str, path: Path, updates: dict) -> None:
    data = _load(name, path)
    with _lock:
        data.update(updates)
        DIR.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        tmp.replace(path)


# ---------------------------------------------------------------- темы новости
def topics_for(event_id: str) -> Optional[dict]:
    return _load("topics", TOPICS_FILE).get(event_id)


def save_topics(results: dict[str, dict]) -> None:
    """Сохранить темы и пересобрать поток событий, чтобы лента сразу их учла."""
    _save("topics", TOPICS_FILE, results)
    from .news_service import invalidate
    invalidate()


def apply_topics(card: dict) -> dict:
    """Учесть темы модели в карточке: «не про бизнес» — без факторов; темы модели дополняют правила."""
    t = topics_for(card["id"])
    if not t:
        return card
    card["triage"] = t
    if not t["business_relevant"]:
        card["rule_factors"] = [f["factor"] for f in card.get("factors", [])]
        card.update(factors=[], sectors=[], okved_prefixes=[], importance=min(card.get("importance", 0.5), 0.2))
        return card
    have = {f["factor"] for f in card.get("factors", [])}
    for topic in t["topics"]:
        if topic in FACTORS and topic not in have:
            card.setdefault("factors", []).append({
                "factor": topic, "label": FACTORS[topic]["short"], "hits": 1, "direction": 0.0,
                "rationale": "тема определена моделью", "matched": [], "strength": LLM_TOPIC_STRENGTH,
                "in_title": False, "by_model": True})
    return card


# ---------------------------------------------------------------- важность для компании
def importance_for(company_id: str, event_id: str) -> Optional[dict]:
    return _load("importance", IMPORTANCE_FILE).get(f"{company_id}|{event_id}")


def save_importance(company_id: str, event_id: str, result: dict) -> None:
    _save("importance", IMPORTANCE_FILE, {f"{company_id}|{event_id}": result})


def reset_memory() -> None:
    """Перечитать файлы при следующем обращении (тесты, смена RUNTIME_DIR)."""
    with _lock:
        _mem.update(topics=None, importance=None)

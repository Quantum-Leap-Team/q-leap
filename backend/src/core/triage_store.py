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
import logging
import threading
from collections import OrderedDict
from pathlib import Path
from typing import Optional

from ..repositories.file_store import atomic_write_json
from .data import RUNTIME_DIR
from .taxonomy import FACTORS

logger = logging.getLogger("qleap.core.triage_store")

DIR = RUNTIME_DIR / "triage"
TOPICS_FILE = DIR / "topics.json"
IMPORTANCE_FILE = DIR / "importance.json"
DEDUP_FILE = DIR / "dedup_pairs.json"
RERANK_FILE = DIR / "rerank.json"
HEADLINES_FILE = DIR / "headlines.json"
NOT_BUSINESS = "not_business"
LLM_TOPIC_STRENGTH = 0.55  # фактор, подтверждённый Stage 1 LLM
MAX_TRIAGE_CACHE = 4000
SINGLE_COMPANY_MACRO_DROP = frozenset({
    "bond_market", "budget", "economic_growth", "inflation", "consumer_demand", "labor", "key_rate",
})
NOISY_RULE_FACTORS = frozenset({"bond_market", "metals", "budget", "agri", "labor", "consumer_demand"})

_lock = threading.Lock()
_mem: dict[str, Optional[OrderedDict]] = {
    "topics": None, "importance": None, "dedup": None, "rerank": None, "headlines": None,
}


def _load(name: str, path: Path) -> OrderedDict:
    with _lock:
        if _mem[name] is None:
            raw: dict = {}
            if path.exists():
                try:
                    loaded = json.loads(path.read_text(encoding="utf-8"))
                    if isinstance(loaded, dict):
                        raw = loaded
                    else:
                        logger.warning("Некорректная структура triage-кеша %s (ожидался dict)", path)
                except (OSError, ValueError) as exc:
                    logger.warning("Повреждённый triage-кеш %s проигнорирован: %s", path, exc)
            od = OrderedDict(list(raw.items())[-MAX_TRIAGE_CACHE:])
            _mem[name] = od
        return _mem[name]  # type: ignore[return-value]


def _save(name: str, path: Path, updates: dict) -> None:
    data = _load(name, path)
    with _lock:
        for k, v in updates.items():
            data[k] = v
            data.move_to_end(k)
        while len(data) > MAX_TRIAGE_CACHE:
            data.popitem(last=False)
        # Атомарная запись: ошибки записи не подавляются.
        atomic_write_json(path, dict(data), indent=None)


# ---------------------------------------------------------------- темы новости
def topics_for(event_id: str) -> Optional[dict]:
    return _load("topics", TOPICS_FILE).get(event_id)


def save_topics(results: dict[str, dict]) -> None:
    """Сохранить темы и пересобрать поток событий, чтобы лента сразу их учла."""
    _save("topics", TOPICS_FILE, results)
    from .news_service import invalidate
    invalidate()


def apply_topics(card: dict) -> dict:
    """Учесть Stage 1 LLM-индексацию в карточке: шум/зарубеж/single_company/подтверждённые факторы."""
    t = topics_for(card["id"])
    if not t:
        return card
    card["triage"] = t
    scope = t.get("scope")
    if not t.get("business_relevant", True) or scope == "noise":
        card["rule_factors"] = [f["factor"] for f in card.get("factors", [])]
        card.update(factors=[], sectors=[], okved_prefixes=[], importance=min(card.get("importance", 0.5), 0.2))
        return card
    if scope == "foreign_only":
        ev = dict(card.get("ranking_evidence") or {})
        ev["global_non_domestic"] = True
        ev["domestic_focus"] = False
        card["ranking_evidence"] = ev
    elif scope == "single_company":
        card["factors"] = [f for f in card.get("factors", []) if f["factor"] not in SINGLE_COMPANY_MACRO_DROP]

    model_topics = [topic for topic in (t.get("topics") or []) if topic in FACTORS]
    if t.get("v") == 2 and model_topics and scope in ("russia_macro", "russia_sector"):
        # Снимаем ложные срабатывания правил по шумным факторам, которые LLM не подтвердила по смыслу
        card["factors"] = [
            f for f in card.get("factors", [])
            if f["factor"] in model_topics or f["factor"] not in NOISY_RULE_FACTORS
        ]

    have = {f["factor"] for f in card.get("factors", [])}
    for topic in model_topics:
        if topic not in have:
            card.setdefault("factors", []).append({
                "factor": topic, "label": FACTORS[topic]["short"], "hits": 1, "direction": 0.0,
                "rationale": "тема определена Stage 1 LLM", "matched": [], "strength": LLM_TOPIC_STRENGTH,
                "in_title": False, "in_focus": True, "by_model": True,
                "model_confirmed": t.get("v") == 2,
            })
    return card


# ---------------------------------------------------------------- важность для компании
def importance_for(company_id: str, event_id: str) -> Optional[dict]:
    return _load("importance", IMPORTANCE_FILE).get(f"{company_id}|{event_id}")


def save_importance(company_id: str, event_id: str, result: dict) -> None:
    _save("importance", IMPORTANCE_FILE, {f"{company_id}|{event_id}": result})


# ---------------------------------------------------------------- склейка пограничных дублей (LLM)
def dedup_pair_key(id_a: str, id_b: str) -> str:
    return f"{id_a}|{id_b}" if id_a <= id_b else f"{id_b}|{id_a}"


def dedup_for(id_a: str, id_b: str) -> Optional[dict]:
    return _load("dedup", DEDUP_FILE).get(dedup_pair_key(id_a, id_b))


def save_dedup_pairs(results: dict[str, dict]) -> None:
    """Сохранить вердикты склейки пар и перекластеризовать кеш событий, если нашлись дубли."""
    if not results:
        return
    _save("dedup", DEDUP_FILE, results)
    if any(isinstance(v, dict) and v.get("same_event") and not v.get("rejected") for v in results.values()):
        from .news_service import recluster
        recluster()


# ---------------------------------------------------------------- Stage 3 LLM-реранкер (кеш топ-15 -> топ-5)
def rerank_for(cache_key: str) -> Optional[dict]:
    return _load("rerank", RERANK_FILE).get(cache_key)


def save_rerank(cache_key: str, result: dict) -> None:
    _save("rerank", RERANK_FILE, {cache_key: result})


# ---------------------------------------------------------------- бизнес-заголовок ленты (LLM)
def headline_for(company_id: str, event_id: str) -> Optional[str]:
    return _load("headlines", HEADLINES_FILE).get(f"{company_id}|{event_id}")


def save_headlines(company_id: str, results: dict[str, str]) -> None:
    """Сохранить LLM-заголовки пары «компания — новость» (чекпоинт: инсайт в заголовке)."""
    _save("headlines", HEADLINES_FILE, {f"{company_id}|{k}": v for k, v in results.items()})


def reset_memory() -> None:
    """Перечитать файлы при следующем обращении (тесты, смена RUNTIME_DIR)."""
    with _lock:
        _mem.update(topics=None, importance=None, dedup=None, rerank=None, headlines=None)

"""
Смысловая близость «новость ↔ профиль компании».

Дополняет правила по факторам: находит связь там, где у новости нет ни одного из фиксированных
факторов (локализация лекарств, тарифы, отраслевые решения), но тема близка бизнесу компании.

Профиль компании (отрасль, продукты, страны ВЭД, контрагенты, группа) собирается в короткий текст.
Близость считается так:
  * embeddings — локальная модель из rag/embeddings.py (EMBED_MODEL), когда она загружена;
  * lexical    — TF-IDF по основам слов, пока модель грузится или недоступна (сервис не «падает»
                 и не ждёт скачивания модели).
Сами значения близости не интерпретируются напрямую: ranking.py берёт отклонение от среднего по
пулу событий (z-оценку) и перцентиль, поэтому подход не зависит от модели и её шкалы.

QLEAP_SEMANTIC=0 отключает слой целиком.
"""

from __future__ import annotations

import hashlib
import logging
import math
import os
import re
import threading
from collections import Counter
from typing import Optional

import numpy as np

from .tokenizer import _tokens
from .taxonomy import OKVED_KEYWORDS, SECTION_KEYWORDS

logger = logging.getLogger("qleap.core.semantic")

ENABLED = os.environ.get("QLEAP_SEMANTIC", "1") != "0"
MIN_POOL = 12  # на малом наборе статистика по пулу ненадёжна

_lock = threading.Lock()
_state = {"embedder": "not_loaded"}  # not_loaded | loading | ready | unavailable
_event_vecs: dict[str, np.ndarray] = {}
_company_vecs: dict[str, np.ndarray] = {}


# --------------------------------------------------------------------------- #
# Тексты
# --------------------------------------------------------------------------- #
def _plain(pattern: str) -> str:
    """Регулярное выражение отраслевого слова → обычное слово: «лекарств\\w*» → «лекарств»."""
    return re.sub(r"\\w\*|\\b|[\\^$()?+|]", "", pattern).strip()


def profile_text(ctx: dict) -> str:
    c = ctx["company"]
    parts = [f"Компания: {c.get('okved') or 'отрасль не указана'}."]
    if c.get("section_name"):
        parts.append(f"Отрасль: {c['section_name']}.")
    # Регион и продукты банка в профиль не входят: регион учитывается отдельным каналом ранжирования,
    # а слова вроде «лизинг» или «Москва» дают случайные совпадения со словарным режимом.
    if c.get("fts_countries"):
        parts.append("Внешнеэкономическая деятельность, страны: " + ", ".join(c["fts_countries"][:6]) + ".")
    cps = ctx.get("counterparties", {})
    for key, title in (("suppliers", "Поставщики"), ("customers", "Покупатели")):
        names = []
        for x in cps.get(key, [])[:5]:
            names.append(x.get("okved") or x.get("section_name") or "")
        names = [n for n in names if n]
        if names:
            parts.append(f"{title}: " + "; ".join(names) + ".")
    members = [m.get("okved") for m in c.get("group", {}).get("members", [])[:5] if m.get("okved")]
    if members:
        parts.append("Компании группы: " + "; ".join(members) + ".")
    # Ключевые слова отрасли и подотрасли: помогают и словарному, и модельному сравнению.
    code = str(c.get("okved_code") or "")
    words: list[str] = []
    words += [_plain(w) for w in SECTION_KEYWORDS.get(c.get("section") or "", [])]
    for prefix, kws in OKVED_KEYWORDS.items():
        if code.startswith(prefix):
            words += [_plain(w) for w in kws]
    words = [w for w in dict.fromkeys(words) if len(w) >= 3]
    if words:
        parts.append("Темы: " + ", ".join(words[:12]) + ".")
    return " ".join(parts)


def event_text(ev: dict) -> str:
    return f"{ev.get('title', '')}. {(ev.get('summary') or '')[:300]}".strip()


# --------------------------------------------------------------------------- #
# Эмбеддер (ленивый, безопасный)
# --------------------------------------------------------------------------- #
def _encode(texts: list[str]) -> Optional[np.ndarray]:
    try:
        from ..rag.embeddings import embed_texts
        return np.array(embed_texts(texts, batch_size=16, show_progress=False), dtype=np.float32)
    except Exception as exc:
        if _state["embedder"] != "ready":
            if _state["embedder"] != "unavailable":
                logger.info("модель эмбеддингов недоступна, работает словарный режим: %s", exc)
            _state["embedder"] = "unavailable"
        return None


def warm(events: Optional[list[dict]] = None) -> None:
    """Загрузить модель и посчитать векторы новостей (вызывается в фоне при старте)."""
    if not ENABLED or _state["embedder"] in ("loading", "ready", "unavailable"):
        return
    _state["embedder"] = "loading"
    probe = _encode(["проверка модели"])
    if probe is None:
        return
    # «готово» — только когда посчитаны векторы новостей: иначе первый запрос ленты считал бы их сам
    added = _ensure_event_vecs(events) if events else 0
    _state["embedder"] = "ready"
    if added > 0:
        from .news_service import recluster
        recluster()


def warm_async(events_provider) -> None:
    threading.Thread(target=lambda: warm(events_provider()), daemon=True).start()


def mode() -> str:
    if not ENABLED:
        return "off"
    return "embeddings" if _state["embedder"] == "ready" else "lexical"


def _key(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:16]


def _ensure_event_vecs(events: list[dict]) -> int:
    todo = [(e, _key(event_text(e))) for e in events]
    todo = [(e, k) for e, k in todo if k not in _event_vecs]
    if not todo:
        return 0
    vecs = _encode([event_text(e) for e, _ in todo])
    if vecs is None:
        return 0
    with _lock:
        for (_, k), v in zip(todo, vecs):
            _event_vecs[k] = v
    return len(todo)


def cached_similarity(a: dict, b: dict) -> Optional[float]:
    """Косинус векторов двух новостей, если оба уже посчитаны; модель здесь не вызывается."""
    va, vb = _event_vecs.get(_key(event_text(a))), _event_vecs.get(_key(event_text(b)))
    if va is None or vb is None:
        return None
    return float(va @ vb / (np.linalg.norm(va) * np.linalg.norm(vb) + 1e-9))


# --------------------------------------------------------------------------- #
# Близость
# --------------------------------------------------------------------------- #
def _lexical(profile: str, events: list[dict]) -> dict[str, float]:
    docs = [Counter(_tokens(event_text(e))) for e in events]
    q = Counter(_tokens(profile))
    n = len(docs) + 1
    df: Counter = Counter()
    for d in docs + [q]:
        df.update(d.keys())
    idf = {t: math.log(1 + n / (1 + c)) for t, c in df.items()}

    def vec(c: Counter) -> dict:
        return {t: (1 + math.log(v)) * idf[t] for t, v in c.items()}

    qv = vec(q)
    qn = math.sqrt(sum(x * x for x in qv.values())) or 1.0
    out = {}
    for e, d in zip(events, docs):
        dv = vec(d)
        dn = math.sqrt(sum(x * x for x in dv.values())) or 1.0
        out[e["id"]] = sum(w * dv.get(t, 0.0) for t, w in qv.items()) / (qn * dn)
    return out


_bg = {"busy": False}


def _encode_missing_async(events: list[dict]) -> None:
    """Досчитать векторы новых новостей в фоне (одна задача за раз)."""
    with _lock:
        if _bg["busy"]:
            return
        _bg["busy"] = True

    def run():
        try:
            if _ensure_event_vecs(events) > 0:
                from .news_service import recluster
                recluster()
        finally:
            _bg["busy"] = False
    threading.Thread(target=run, daemon=True).start()


def similarities(ctx: dict, events: list[dict]) -> tuple[dict[str, float], str]:
    """{id события: близость к профилю компании} и режим расчёта.

    Запрос ленты не ждёт модель: если у части новостей ещё нет векторов (свежие новости после обновления RSS),
    эта выдача считается словарным способом, а векторы досчитываются в фоне — следующая выдача уже по смыслу."""
    profile = profile_text(ctx)
    if _state["embedder"] == "ready":
        missing = [e for e in events if _key(event_text(e)) not in _event_vecs]
        if missing:
            _encode_missing_async(missing)
            return _lexical(profile, events), "lexical"
        pk = _key(profile)
        if pk not in _company_vecs:
            v = _encode([profile])
            if v is not None:
                _company_vecs[pk] = v[0]
        if pk in _company_vecs:
            cv = _company_vecs[pk]
            return {e["id"]: float(_event_vecs[_key(event_text(e))] @ cv) for e in events}, "embeddings"
    return _lexical(profile, events), "lexical"


def standardize(sims: dict[str, float]) -> dict[str, dict]:
    """Близость → отклонение от среднего по пулу (z) и перцентиль."""
    vals = np.array(list(sims.values()), dtype=float)
    if len(vals) < MIN_POOL or float(vals.std()) < 1e-9:
        return {}
    mean, std = float(vals.mean()), float(vals.std())
    ordered = np.sort(vals)
    left = ordered.searchsorted(vals, side="left")
    right = ordered.searchsorted(vals, side="right")
    order = (left + right - 1) / (2 * (len(vals) - 1))
    return {k: {"sim": s, "z": (s - mean) / std, "pct": float(p)}
            for (k, s), p in zip(sims.items(), order)}

"""
Этап 4 продовой воронки ранжирования: Pairwise Learning-to-Rank (RankNet / Logistic LTR).

Обучается на накопленной обратной связи (клики, скрытия, оценки менеджеров) или на
размеченных парах (company, event) без тяжёлых внешних зависимостей — на чистом NumPy.
Минимизирует pairwise logistic loss с L2-регуляризацией:
    L(w) = mean_{(i, j): y_i > y_j} log(1 + exp(-w · (x_i - x_j))) + (l2 / 2) ||w||^2

Сохраняет веса в RUNTIME_DIR/ltr_model.json. Пока выборка меньше MIN_SAMPLES,
ранжирование работает на Stage 1–3 без вмешательства.
"""

from __future__ import annotations

import json
import logging
import math
import time
from pathlib import Path
from typing import Optional

import numpy as np

from ..repositories.file_store import atomic_write_json
from .data import RUNTIME_DIR

logger = logging.getLogger("qleap.core.ltr")

MODEL_PATH = RUNTIME_DIR / "ltr_model.json"
MIN_SAMPLES = 20

FEATURE_NAMES: tuple[str, ...] = (
    "base_relevance",
    "base_score",
    "direct_okved",
    "broad_sector",
    "factor_count",
    "graph_hit",
    "semantic_z",
    "recency_decay",
    "stage1_scope",
    "reranker_signal",
)

_cached_model: Optional[dict] = None
_cached_mtime: float = -1.0


def extract_features(item: dict) -> np.ndarray:
    """Извлекает детерминированный вектор из 10 признаков для пары (company, event)."""
    reasons = item.get("reasons") or []
    rtypes = {str(r.get("type") or "") for r in reasons if isinstance(r, dict)}
    direct_okved = 1.0 if (rtypes & {"subsector", "activity", "semantic_okved"}) else 0.0
    broad_sector = 1.0 if "sector" in rtypes else 0.0
    factor_count = min(sum(1 for r in reasons if isinstance(r, dict) and r.get("type") == "factor"), 3) / 3.0
    graph_hit = 1.0 if any(
        isinstance(r, dict) and any(k in str(r.get("detail") or "").lower() for k in ("поставщик", "покупател", "контрагент", "групп"))
        for r in reasons
    ) else 0.0
    sem = item.get("semantic") or {}
    sem_z = max(-2.0, min(3.0, float(sem.get("z") or 0.0))) / 3.0 if isinstance(sem, dict) else 0.0
    rec_days = float(item.get("recency_days") or 0.0)
    recency_decay = math.exp(-max(0.0, rec_days) / 14.0)

    ev = item.get("event") or {}
    triage = ev.get("triage") or {}
    scope = triage.get("scope")
    if scope in ("russia_macro", "russia_sector"):
        stage1_scope = 1.0
    elif scope in ("foreign_only", "single_company", "noise") or triage.get("business_relevant") is False:
        stage1_scope = -1.0
    else:
        stage1_scope = 0.0

    rgrade = item.get("reranker_grade")
    reranker_signal = float(int(rgrade) - 1) if rgrade in (0, 1, 2) else 0.0

    return np.array([
        min(100.0, max(0.0, float(item.get("relevance") or 0.0))) / 100.0,
        min(2.0, max(0.0, float(item.get("score") or 0.0))) / 2.0,
        direct_okved,
        broad_sector,
        factor_count,
        graph_hit,
        sem_z,
        recency_decay,
        stage1_scope,
        reranker_signal,
    ], dtype=np.float64)


def fit_pairwise_ltr(
    grouped_samples: list[list[tuple[dict, float]]],
    *,
    lr: float = 0.25,
    l2: float = 0.05,
    epochs: int = 180,
) -> dict:
    """Обучает линейный Pairwise RankNet (L2-регуляризованный logistic loss) по группам (компаниям)."""
    diffs: list[np.ndarray] = []
    pair_weights: list[float] = []
    total_samples = 0
    for group in grouped_samples:
        total_samples += len(group)
        feats = [(extract_features(item), float(label)) for item, label in group]
        for i in range(len(feats)):
            xi, yi = feats[i]
            for j in range(len(feats)):
                xj, yj = feats[j]
                if yi > yj:
                    diffs.append(xi - xj)
                    pair_weights.append(yi - yj)

    n_feat = len(FEATURE_NAMES)
    if not diffs:
        return {
            "feature_names": list(FEATURE_NAMES),
            "weights": [0.0] * n_feat,
            "samples": total_samples,
            "pairs": 0,
            "trained_at": int(time.time()),
        }

    X = np.vstack(diffs)
    pw = np.asarray(pair_weights, dtype=np.float64)
    pw = pw / np.mean(pw)
    w = np.zeros(n_feat, dtype=np.float64)

    for _ in range(epochs):
        margins = np.clip(X @ w, -30.0, 30.0)
        # sigmoid(-margin) = 1 / (1 + exp(margin))
        probs = 1.0 / (1.0 + np.exp(margins))
        grad = -((probs * pw)[:, None] * X).mean(axis=0) + l2 * w
        w -= lr * grad

    return {
        "feature_names": list(FEATURE_NAMES),
        "weights": [round(float(v), 5) for v in w],
        "samples": total_samples,
        "pairs": len(diffs),
        "trained_at": int(time.time()),
    }


def save_model(model: dict, path: Path = MODEL_PATH) -> None:
    global _cached_model, _cached_mtime
    atomic_write_json(path, model, indent=2)
    _cached_model = model
    try:
        _cached_mtime = path.stat().st_mtime
    except OSError:
        _cached_mtime = time.time()


def load_model(path: Path = MODEL_PATH) -> Optional[dict]:
    global _cached_model, _cached_mtime
    if not path.exists():
        return None
    try:
        mtime = path.stat().st_mtime
        if _cached_model is not None and mtime == _cached_mtime:
            return _cached_model
        data = json.loads(path.read_text(encoding="utf-8"))
        if (
            isinstance(data, dict)
            and data.get("feature_names") == list(FEATURE_NAMES)
            and isinstance(data.get("weights"), list)
            and len(data["weights"]) == len(FEATURE_NAMES)
            and int(data.get("samples") or 0) >= MIN_SAMPLES
        ):
            _cached_model = data
            _cached_mtime = mtime
            return data
    except (OSError, ValueError) as exc:
        logger.warning("Не удалось прочитать LTR-модель %s: %s", path, exc)
    return None


def score_item(item: dict, model: dict) -> float:
    w = np.asarray(model["weights"], dtype=np.float64)
    return float(extract_features(item) @ w)


def apply_ltr(items: list[dict], model: Optional[dict] = None) -> list[dict]:
    """Применяет обученную LTR-модель к списку кандидатов; без модели возвращает список как есть."""
    m = model if model is not None else load_model()
    if not m or not items or int(m.get("pairs") or 0) <= 0:
        return items
    scored = []
    for item in items:
        s = score_item(item, m)
        updated = dict(item)
        updated["ltr_score"] = round(s, 4)
        scored.append(updated)
    scored.sort(key=lambda x: (x["ltr_score"], x["relevance"], x["score"]), reverse=True)
    return scored


def retrain_from_feedback_rows(
    rows: list[dict],
    *,
    min_samples: int = MIN_SAMPLES,
    save: bool = True,
    path: Path = MODEL_PATH,
) -> dict:
    """Дообучает Stage 4 Pairwise LTR по записям обратной связи из БД (не затирает модель при нехватке данных)."""
    from .context import build_context
    from .news_service import all_events
    from .ranking import rank_events

    by_id = {e["id"]: e for e in all_events(include_demo=True)}
    by_group: dict[tuple[str, str], list[tuple[str, float]]] = {}
    for row in rows:
        eid = str(row.get("event_id") or "")
        cid = str(row.get("company_id") or "")
        role = str(row.get("role") or "cfo")
        if eid in by_id and cid:
            by_group.setdefault((cid, role), []).append((eid, float(row.get("label") or 0.0)))

    grouped_samples: list[list[tuple[dict, float]]] = []
    for (cid, role), items in by_group.items():
        try:
            ctx = build_context(cid, role=role)
        except Exception:
            continue
        evs = [by_id[eid] for eid, _ in items]
        ranked = {x["event"]["id"]: x for x in rank_events(ctx, evs, diverse=False)}
        grp = [(ranked[eid], label) for eid, label in items if eid in ranked]
        if len(grp) >= 2:
            grouped_samples.append(grp)

    model = fit_pairwise_ltr(grouped_samples)
    if model["samples"] < min_samples or model["pairs"] <= 0:
        active = load_model(path)
        return {
            "trained": False,
            "reason": "insufficient_samples",
            "samples": model["samples"],
            "pairs": model["pairs"],
            "min_samples": min_samples,
            "active_model": {"samples": active["samples"], "pairs": active["pairs"]} if active else None,
        }
    if save:
        save_model(model, path=path)
    return {"trained": True, **model}

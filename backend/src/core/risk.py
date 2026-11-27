"""
Индикатор риска компании за период и порог «Требует внимания».

Как устроено (по аналогии с индексами риска СПАРК / Контур.Фокус и новостными сигналами RavenPack):
  1. Вклад события: s = K × (значимость / 100)² × вес направления. Значимость уже учитывает силу события
     и давность, квадрат подавляет слабые связи. Риск — вес 1, «риски и возможности» — 0,5.
  2. Накопление: индекс = 100 × (1 − Π(1 − s)). Две сильные новости дают больше одной,
     но десяток слабых не делает индикатор красным: сумма насыщается и не выходит за 100.
  3. Шкала не фиксированная, а по распределению среди крупных компаний за тот же период:
     ниже медианы — низкий, до 90-го перцентиля — умеренный, верхние 10% — высокий.
     Красный цвет редкий по построению, поэтому что-то значит. На шкале показываем перцентиль:
     «риск выше, чем у N% крупных компаний».
  4. «Требует внимания» — события со значимостью от ATTENTION: по замерам это 1–4 риска
     в неделю на компанию, объём, который руководитель реально прочтёт.
"""

from __future__ import annotations

import random
import threading
from bisect import bisect_left
from collections import defaultdict

ATTENTION = 60        # порог счётчиков «Требует внимания»
MIN_RISK_REL = 30     # ниже — событие не влияет на индикатор (порог ленты, подобранный по F0,5)
K = 0.12  # подобран так, чтобы за неделю медиана крупных компаний была около 35, а месяц не упирался в 100
IMPACT_WEIGHT = {"risk": 1.0, "mixed": 0.5}
SAMPLE = 120          # крупных компаний в калибровочной выборке
FALLBACK_BANDS = {"p50": 35, "p90": 65}

_lock = threading.Lock()
_cache: dict[tuple, list[float]] = {}
_building: set[tuple] = set()


def _factor(item: dict) -> str:
    f = next((r for r in item.get("reasons") or [] if r.get("type") == "factor"), None)
    return f["label"] if f else "Отрасль и контрагенты"


def risk_index(ranked: list[dict]) -> dict:
    """Индекс 0–100 и главные вклады по факторам для одного списка ранжированных событий."""
    keep, by_factor = 1.0, defaultdict(lambda: [0, 0.0])
    n = 0
    for x in ranked:
        w = IMPACT_WEIGHT.get(x.get("impact"))
        if not w or x["relevance"] < MIN_RISK_REL:
            continue
        s = min(1.0, K * w * (x["relevance"] / 100) ** 2)
        keep *= 1 - s
        n += 1
        b = by_factor[_factor(x)]
        b[0] += 1
        b[1] += s
    total = sum(v[1] for v in by_factor.values()) or 1.0
    contrib = sorted(({"label": k, "events": v[0], "share": round(v[1] / total, 2)} for k, v in by_factor.items()),
                     key=lambda z: -z["share"])
    return {"index": round(100 * (1 - keep)), "events": n, "contributors": contrib[:3]}


def _key(period: str, events: list[dict]) -> tuple:
    return (period, len(events), max((e.get("id") or "" for e in events), default=""))


def _build(key: tuple, events: list[dict], now) -> None:
    from .context import build_context
    from .data import get_store
    from .ranking import rank_events
    try:
        df = get_store().profiles
        ids = list(df[df["is_large_business"]].index)
        rnd = random.Random(7)
        sample = rnd.sample(ids, min(SAMPLE, len(ids)))
        vals = sorted(risk_index(rank_events(build_context(u, role="cfo"), events, now=now, diverse=False))["index"]
                      for u in sample)
        with _lock:
            _cache[key] = vals
    finally:
        with _lock:
            _building.discard(key)


def distribution(period: str, events: list[dict], now, wait: bool = False) -> list[float] | None:
    """Распределение индекса среди крупных компаний; считается один раз на снимок новостей (в фоне)."""
    key = _key(period, events)
    with _lock:
        if key in _cache:
            return _cache[key]
        start = key not in _building
        if start:
            _building.add(key)
    if start:
        if wait:
            _build(key, events, now)
            return _cache.get(key)
        threading.Thread(target=_build, args=(key, events, now), daemon=True).start()
    return None


def assess(ranked: list[dict], period: str, events: list[dict], now) -> dict:
    """Индекс, уровень по шкале крупных компаний и счётчики «Требует внимания»."""
    r = risk_index(ranked)
    dist = distribution(period, events, now)
    if dist:
        p50, p90 = dist[len(dist) // 2], dist[min(len(dist) - 1, int(len(dist) * 0.9))]
        pct = round(100 * bisect_left(dist, r["index"]) / len(dist))
        bands, calibrated = {"p50": p50, "p90": p90}, True
    else:
        bands, pct, calibrated = dict(FALLBACK_BANDS), None, False
    p50_eff = max(bands["p50"], 15)
    p90_eff = max(bands["p90"], 35)
    lvl = "high" if r["index"] > p90_eff else "mid" if r["index"] > p50_eff else "low"
    strong = [x for x in ranked if x["relevance"] >= ATTENTION]
    return {**r, "level": lvl, "percentile": pct, "bands": bands, "calibrated": calibrated,
            "min_relevance": MIN_RISK_REL,
            "attention": {"threshold": ATTENTION,
                          "risk": sum(1 for x in strong if x["impact"] in ("risk", "mixed")),
                          "opportunity": sum(1 for x in strong if x["impact"] == "opportunity"),
                          "watch": sum(1 for x in strong if x["impact"] in ("watch", "uncertain"))}}

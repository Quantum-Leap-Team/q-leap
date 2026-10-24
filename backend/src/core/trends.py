"""
Темы недели: какие факторы чаще всего упоминаются в новостях за период и как это изменилось
по сравнению с предыдущим таким же периодом. Считается по реальному архиву событий.
"""

from __future__ import annotations

from collections import Counter
from datetime import datetime, timedelta
from typing import Optional

from .events import parse_date
from .periods import now_utc
from .taxonomy import FACTORS

DAYS = {"hour": 1, "day": 1, "week": 7, "month": 30}


def _count(events: list[dict], start: datetime, end: datetime) -> Counter:
    c: Counter = Counter()
    for e in events:
        if e.get("duplicate_of"):
            continue
        d = parse_date(e.get("published"))
        if not d or not (start <= d <= end):
            continue
        for f in e.get("factors", []):
            if f.get("strength", 0) >= 0.3:
                c[f["factor"]] += 1
    return c


def factor_trends(events: list[dict], period: str = "week", exposures: Optional[list[dict]] = None,
                  top: int = 8, now: Optional[datetime] = None) -> list[dict]:
    now = now or now_utc()
    span = timedelta(days=DAYS.get(period, 7))
    cur = _count(events, now - span, now + timedelta(minutes=5))
    prev = _count(events, now - 2 * span, now - span)
    mine = {e["factor"]: e["weight"] for e in (exposures or [])}
    total = sum(cur.values()) or 1
    out = []
    for f, n in cur.items():
        out.append({"factor": f, "label": FACTORS[f]["short"], "count": n, "prev": prev.get(f, 0),
                    "delta": n - prev.get(f, 0), "share": round(n / total, 3),
                    "relevant": round(mine.get(f, 0.0), 2)})
    # сначала то, что и часто упоминается, и касается компании
    out.sort(key=lambda x: -(x["count"] * (0.5 + x["relevant"])))
    return out[:top]

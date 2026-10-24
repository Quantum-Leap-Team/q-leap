"""
Окна по времени для ленты и сводки: час / день / неделя / месяц.

Окно считается от текущего момента (UTC: RSS-даты приходят из feedparser в UTC),
а не от самой свежей новости в архиве. Новости без распознанной даты в окно
не попадают — иначе «последний час» показывал бы старые публикации.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Optional

from .events import parse_date

PERIODS: dict[str, tuple[str, timedelta]] = {
    "hour": ("Час", timedelta(hours=1)),
    "day": ("День", timedelta(days=1)),
    "week": ("Неделя", timedelta(days=7)),
    "month": ("Месяц", timedelta(days=30)),
}
DEFAULT_PERIOD = "month"


def now_utc() -> datetime:
    return datetime.utcnow()


def normalize(period: Optional[str]) -> str:
    return period if period in PERIODS or period == "all" else DEFAULT_PERIOD


def window(period: str, now: Optional[datetime] = None) -> Optional[tuple[datetime, datetime]]:
    if period not in PERIODS:
        return None
    now = now or now_utc()
    return now - PERIODS[period][1], now


def in_window(events: list[dict], period: str, now: Optional[datetime] = None) -> list[dict]:
    w = window(period, now)
    if not w:
        return events
    start, end = w
    out = []
    for e in events:
        d = parse_date(e.get("published"))
        # +5 минут: часы источников и сервера расходятся, свежая новость не должна пропадать
        if d and start <= d <= end + timedelta(minutes=5):
            out.append(e)
    return out


def counts(events: list[dict], now: Optional[datetime] = None) -> dict[str, int]:
    """Сколько значимых (не шум, не дубль) событий в каждом окне — для бейджей на фильтре."""
    base = [e for e in events if not e.get("is_noise") and not e.get("duplicate_of")]
    return {p: len(in_window(base, p, now)) for p in PERIODS} | {"all": len(base)}

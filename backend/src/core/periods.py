"""
Окна по времени для ленты и сводки: час / день / неделя / месяц.

Окно считается от текущего момента (UTC: RSS-даты приходят из feedparser в UTC).
Если свежих новостей нет дольше STALE_AFTER (нет связи с источниками, проверка спустя дни после
сбора), окна отсчитываются от самой свежей новости архива — иначе «неделя» оказалась бы пустой.
Новости без распознанной даты в окно не попадают — иначе «последний час» показывал бы старые публикации.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Optional

from .events import parse_date

PERIODS: dict[str, tuple[str, timedelta]] = {
    "hour": ("Час", timedelta(hours=1)),
    "day": ("День", timedelta(days=1)),
    "week": ("Неделя", timedelta(days=7)),
    "month": ("Месяц", timedelta(days=30)),
}
DEFAULT_PERIOD = "month"


STALE_AFTER = timedelta(hours=36)
_latest: dict[str, Optional[datetime]] = {"news": None}


def _utc_now_naive() -> datetime:
    """Текущее время UTC без tzinfo (совместимо с naive UTC датами из feedparser, без DeprecationWarning)."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def set_latest_news(published: Optional[datetime]) -> None:
    """Время самой свежей реальной новости (вызывает news_service при пересборке событий)."""
    _latest["news"] = published


def news_as_of() -> Optional[datetime]:
    """Дата, от которой отсчитываются окна, если новости устарели; None — работаем от текущего времени."""
    latest = _latest["news"]
    return latest if latest and _utc_now_naive() - latest > STALE_AFTER else None


def utc_now() -> datetime:
    """Текущее время UTC без tzinfo — единая точка для меток создания/аудита/логов по всему проекту."""
    return _utc_now_naive()


def now_utc() -> datetime:
    return news_as_of() or _utc_now_naive()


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
    """Сколько событий (без повторов одного сюжета) в каждом окне — для бейджей на фильтре."""
    base = [e for e in events if not e.get("duplicate_of")]
    return {p: len(in_window(base, p, now)) for p in PERIODS} | {"all": len(base)}

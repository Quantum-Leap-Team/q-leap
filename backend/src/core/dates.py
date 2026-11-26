"""
Даты вступления в силу и начала действия из текста новости — правилами, без LLM.

Берём дату, только если рядом есть слово о начале действия («вступит в силу», «начнёт действовать»,
«вводится», «с 1 января»): так «заседание 23 октября» или «данные за 1 марта» не попадают в календарь.
Год не указан — ближайшая такая дата после публикации. Даты в прошлом относительно публикации и дальше
двух лет отбрасываются.
"""

from __future__ import annotations

import re
from datetime import date, datetime, timezone
from typing import Optional


def _utc_today() -> date:
    """Сегодня по UTC — единая конвенция меток проекта (см. core/periods.utc_now).

    Локальный хелпер вместо импорта periods: periods → events → dates — импорт создал бы цикл.
    """
    return datetime.now(timezone.utc).date()

MONTHS = {"январ": 1, "феврал": 2, "март": 3, "апрел": 4, "ма": 5, "июн": 6, "июл": 7, "август": 8,
          "сентябр": 9, "октябр": 10, "ноябр": 11, "декабр": 12}
_MONTH_RE = r"(январ[яе]|феврал[яе]|марта?|апрел[яе]|ма[яе]|июн[яе]|июл[яе]|августа?|сентябр[яе]|октябр[яе]|ноябр[яе]|декабр[яе])"
_TEXT_DATE = rf"(\d{{1,2}})\s+{_MONTH_RE}(?:\s+(20\d\d))?"
_NUM_DATE = r"(\d{1,2})\.(\d{1,2})\.(20\d\d)"

# «вступит в силу 1 марта» — сильный признак: берём любую дату в предложении;
# «повышает тарифы с января» — изменение с даты: берём только дату после предлога «с»
_STRONG = re.compile(r"вступ\w*\s+в\s+силу|вступит|начн[её]т\s+действовать|начнут\s+действовать|"
                     r"будет\s+действовать|будут\s+действовать|заработа\w*|станет\s+обязательн\w*", re.I)
_CHANGE = re.compile(r"ввод|введ|отмен|повыш|повыс|увелич|сниж|сократ|огранич|запрет|продл|индекс|ужесточ|"
                     r"расшир|обяза|тариф|пошлин|сбор|комисси|налог|ставк", re.I)
_DATE_ANY = re.compile(rf"(?:{_TEXT_DATE}|{_NUM_DATE})", re.I)
_DATE_FROM = re.compile(rf"\bс\s+(?:{_TEXT_DATE}|{_NUM_DATE}|{_MONTH_RE}(?:\s+(20\d\d))?|(20\d\d)\s+год)", re.I)


def _month(word: str) -> int:
    w = word.lower()
    return next(v for k, v in sorted(MONTHS.items(), key=lambda kv: -len(kv[0])) if w.startswith(k))


def _to_date(day, mon, year, base: date) -> Optional[date]:
    try:
        if year:
            return date(int(year), mon, day)
        cand = date(base.year, mon, day)
        return cand if cand >= base else date(base.year + 1, mon, day)
    except ValueError:
        return None


def _parse(g: tuple, base: date) -> Optional[date]:
    """Группы _DATE_ANY: (день, месяц-слово, год, день, месяц, год) и, для _DATE_FROM, ещё (месяц-слово, год, год)."""
    g = g + (None,) * (9 - len(g))
    if g[0]:
        return _to_date(int(g[0]), _month(g[1]), g[2], base)
    if g[3]:
        return _to_date(int(g[3]), int(g[4]), g[5], base)
    if g[6]:
        return _to_date(1, _month(g[6]), g[7], base)
    if g[8]:
        return _to_date(1, 1, g[8], base)
    return None


def effective_dates(text: str, published: Optional[str] = None) -> list[str]:
    """ISO-даты начала действия, упомянутые в тексте (до трёх, по возрастанию)."""
    if not text:
        return []
    try:
        base = datetime.fromisoformat(str(published)[:10]).date() if published else _utc_today()
    except ValueError:
        base = _utc_today()
    found = set()
    for sent in re.split(r"(?<=[.!?])\s+", text):
        hits = []
        if _STRONG.search(sent):
            hits += [_parse(m.groups(), base) for m in _DATE_ANY.finditer(sent)]
        if _STRONG.search(sent) or _CHANGE.search(sent):
            hits += [_parse(m.groups(), base) for m in _DATE_FROM.finditer(sent)]
        found |= {d.isoformat() for d in hits if d and base <= d and (d - base).days <= 730}
    return sorted(found)[:3]

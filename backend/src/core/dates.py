"""
Даты вступления в силу и начала действия из текста новости — гибрид (задача хаба #37).

Шаг 1 — правила: сильный признак («вступит в силу», «начнёт действовать») подтверждает любую
дату предложения; слабый («повышает тарифы с 1 января») оставляет кандидата неоднозначным.
Шаг 2 — семантика: неоднозначные кандидаты сверяются косинусным сходством предложения
с эталонами «норма начинает действовать с даты» на развёрнутой модели эмбеддингов
(rag/embeddings, локально, миллисекунды). Серая зона уходит на LLM-верификацию.
Шаг 3 — валидатор: календарная корректность, не раньше публикации, горизонт два года.
Шаг 4 — в календарь (event["effective_dates"]) попадают только подтверждённые;
неоднозначные лежат в event["dates_review"], пока фоновый агент (agent/date_checker.py)
не проверит их LLM. Если семантика не прогрета, а LLM недоступен — неоднозначные даты
в календарь не попадают: недостающие данные — не факты.

Год не указан — ближайшая такая дата после публикации.
"""

from __future__ import annotations

import os
import re
from datetime import date, datetime, timezone
from typing import Optional

MONTHS = {"январ": 1, "феврал": 2, "март": 3, "апрел": 4, "ма": 5, "июн": 6, "июл": 7, "август": 8,
          "сентябр": 9, "октябр": 10, "ноябр": 11, "декабр": 12}
_MONTH_RE = r"(январ[яе]|феврал[яе]|марта?|апрел[яе]|ма[яе]|июн[яе]|июл[яе]|августа?|сентябр[яе]|октябр[яе]|ноябр[яе]|декабр[яе])"
_TEXT_DATE = rf"(\d{{1,2}})\s+{_MONTH_RE}(?:\s+(20\d\d))?"
_NUM_DATE = r"(\d{1,2})\.(\d{1,2})\.(20\d\d)"

# «вступит в силу 1 марта» — сильный признак: берём любую дату в предложении;
# «повышает тарифы с января» — изменение с даты: кандидат неоднозначен, пока не подтверждён
_STRONG = re.compile(r"вступ\w*\s+в\s+силу|вступит|начн[её]т\s+действовать|начнут\s+действовать|"
                     r"будет\s+действовать|будут\s+действовать|заработа\w*|станет\s+обязательн\w*", re.I)
_CHANGE = re.compile(r"ввод|введ|отмен|повыш|повыс|увелич|сниж|сократ|огранич|запрет|продл|индекс|ужесточ|"
                     r"расшир|обяза|тариф|пошлин|сбор|комисси|налог|ставк", re.I)
_DATE_ANY = re.compile(rf"(?:{_TEXT_DATE}|{_NUM_DATE})", re.I)
_DATE_FROM = re.compile(rf"\bс\s+(?:{_TEXT_DATE}|{_NUM_DATE}|{_MONTH_RE}(?:\s+(20\d\d))?|(20\d\d)\s+год)", re.I)

# Пороги косинусного сходства (шаг 2). Калибровка на локальной light-модели (MiniLM-384d):
# целевые фразы 0.37–0.49, шум («данные за 1 марта», «заседание 1 марта») 0.19–0.41 — перекрытие,
# поэтому локально косинус решает только явные случаи, остальное проверяет LLM (серая зона).
# На развёрнутой bge-m3 (EMBED_MODEL=full, сервер) сходства выше — авто-решений больше.
SIM_HI = 0.60
SIM_LO = 0.20

_REFERENCE_PHRASES = (
    "Норма вступает в силу с этой даты",
    "Изменения начнут действовать с этой даты",
    "С этой даты вводится новый порядок, требования становятся обязательными",
    "Тарифы, ставки и требования применяются начиная с этой даты",
)
_ref_vecs: Optional[list[list[float]]] = None


def _utc_today() -> date:
    """Сегодня по UTC — единая конвенция меток проекта (см. core/periods.utc_now).

    Локальный хелпер вместо импорта periods: periods → events → dates — импорт создал бы цикл.
    """
    return datetime.now(timezone.utc).date()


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


def _sim_ready() -> bool:
    """Косинус доступен, только если модель эмбеддингов уже прогрета (семантика) — не грузим её в пути классификации."""
    if os.environ.get("QLEAP_DATE_SIM", "1") == "0":
        return False
    try:
        from . import semantic
        return semantic.mode() == "embeddings"
    except Exception:
        return False


def _cosine(sent: str) -> float:
    """Максимальное косинусное сходство предложения с эталонами начала действия."""
    global _ref_vecs
    from ..rag.embeddings import embed_texts
    if _ref_vecs is None:
        _ref_vecs = embed_texts(list(_REFERENCE_PHRASES), show_progress=False)
    vec = embed_texts([sent], show_progress=False)[0]
    return max(sum(a * b for a, b in zip(vec, ref)) for ref in _ref_vecs)


def extract_effective(text: str, published: Optional[str] = None) -> tuple[list[str], list[str]]:
    """(подтверждённые даты; неоднозначные — на LLM-верификацию). Каждая — до трёх, по возрастанию."""
    if not text:
        return [], []
    try:
        base = datetime.fromisoformat(str(published)[:10]).date() if published else _utc_today()
    except ValueError:
        base = _utc_today()
    sim_ready = _sim_ready()
    confirmed: set[date] = set()
    review: set[date] = set()
    for sent in re.split(r"(?<=[.!?])\s+", text):
        if not sent.strip():
            continue
        strong_hits = (d for d in (_parse(m.groups(), base) for m in _DATE_ANY.finditer(sent))
                       if d and base <= d and (d - base).days <= 730)
        from_hits = (d for d in (_parse(m.groups(), base) for m in _DATE_FROM.finditer(sent))
                     if d and base <= d and (d - base).days <= 730)
        if _STRONG.search(sent):
            confirmed |= set(strong_hits) | set(from_hits)  # сильный признак: даты предложения подтверждены
        elif _CHANGE.search(sent):
            candidates = set(from_hits)
            if not candidates:
                continue
            if not sim_ready:
                review |= candidates  # семантика не прогрета — решит LLM (или дата не попадёт в календарь)
                continue
            sim = _cosine(sent)
            if sim >= SIM_HI:
                confirmed |= candidates
            elif sim >= SIM_LO:
                review |= candidates  # серая зона — на LLM-верификацию
            # ниже SIM_LO — отклонено семантикой: в календарь не попадает
    return sorted(d.isoformat() for d in confirmed)[:3], sorted(d.isoformat() for d in review)[:3]


def effective_dates(text: str, published: Optional[str] = None) -> list[str]:
    """ISO-даты начала действия, упомянутые в тексте (до трёх, по возрастанию) — только подтверждённые."""
    return extract_effective(text, published)[0]

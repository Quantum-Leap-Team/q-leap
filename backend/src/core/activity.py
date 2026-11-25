"""Сопоставление тематики новости с названиями деятельности из профилей ОКВЭД."""

from __future__ import annotations

from collections import defaultdict
from functools import lru_cache

from .data import get_store
from .research import _tokens

_BOILERPLATE = frozenset(_tokens(
    "деятельность производство торговля оптовая розничная оказание предоставление услуги "
    "изделия продукция товары прочая прочие виды группировки назначение "
    "связанный специализированный неспециализированный различный другой "
    "включенный предприятия область основа отдельный преимущественно "
    "научный исследования разработка технический проведение"
))
_ANCHOR_DIVISIONS = 3
_TERM_WINDOW = 8


@lru_cache(maxsize=4096)
def _terms(text: str) -> tuple[str, ...]:
    return tuple(_tokens(text))


@lru_cache(maxsize=2048)
def _activity_terms(name: str) -> frozenset[str]:
    return frozenset(t for t in _terms(name) if len(t) >= 4 and t.isalpha()) - _BOILERPLATE


@lru_cache(maxsize=1)
def _catalog() -> tuple[dict[str, int], dict[str, list[tuple[str, frozenset[str]]]]]:
    """Считаем распространённость термина по классам ОКВЭД без веса от числа компаний."""
    divisions = defaultdict(set)
    activities = defaultdict(list)
    profiles = get_store().profiles[["MAINOKVED_CODE", "MAINOKVED_NAME"]].dropna().drop_duplicates()
    for code, name in profiles.itertuples(index=False, name=None):
        division = code[:2]
        terms = _activity_terms(name)
        activities[division].append((code, terms))
        for term in terms:
            divisions[term].add(division)
    return {term: len(codes) for term, codes in divisions.items()}, dict(activities)


@lru_cache(maxsize=2048)
def _profile_signature(name: str, code: str) -> tuple[frozenset[str], tuple[frozenset[str], ...]]:
    terms = _activity_terms(name)
    breadth, activities = _catalog()
    anchors = frozenset(t for t in terms if breadth.get(t, 0) <= _ANCHOR_DIVISIONS)
    alternatives = tuple(
        other_terms for other_code, other_terms in activities.get(code[:2], ())
        if not (code.startswith(other_code) or other_code.startswith(code)) and other_terms & anchors
    )
    return anchors, alternatives


def _contains_subject(tokens: tuple[str, ...], terms: frozenset[str], anchors: frozenset[str]) -> bool:
    for position, term in enumerate(tokens):
        if term not in anchors:
            continue
        window = set(tokens[max(0, position - _TERM_WINDOW):position + _TERM_WINDOW + 1])
        if len(terms & window) >= 2:
            return True
    return False


def matches_activity_name(
    name: str | None, code: str | None, title: str, lead: str, *, title_context: bool, lead_context: bool
) -> bool:
    """Узкий термин и второй термин профиля должны описывать одну тему.

    Для одиночного совпадения требуется отдельный деловой сигнал. Лид
    уточняет заголовок, когда в обоих есть один и тот же узкий термин.
    """
    if not name:
        return False
    terms = _activity_terms(name)
    title_tokens = _terms(title)
    title_terms = terms.intersection(title_tokens)
    if not title_terms:
        return False
    anchors, alternatives = _profile_signature(name, str(code or ""))
    anchors = anchors & title_terms
    if not anchors:
        return False
    lead_tokens = _terms(lead)
    shared = anchors.intersection(lead_tokens)
    focus = set(title_tokens + lead_tokens) if shared else set(title_tokens)
    matched = terms & focus
    # «Сбор опасных отходов» относится к другой деятельности, чем «сбор неопасных».
    if any(matched < (alternative & focus) for alternative in alternatives):
        return False
    if _contains_subject(title_tokens, terms, anchors):
        return True
    if shared and _contains_subject(lead_tokens, terms, shared):
        return True
    # Для единственного термина в длинном профиле нужны повтор в лиде и отдельное подтверждение.
    return bool((shared or len(terms) == 1) and (title_context or (lead_context and shared)))

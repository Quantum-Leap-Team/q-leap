"""Сопоставление тематики новости с названиями деятельности из профилей ОКВЭД."""

from __future__ import annotations

from collections import defaultdict
from functools import lru_cache
import re
from threading import RLock

from .data import get_store
from .tokenizer import _tokens

_BOILERPLATE = frozenset(_tokens(
    "деятельность производство торговля оптовая розничная оказание предоставление услуги "
    "изделия продукция товары прочая прочие виды группировки назначение "
    "связанный специализированный неспециализированный различный другой "
    "включенный предприятия область основа отдельный преимущественно "
    "научный исследования разработка технический проведение выращивание добыча переработка"
))
_ANCHOR_DIVISIONS = 3
_TERM_WINDOW = 8
_SHORT_ACTIVITY_TERMS = {
    "ит", "сми", "жкх", "гэс", "аэс", "тэц", "лэп", "пвх",
    "апк", "нпз", "спг", "гок", "ржд", "жд", "вэд", "мкд", "цфа", "азс",
    "газ", "лес", "руд", "руда", "суд", "судно", "чай", "рис", "мех", "мясо", "рыба", "вода", "сыр", "соя", "дом",
}
_PAREN_EXCL_RE = re.compile(r"\(\s*(?:кроме|за\s+исключением)[^)]*\)", re.IGNORECASE)
_TAIL_EXCL_RE = re.compile(
    r"(?:,\s*|\s+)(?:кроме|за\s+исключением)\b[^;.]*|,\s*не\s+включен\w*\s+в\s+друг\w*\s+группиров\w*",
    re.IGNORECASE,
)
_CATALOG_LOCK = RLock()
_catalog_profiles = None
_catalog_data = None


def _clean_okved(name: str) -> str:
    return _TAIL_EXCL_RE.sub("", _PAREN_EXCL_RE.sub(" ", name or "")).strip()


@lru_cache(maxsize=4096)
def _terms(text: str) -> tuple[str, ...]:
    return tuple(_tokens(text))


@lru_cache(maxsize=2048)
def _activity_terms(name: str) -> frozenset[str]:
    clean = _clean_okved(name)
    return frozenset(t for t in _terms(clean) if t.isalpha() and (len(t) >= 4 or t in _SHORT_ACTIVITY_TERMS)) - _BOILERPLATE


def _build_catalog(profiles) -> tuple[dict[str, int], dict[str, set[tuple[str, frozenset[str]]]]]:
    """Считаем распространённость термина по классам ОКВЭД без веса от числа компаний."""
    divisions = defaultdict(set)
    activities = defaultdict(set)
    rows = profiles[["MAINOKVED_CODE", "MAINOKVED_NAME"]].dropna().drop_duplicates()
    for raw_code, name in rows.itertuples(index=False, name=None):
        code = _normalize_code(raw_code)
        if not code or not isinstance(name, str):
            continue
        division = code[:2]
        terms = _activity_terms(name)
        activities[division].add((code, terms))
        for term in terms:
            divisions[term].add(division)
    return {term: len(codes) for term, codes in divisions.items()}, dict(activities)


def _normalize_code(value: object) -> str:
    code = str(value).strip()
    if not re.fullmatch(r"\d{1,2}(?:\.\d+)*", code):
        return ""
    division, dot, rest = code.partition(".")
    return division.zfill(2) + (dot + rest if rest and rest != "0" else "")


def _catalog():
    global _catalog_profiles, _catalog_data
    profiles = get_store().profiles
    if profiles is not _catalog_profiles:
        _catalog_data = _build_catalog(profiles)
        _catalog_profiles = profiles
        _profile_signature.cache_clear()
    return _catalog_data


@lru_cache(maxsize=2048)
def _profile_signature(name: str, code: str) -> tuple[frozenset[str], tuple[frozenset[str], ...]]:
    terms = _activity_terms(name)
    breadth, activities = _catalog()
    anchors = frozenset(t for t in terms if breadth.get(t, 0) <= _ANCHOR_DIVISIONS)
    alternatives = tuple(dict.fromkeys(
        other_terms for other_code, other_terms in activities.get(code[:2], ())
        if not (code.startswith(other_code) or other_code.startswith(code)) and other_terms & anchors
    ))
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
    title_context и lead_context означают наличие делового действия или
    фактора в соответствующей части новости по результатам классификации.
    """
    if not name:
        return False
    terms = _activity_terms(name)
    title_tokens = _terms(title)
    title_terms = terms.intersection(title_tokens)
    if not title_terms:
        return False
    with _CATALOG_LOCK:
        _catalog()  # сбрасывает подписи до чтения их кеша при замене профилей
        anchors, alternatives = _profile_signature(name, _normalize_code(code))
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
    if any(_contains_subject(_terms(part), terms, anchors) for part in re.split(r"[!?;]|\.\s+(?=[А-ЯA-Z])", title)):
        return True
    if shared and any(_contains_subject(_terms(part), terms, shared) for part in re.split(r"[!?;]|\.\s+(?=[А-ЯA-Z])", lead)):
        return True
    # Для единственного термина в длинном профиле нужны повтор в лиде и отдельное подтверждение.
    return bool((shared or len(terms) == 1) and (title_context or (lead_context and shared)))

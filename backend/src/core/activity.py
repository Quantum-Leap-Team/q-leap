"""Сопоставление тематики новости с названиями деятельности из профилей ОКВЭД.

Правила сопоставления:
  1. Отрицательные хвосты ОКВЭД («кроме …», «за исключением …», «не включенные в …»)
     отрезаются до извлечения терминов профиля, чтобы исключённые виды деятельности не давали ложных матчей.
  2. Поддерживаются важные 3-буквенные отраслевые корни и аббревиатуры (газ, лес, руд, суд, чай, рис, мех,
     апк, нпз, спг, гок, ржд, вэд, мкд, цфа, азс, дмс, омс и др.).
  3. При расчёте широты термина (breadth) и IDF-веса торговые разделы 45/46/47 не «размывают» отраслевые якоря
     товаров из разделов 01–35 (почти любой производимый товар дублируется в оптовой и розничной торговле).
  4. Поддерживаются как сильные одиночные якоря по IDF-весу в каталоге ОКВЭД, так и устойчивые отраслевые
     биграммы («минеральные удобрения», «бытовая техника», «медицинские изделия», «грузовой транспорт»).
"""

from __future__ import annotations

from collections import defaultdict
from functools import lru_cache
import math
import re
from threading import RLock

from .data import get_store
from .tokenizer import _tokens

_BOILERPLATE = frozenset(_tokens(
    "деятельность производство торговля оптовая розничная оказание предоставление услуги "
    "изделия продукция товары прочая прочие виды группировки назначение "
    "связанный специализированный неспециализированный различный другой "
    "включенный предприятия область основа отдельный преимущественно "
    "научный исследования разработка технический проведение работы средство объект "
    "выращивание добыча переработка сбор обработка подготовка хранение"
))
_TRADE_DIVISIONS = frozenset({"45", "46", "47"})
_ANCHOR_DIVISIONS = 3
_TERM_WINDOW = 8
_BIGRAM_WINDOW = 4

# Отраслевые аббревиатуры и значимые 3-буквенные корни (чтобы «газ», «лес», «руд», «рис», «апк», «нпз» не терялись)
_SHORT_ACTIVITY_TERMS = frozenset({
    # Аббревиатуры
    "ит", "сми", "жкх", "гэс", "аэс", "тэц", "лэп", "пвх",
    "апк", "нпз", "спг", "гок", "ржд", "жд", "вэд", "бад", "мкд", "дмс", "омс", "цфа", "азс", "сто",
    "квт", "мвт", "гкал", "тбо", "тко", "жби", "лкм", "гсм", "cbm", "b2b", "b2c", "it", "web",
    # 3-буквенные корни русского языка (после стемминга)
    "газ", "лес", "руд", "суд", "чай", "ча", "рис", "мех", "мяс", "рыб", "вод", "лен", "льн", "мед",
    "пух", "сыр", "соя", "со", "соль", "сол", "лук", "мак", "хмел", "торф", "кокс", "гипс", "мел",
    "цинк", "медн", "олов", "свинц", "шины", "шин", "тар", "обув", "яхт", "барж", "жил", "дом",
})

# Отрицательные оговорки в названиях ОКВЭД: скобочные «(кроме риса)» и хвосты «..., кроме племенных животных»
_OKVED_PAREN_EXCLUSION_RE = re.compile(r"\(\s*(?:кроме|за\s+исключением)[^)]*\)", re.IGNORECASE)
_OKVED_EXCLUSION_RE = re.compile(
    r"(?:,\s*|\s+)(?:кроме|за\s+исключением)\b[^;.]*|,\s*не\s+включен\w*\s+в\s+друг\w*\s+группиров\w*",
    re.IGNORECASE,
)

_CATALOG_LOCK = RLock()
_catalog_profiles = None
_catalog_data = None


def strip_okved_exclusions(name: str) -> str:
    """Убирает из формулировки ОКВЭД исключённые виды деятельности («(кроме риса)», «, кроме …»)."""
    without_parens = _OKVED_PAREN_EXCLUSION_RE.sub(" ", name or "")
    return re.sub(r"\s+", " ", _OKVED_EXCLUSION_RE.sub("", without_parens)).strip(" ,;")


@lru_cache(maxsize=4096)
def _terms(text: str) -> tuple[str, ...]:
    return tuple(_tokens(text, expand=True))


@lru_cache(maxsize=4096)
def _pos_terms(text: str) -> tuple[str, ...]:
    """Позиционные основы без раздувания списка синонимами — для точной проверки биграмм и окна."""
    return tuple(_tokens(text, expand=False))


def _is_valid_activity_term(t: str) -> bool:
    if not t or t in _BOILERPLATE:
        return False
    if t in _SHORT_ACTIVITY_TERMS:
        return True
    return t.isalpha() and len(t) >= 4


@lru_cache(maxsize=2048)
def _activity_terms(name: str) -> frozenset[str]:
    clean = strip_okved_exclusions(name)
    return frozenset(t for t in _terms(clean) if _is_valid_activity_term(t))


@lru_cache(maxsize=2048)
def _activity_bigrams(name: str) -> frozenset[tuple[str, str]]:
    """Упорядоченные и неупорядоченные соседние содержательные пары из названия ОКВЭД."""
    clean = strip_okved_exclusions(name)
    seq = [t for t in _pos_terms(clean) if _is_valid_activity_term(t)]
    pairs: set[tuple[str, str]] = set()
    for i in range(len(seq) - 1):
        a, b = seq[i], seq[i + 1]
        if a != b:
            pairs.add((a, b) if a < b else (b, a))
    return frozenset(pairs)


def _effective_breadth(divs: set[str]) -> int:
    """Торговые разделы 45/46/47 не размывают специфичность производственного/отраслевого термина."""
    non_trade = divs - _TRADE_DIVISIONS
    if non_trade:
        return len(non_trade)
    return len(divs)


def _build_catalog(profiles) -> tuple[dict[str, int], dict[str, float], dict[str, set[tuple[str, frozenset[str]]]]]:
    """Считаем эффективную распространённость, IDF термина по справочнику ОКВЭД и соседние коды внутри раздела."""
    divisions: dict[str, set[str]] = defaultdict(set)
    doc_freq: dict[str, int] = defaultdict(int)
    activities: dict[str, set[tuple[str, frozenset[str]]]] = defaultdict(set)

    rows = profiles[["MAINOKVED_CODE", "MAINOKVED_NAME"]].dropna().drop_duplicates()
    total_docs = 0
    for raw_code, name in rows.itertuples(index=False, name=None):
        code = _normalize_code(raw_code)
        if not code or not isinstance(name, str):
            continue
        total_docs += 1
        division = code[:2]
        terms = _activity_terms(name)
        activities[division].add((code, terms))
        for term in terms:
            divisions[term].add(division)
            doc_freq[term] += 1

    n_docs = max(total_docs, 1)
    breadth = {term: _effective_breadth(codes) for term, codes in divisions.items()}
    idf = {term: math.log(1.0 + n_docs / (1.0 + df)) for term, df in doc_freq.items()}
    return breadth, idf, dict(activities)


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
def _profile_signature(name: str, code: str) -> tuple[frozenset[str], dict[str, float], tuple[frozenset[str], ...]]:
    terms = _activity_terms(name)
    breadth, idf, activities = _catalog()
    default_idf = math.log(1.0 + 500.0 / 2.0)  # новый профиль вне справочника считается редким
    weights = {t: idf.get(t, default_idf) for t in terms}

    # Якоря: либо узкая отраслевая распространённость (<= 3 неторговых разделов), либо высокий IDF (>= 3.4)
    anchors = frozenset(
        t for t in terms
        if breadth.get(t, 0) <= _ANCHOR_DIVISIONS or weights[t] >= 3.4
    )
    # Если профиль состоит только из среднечастотных слов («компьютерное программное обеспечение»,
    # «автомобильный грузовой транспорт»), берём самый информативный по IDF термин (при IDF >= 2.4) как мягкий якорь,
    # но для него потребуется подтверждение вторым термином или биграммой.
    if not anchors and len(terms) >= 2:
        top_term = max(terms, key=lambda t: weights[t])
        if weights[top_term] >= 2.4:
            anchors = frozenset({top_term})

    alternatives = tuple(dict.fromkeys(
        other_terms for other_code, other_terms in activities.get(code[:2], ())
        if not (code.startswith(other_code) or other_code.startswith(code)) and other_terms & anchors
    ))
    return anchors, weights, alternatives


def _contains_subject(
    clause: str,
    terms: frozenset[str],
    anchors: frozenset[str],
    bigrams: frozenset[tuple[str, str]],
    weights: dict[str, float],
) -> bool:
    # 1. Проверка устойчивой биграммы профиля в узком окне (<= 4 позиционных слов):
    # например «минеральные удобрения», «медицинские инструменты», «программное обеспечение»
    if bigrams:
        pos = _pos_terms(clause)
        for i, first in enumerate(pos):
            if first not in terms:
                continue
            for second in pos[i + 1: i + 1 + _BIGRAM_WINDOW]:
                if second not in terms or second == first:
                    continue
                pair = (first, second) if first < second else (second, first)
                if pair in bigrams and (weights.get(first, 0.0) + weights.get(second, 0.0)) >= 4.8:
                    return True

    # 2. Проверка якорного термина + второго термина профиля в окне _TERM_WINDOW с достаточным суммарным IDF
    tokens = _terms(clause)
    for position, term in enumerate(tokens):
        if term not in anchors:
            continue
        window = set(tokens[max(0, position - _TERM_WINDOW): position + _TERM_WINDOW + 1])
        hit = terms & window
        if len(hit) >= 2 and sum(weights.get(x, 2.5) for x in hit) >= 5.0:
            return True
    return False


def matches_activity_name(
    name: str | None, code: str | None, title: str, lead: str, *, title_context: bool, lead_context: bool
) -> bool:
    """Узкий термин (или устойчивая биграмма с высоким IDF) и второй термин профиля должны описывать одну тему.

    Для одиночного совпадения требуется отдельный деловой сигнал и достаточная специфичность якоря.
    Отрицательные оговорки ОКВЭД («кроме …») исключаются заранее.
    """
    if not name:
        return False
    terms = _activity_terms(name)
    if not terms:
        return False
    title_tokens = _terms(title)
    title_terms = terms.intersection(title_tokens)
    if not title_terms:
        return False

    norm_code = _normalize_code(code)
    with _CATALOG_LOCK:
        breadth, _, _ = _catalog()  # сбрасывает подписи до чтения их кеша при замене профилей
        anchors, weights, alternatives = _profile_signature(name, norm_code)

    bigrams = _activity_bigrams(name)
    hit_anchors = anchors & title_terms

    # Если в заголовке нет прямого якоря, допускаем только точную высокоспецифичную биграмму профиля в заголовке
    if not hit_anchors:
        if not bigrams:
            return False
        if not any(
            _contains_subject(part, terms, terms, bigrams, weights)
            for part in re.split(r"[!?;]|\.\s+(?=[А-ЯA-Z])", title)
        ):
            return False
        hit_anchors = title_terms

    lead_tokens = _terms(lead)
    shared = hit_anchors.intersection(lead_tokens)
    focus = set(title_tokens + lead_tokens) if shared else set(title_tokens)
    matched = terms & focus
    # «Сбор опасных отходов» относится к другой деятельности, чем «сбор неопасных».
    if any(matched < (alternative & focus) for alternative in alternatives):
        return False

    if any(
        _contains_subject(part, terms, hit_anchors, bigrams, weights)
        for part in re.split(r"[!?;]|\.\s+(?=[А-ЯA-Z])", title)
    ):
        return True
    if shared and any(
        _contains_subject(part, terms, shared, bigrams, weights)
        for part in re.split(r"[!?;]|\.\s+(?=[А-ЯA-Z])", lead)
    ):
        return True

    # Для одиночного термина в длинном профиле нужны узкий якорь (breadth <= 3), повтор в лиде и деловой сигнал.
    strict_single = any(breadth.get(a, 0) <= _ANCHOR_DIVISIONS for a in hit_anchors)
    return bool(strict_single and (shared or len(terms) == 1) and (title_context or (lead_context and shared)))

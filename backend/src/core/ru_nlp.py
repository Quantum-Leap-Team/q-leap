"""Русская морфология (pymorphy3 OpenCorpora) и извлечение сущностей СМИ (Natasha / Slovnet NER).

Оба инструмента работают на 100% локально/оффлайн без сетевых запросов:
  * pymorphy3 — словарная лемматизация русских словоформ (~50 тыс. слов/с на CPU, с LRU-кешем);
  * natasha (NewsEmbedding + NewsNERTagger + razdel Segmenter) — выделение организаций (ORG),
    локаций (LOC: страны и регионы РФ) и персон (PER) со скоростью ~1 мс на новость.
"""

from __future__ import annotations

from functools import lru_cache
import logging
import re
import threading
from typing import Iterable
import warnings

logger = logging.getLogger("qleap.core.ru_nlp")

_MORPH_LOCK = threading.Lock()
_NER_LOCK = threading.Lock()
_morph = None
_ner_bundle = None

_CYRILLIC_RE = re.compile(r"^[а-яё]+(?:-[а-яё]+)*$")
_WORD_RE = re.compile(r"[а-яёa-z0-9]+(?:-[а-яёa-z0-9]+)*", re.IGNORECASE)

# Организационно-правовые формы и общие служебные слова, которые не несут имени собственного организации
_ORG_LEGAL_STOP = frozenset({
    "пао", "оао", "зао", "ооо", "ао", "нао", "гуп", "муп", "фгуп", "нко", "ано",
    "компания", "группа", "холдинг", "корпорация", "предприятие", "завод", "комбинат",
    "министерство", "федеральный", "служба", "агентство", "департамент", "комитет",
    "россия", "российский", "рф",
})

# Крупнейшие медиа-источники, чтобы ссылка на СМИ («сообщает РБК / Интерфакс / ТАСС») не считалась бизнес-субъектом
_MEDIA_ORGS = frozenset({
    "рбк", "тасс", "интерфакс", "риа новость", "коммерсантъ", "ведомость", "известие",
    "лента.ру", "газета.ру", "прайм", "форбс", "forbes", "reuters", "bloomberg", "ft",
})

# Разговорные синонимы, столицы и сокращения регионов РФ -> точное значение REGION из company_profiles.parquet
REGION_COLLOQUIAL: dict[str, str] = {
    "башкирия": "Башкортостан (Республика)",
    "уфа": "Башкортостан (Республика)",
    "татарстан": "Республика Татарстан",
    "казань": "Республика Татарстан",
    "якутия": "Саха (Республика) (Якутия)",
    "якутск": "Саха (Республика) (Якутия)",
    "кузбасс": "Кемеровская область",
    "кемерово": "Кемеровская область",
    "кубань": "Краснодарский край",
    "краснодар": "Краснодарский край",
    "сочи": "Краснодарский край",
    "сириус": "Федеральная территория «Сириус»",
    "приморье": "Приморский край",
    "владивосток": "Приморский край",
    "забайкалье": "Забайкальский край",
    "чита": "Забайкальский край",
    "камчатка": "Камчатский край",
    "сахалин": "Сахалинская область",
    "крым": "Республика Крым",
    "симферополь": "Республика Крым",
    "петербург": "Санкт-Петербург",
    "санкт-петербург": "Санкт-Петербург",
    "спб": "Санкт-Петербург",
    "ленинградский": "Ленинградская область",
    "подмосковье": "Московская область",
    "екатеринбург": "Свердловская область",
    "новосибирск": "Новосибирская область",
    "челябинск": "Челябинская область",
    "нижний новгород": "Нижегородская область",
    "ростов-на-дону": "Ростовская область",
    "самара": "Самарская область",
    "тольятти": "Самарская область",
    "красноярск": "Красноярский край",
    "пермь": "Пермский край",
    "воронеж": "Воронежская область",
    "волгоград": "Волгоградская область",
    "саратов": "Саратовская область",
    "тюмень": "Тюменская область",
    "иркутск": "Иркутская область",
    "барнаул": "Алтайский край",
    "хабаровск": "Хабаровский край",
    "удмуртия": "Удмуртская Республика",
    "ижевск": "Удмуртская Республика",
    "чувашия": "Чувашская Республика-Чувашия",
    "чебоксары": "Чувашская Республика-Чувашия",
    "чечня": "Чеченская Республика",
    "грозный": "Чеченская Республика",
    "дагестан": "Дагестан (Республика)",
    "махачкала": "Дагестан (Республика)",
    "бурятия": "Бурятия (Республика)",
    "улан-удэ": "Бурятия (Республика)",
    "карелия": "Карелия (Республика)",
    "петрозаводск": "Карелия (Республика)",
    "коми": "Коми (Республика)",
    "сыктывкар": "Коми (Республика)",
    "мордовия": "Мордовия (Республика)",
    "калмыкия": "Калмыкия (Республика)",
    "тува": "Тыва (Республика)",
    "тыва": "Тыва (Республика)",
    "хакасия": "Хакасия (Республика)",
    "адыгея": "Адыгея (Республика) (Адыгея)",
    "осетия": "Северная Осетия-Алания (Республика)",
    "алания": "Северная Осетия-Алания (Республика)",
    "марий эл": "Марий Эл (Республика)",
    "днр": "Донецкая Народная Республика",
    "донецк": "Донецкая Народная Республика",
    "лнр": "Луганская Народная Республика",
    "луганск": "Луганская Народная Республика",
}

# Леммы стран ВЭД для точного сопоставления LOC-сущностей Natasha с TRADE_COUNTRIES
COUNTRY_LEMMAS: dict[str, str] = {
    "китай": "Китай",
    "кнр": "Китай",
    "пекин": "Китай",
    "шанхай": "Китай",
    "гонконг": "Гонконг",
    "турция": "Турция",
    "анкара": "Турция",
    "стамбул": "Турция",
    "казахстан": "Казахстан",
    "астана": "Казахстан",
    "алматы": "Казахстан",
    "беларусь": "Беларусь",
    "белоруссия": "Беларусь",
    "минск": "Беларусь",
    "оаэ": "ОАЭ",
    "эмират": "ОАЭ",
    "дубай": "ОАЭ",
    "абу-даби": "ОАЭ",
    "индия": "Индия",
    "дели": "Индия",
    "нью-дели": "Индия",
    "индонезия": "Индонезия",
    "джакарта": "Индонезия",
    "узбекистан": "Узбекистан",
    "ташкент": "Узбекистан",
    "азербайджан": "Азербайджан",
    "баку": "Азербайджан",
    "сша": "США",
    "вашингтон": "США",
    "соединенный штат": "США",
    "канада": "Канада",
    "франция": "Франция",
    "париж": "Франция",
    "германия": "Германия",
    "берлин": "Германия",
    "литва": "Литва",
    "вильнюс": "Литва",
    "польша": "Польша",
    "варшава": "Польша",
    "италия": "Италия",
    "рим": "Италия",
    "евросоюз": "Европа",
    "ес": "Европа",
    "европа": "Европа",
    "брюссель": "Европа",
}

_REGION_ADMIN_WORDS = frozenset({
    "область", "край", "республика", "автономный", "округ", "город",
    "народный", "федеральный", "территория",
})


def _get_morph():
    global _morph
    if _morph is not None:
        return _morph
    with _MORPH_LOCK:
        if _morph is None:
            try:
                import pymorphy3
                _morph = pymorphy3.MorphAnalyzer()
            except Exception as exc:
                logger.warning("pymorphy3 недоступен, используется упрощённая нормализация: %s", exc)
                _morph = False
        return _morph


def _get_ner():
    global _ner_bundle
    if _ner_bundle is not None:
        return _ner_bundle
    with _NER_LOCK:
        if _ner_bundle is None:
            try:
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore", RuntimeWarning)
                    from natasha import Doc, NewsEmbedding, NewsNERTagger, Segmenter
                    emb = NewsEmbedding()
                    tagger = NewsNERTagger(emb)
                _ner_bundle = (Segmenter(), tagger, Doc)
            except Exception as exc:
                logger.warning("Natasha NER недоступна: %s", exc)
                _ner_bundle = False
        return _ner_bundle


@lru_cache(maxsize=65536)
def lemmatize_word(word: str) -> str:
    """Словарная лемма русского слова через pymorphy3 (ё -> е, регистр нижний)."""
    w = (word or "").strip().lower().replace("ё", "е")
    if len(w) <= 2 or not _CYRILLIC_RE.match(w):
        return w
    morph = _get_morph()
    if not morph:
        return w
    if "-" in w:
        return "-".join(morph.parse(part)[0].normal_form.replace("ё", "е") for part in w.split("-") if part)
    return morph.parse(w)[0].normal_form.replace("ё", "е")


def lemmatize_phrase(text: str) -> str:
    toks = _WORD_RE.findall((text or "").lower().replace("ё", "е"))
    return " ".join(lemmatize_word(t) for t in toks if t)


def canonical_org(raw: str) -> str:
    """Каноническое имя организации для сравнения («ПАО «Северсталь»» -> «северсталь»)."""
    toks = [lemmatize_word(t) for t in _WORD_RE.findall((raw or "").lower().replace("ё", "е"))]
    core = [t for t in toks if len(t) >= 2 and t not in _ORG_LEGAL_STOP]
    res = " ".join(core if core else toks).strip()
    if res in _MEDIA_ORGS or len(res) < 2:
        return ""
    return res


@lru_cache(maxsize=4096)
def extract_entities(text: str) -> dict[str, tuple[str, ...]]:
    """Извлекает сущности Natasha NER из текста новости:
    orgs (канонические названия компаний/ведомств), locs (леммы локаций), raw_orgs (как в тексте)."""
    snippet = (text or "").strip()[:1200]
    if not snippet:
        return {"orgs": (), "raw_orgs": (), "locs": ()}
    bundle = _get_ner()
    if not bundle:
        return {"orgs": (), "raw_orgs": (), "locs": ()}
    segmenter, tagger, doc_cls = bundle
    doc = doc_cls(snippet)
    doc.segment(segmenter)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        doc.tag_ner(tagger)

    orgs: list[str] = []
    raw_orgs: list[str] = []
    locs: list[str] = []
    for span in doc.spans:
        raw_span = re.sub(r"[«»\"'()]", " ", span.text)
        raw_span = re.sub(r"\s+", " ", raw_span).strip(" ,.;:-")
        if not raw_span:
            continue
        if span.type == "ORG":
            canon = canonical_org(raw_span)
            if canon and canon not in orgs:
                orgs.append(canon)
                raw_orgs.append(raw_span)
        elif span.type == "LOC":
            loc_lemma = lemmatize_phrase(raw_span)
            if loc_lemma and loc_lemma not in locs:
                locs.append(loc_lemma)
    return {
        "orgs": tuple(orgs[:10]),
        "raw_orgs": tuple(raw_orgs[:10]),
        "locs": tuple(locs[:12]),
    }


@lru_cache(maxsize=256)
def _region_signature(reg: str) -> frozenset[str]:
    toks = {lemmatize_word(w) for w in _WORD_RE.findall(reg.lower().replace("ё", "е")) if len(w) >= 3}
    return frozenset(toks - _REGION_ADMIN_WORDS)


@lru_cache(maxsize=16)
def _build_region_index(regions_tuple: tuple[str, ...]) -> tuple[tuple[frozenset[str], str], ...]:
    items: list[tuple[frozenset[str], str]] = []
    for reg in regions_tuple:
        if not reg:
            continue
        sig = _region_signature(reg)
        if sig:
            items.append((sig, reg))
    # Более специфичные составные названия («Московская область» vs «Москва») идут с точными леммами
    items.sort(key=lambda item: -len(item[0]))
    return tuple(items)


def resolve_regions_and_countries(
    text: str,
    focus_text: str,
    known_regions: Iterable[str],
) -> tuple[list[str], list[str], list[str]]:
    """Находит регионы РФ (из списка профилей) и страны ВЭД по Natasha LOC-сущностям + леммам pymorphy3.

    Возвращает (found_regions, ner_countries_all, ner_countries_focus).
    """
    reg_tuple = tuple(r for r in known_regions if r)
    reg_set = set(reg_tuple)
    reg_index = _build_region_index(reg_tuple)

    ent_all = extract_entities(text)
    ent_focus = extract_entities(focus_text)

    found_regions: list[str] = []
    all_lemmas = set(lemmatize_phrase(text).split())

    # 1. Разрешение LOC-спанов Natasha в регионы и страны
    ner_countries_all: list[str] = []
    ner_countries_focus: list[str] = []

    for loc in ent_all["locs"]:
        loc_words = frozenset(loc.split()) - _REGION_ADMIN_WORDS
        # Страны
        cname = COUNTRY_LEMMAS.get(loc)
        if not cname:
            for w in loc.split():
                if w in COUNTRY_LEMMAS:
                    cname = COUNTRY_LEMMAS[w]
                    break
        if cname and cname not in ner_countries_all:
            ner_countries_all.append(cname)

        # Разговорные названия и столицы регионов («в Кузбассе», «под Екатеринбургом», «в Казани»)
        mapped_reg = REGION_COLLOQUIAL.get(loc)
        if not mapped_reg:
            for w in loc.split():
                if w in REGION_COLLOQUIAL:
                    mapped_reg = REGION_COLLOQUIAL[w]
                    break
        if mapped_reg and mapped_reg in reg_set and mapped_reg not in found_regions:
            found_regions.append(mapped_reg)

        # Прямое совпадение сигнатуры лемм региона («Республика Татарстан», «Московская область»)
        if loc_words:
            for sig, reg in reg_index:
                if sig <= loc_words and reg not in found_regions:
                    # Не путать «Москва» и «Московская область»
                    if reg == "Москва" and "московский" in loc.split():
                        continue
                    found_regions.append(reg)

    for loc in ent_focus["locs"]:
        cname = COUNTRY_LEMMAS.get(loc)
        if not cname:
            for w in loc.split():
                if w in COUNTRY_LEMMAS:
                    cname = COUNTRY_LEMMAS[w]
                    break
        if cname and cname not in ner_countries_focus:
            ner_countries_focus.append(cname)

    # 2. Страховочный проход по леммам текста для регионов в косвенных падежах, если Natasha не выделила спан
    for sig, reg in reg_index:
        if reg not in found_regions and sig <= all_lemmas:
            if reg == "Москва" and "московский" in all_lemmas and "москва" not in all_lemmas:
                continue
            found_regions.append(reg)

    return found_regions, ner_countries_all, ner_countries_focus

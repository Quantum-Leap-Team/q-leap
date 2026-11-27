"""
Классификация новостей и извлечение ключевой информации (п.2 задачи кейса).

Для каждой новости строится «карточка события» (EventCard):
  * факторы влияния с направлением (−1…+1) и силой — через каналы taxonomy.py;
  * затронутые отрасли (разделы ОКВЭД) и регионы;
  * ключевые факты и числа (для проверки цифр в ответе агента);
  * ничего не отбрасывается: значимость для компании определяет ранжирование (ranking.py).

Правила работают мгновенно и бесплатно на любой новой новости, поэтому
лента устойчиво строится на ранее не показанных событиях (критерий 05).
При открытии карточки агент может уточнить классификацию через LLM
(см. agent/tools.py → analyze_event).
"""

from __future__ import annotations

import hashlib
import html
import re
from datetime import datetime
from functools import lru_cache
from typing import Iterable, Optional

from .dates import extract_effective
from .ru_nlp import extract_entities, resolve_regions_and_countries
from .taxonomy import FACTOR_PATTERNS, FACTORS, OKVED_KEYWORDS, SECTION_KEYWORDS, TRADE_COUNTRIES

UP = r"повыс|повышени|(?<![а-яё])рост|вырос|растут|растёт|увелич|подорож|ужесточ|ускор|расшир|введ|ввод|продл|максимум|превыс|подскоч|взлет|взлёт"
DOWN = r"сниз|снижен|упал|упад|падени|подешевеют|сократ|замедл|подешев|смягч|отмен|обнул|льгот|(?<!как )минимум|охлажд|дезинфляц|ослабл\w* санкц|сняти"
HOLD = r"сохранил|сохранить|оставил|оставить|без изменени|пауз|неизменн"

NUM_RE = re.compile(
    r"[-+−]?\d+(?:[.,]\d+)?\s?(?:%|п\.\s?п\.|б\.\s?п\.|млрд|млн|трлн|тыс\.?|руб|₽|\$|долл|евро|юан)",
    re.IGNORECASE,
)
BUSINESS_ACTION = re.compile(
    r"регулиров|законопроект|правил\w*|стандарт\w*|требовани|пошлин|сбор\w*|санкц|"
    r"(?:^|\W)(?:цен[аыуе]|стоимост|тариф|спрос|дефицит|продаж|поставк|логист|контракт|"
    r"локализ|производств|инвестиц|запуск|закрыт|банкрот|расшир|откры|мощност|ассортимент)\w*",
    re.IGNORECASE,
)
_ACTIVITY_QUANTITY = re.compile(
    r"\b\d+(?:[.,]\d+)?\s*(?:%|(?:тыс\.?|млн|млрд|трлн)?\s*(?:₽|\$|руб\b|рубл\w*|долл\w*|евро|юан\w*))",
    re.IGNORECASE,
)
FOREIGN_RATE = re.compile(
    r"\b(?:ФРС|ЕЦБ)\b|(?:(?:центробанк|центральн\w* банк\w*|регулятор)\w*\s+"
    r"(?:турци|сша|кита|индии|казахстан|еврозон|япони|англи|швейцари))|"
    r"ставк\w*\s+(?:ФРС|ЕЦБ|в США|в еврозоне|в Турции)",
    re.IGNORECASE,
)
DOMESTIC_FOCUS = re.compile(r"\bросси(?:[ияюе]|йск\w*)\b|(?-i:\bРФ\b)|\b(?:цб|минфин|госдум|совфед|правительств\w*\s+рф|росстат|фнс|фас)\b", re.IGNORECASE)
GLOBAL_ORG_NOISE = re.compile(
    r"(?-i:\b(?:ООН|МВФ|ВТО|ВОЗ|ЮНЕСКО|НАТО|ЕС)\b)|"
    r"\b(?:всемирн\w+\s+банк|еврокомисси\w*|евросоюз\w*|бундестаг\w*|"
    r"британск\w*|великобритани\w*|немецк\w*|французск\w*|американск\w*|"
    r"украин\w*|японск\w*|япони\w*|польск\w*|испанск\w*|итальянск\w*|"
    r"нидерланд\w*|швейцарск\w*|австрийск\w*|конгресс\w*\s+сша|сенат\w*\s+сша)\b",
    re.IGNORECASE,
)
PRIVATE_BOND_ISSUE = re.compile(
    r"(?:объявля\w*\s+о|планиру\w*\s+(?:размещ|выпуск)|дебютн\w*\s+размещен|закрыл\w*\s+книг\w*\s+заявок|"
    r"размещени\w*\s+(?:\d+-летн\w*\s+)?облигац\w*\s+(?:объ[её]м|на\s+\d)|выпуск\w*\s+биржев\w*\s+облигац)",
    re.IGNORECASE,
)
PRIVATE_COURT_SUBSIDY = re.compile(
    r"\bсуд\w*\s+(?:разрешил|обязал|взыскал|отказал)[^.]{0,90}субсиди",
    re.IGNORECASE,
)
TRADE_ACTION = re.compile(
    r"\b(?:импорт(?!озамещ)|экспорт|таможн|пошлин|фрахт|товарооборот|трансграничн|"
    r"торгов\w* ограничен|внешн\w* торгов|маршрут\w* перевоз|грузоперевоз|"
    r"транзит|перевоз\w* груз)\w*",
    re.IGNORECASE,
)
FREIGHT_MARKET = re.compile(
    r"(?:тариф|индексаци|ставк|цен|объ[её]м|стоимост|дефицит)\w*[^.]{0,100}"
    r"(?:грузов\w* перевоз|грузоперевоз|фрахт)|"
    r"(?:грузов\w* перевоз|грузоперевоз|фрахт)\w*[^.]{0,65}"
    r"(?:тариф|индексаци|ставк|цен|объ[её]м|стоимост|дефицит)",
    re.IGNORECASE,
)
CNY_MARKET = re.compile(
    r"(?:курс|ставк|расч[её]т|плат[её]ж|своп|ликвидност|котировк)\w*[^.]{0,55}(?:юан|\bCNY\b)|"
    r"(?:юан\w*|\bCNY\b)[^.]{0,40}(?:вырос|упал|подорож|подешев|укреп|ослаб|торгу|ликвидност|котировк)",
    re.IGNORECASE,
)


def event_id(title: str, link: str = "") -> str:
    return "ev_" + hashlib.sha1(f"{title}|{link}".encode("utf-8")).hexdigest()[:10]


def _sentences(text: str) -> list[str]:
    text = re.sub(r"\s+", " ", text or "").strip()
    parts = re.split(r"(?<=[.!?])\s+(?=[А-ЯA-Z«\"])", text)
    return [p.strip() for p in parts if len(p.strip()) > 25]


def _window(text: str, start: int, end: int, size: int = 90) -> str:
    return text[max(0, start - size): min(len(text), end + size)]


def _direction(factor: str, ctx: str) -> tuple[float, str]:
    """Направление изменения фактора по локальному контексту упоминания."""
    low = ctx.lower()
    if factor == "fx_rub" or factor == "fx_cny":
        if re.search(r"ослаб\w* рубл|рубл\w* ослаб|рубл\w* подешев|девальвац|доллар\w* (?:вырос|подорож)|юан\w* (?:вырос|подорож|превыс)", low):
            return 1.0, "рубль слабеет"
        if re.search(r"укреп\w* рубл|рубл\w* укреп|рубл\w* подорож|доллар\w* (?:подешев|упал|сниз)|юан\w* (?:подешев|упал|сниз)", low):
            return -1.0, "рубль укрепляется"
        if factor == "fx_cny" and re.search(r"ужесточ|контрол|задерж|огранич|проверк", low):
            return 1.0, "расчёты с Китаем усложняются"
    if factor == "key_rate":
        if re.search(HOLD, low):
            extra = 0.25 if re.search(r"жестч|жёстч|жестк|жёстк|продолжительн|дольше", low) else 0.0
            return 0.4 + extra, "ставка остаётся высокой дольше ожиданий"
        if re.search(r"субсидир\w* ставк|льготн\w* кредит", low):
            return -0.8, "стоимость кредита для части заёмщиков снижается"
    if factor == "tax_burden" and re.search(r"утильсбор|пошлин|налог|сбор", low):
        if re.search(r"отмен|льгот|обнул|сниж", low):
            return -1.0, "нагрузка снижается"
        if re.search(r"повыш|введ|увелич|индексац|рост|вырас", low):
            return 1.0, "нагрузка растёт"
    if factor == "sanctions":
        if re.search(r"сняти|ослабл|отмен", low):
            return -1.0, "давление ослабевает"
        return 1.0, "давление усиливается"
    if factor == "import_costs" and re.search(r"огранич|запрет|ужесточ|пошлин|задерж", low):
        return 1.0, "импорт усложняется"
    if factor == "export_access" and re.search(r"запрет|огранич|пошлин|квот\w* сокращ", low):
        return -1.0, "экспорт ограничивается"
    if factor == "labor" and re.search(r"безработиц\w* (?:обновил|сниз|упал)|дефицит|минимум", low):
        return 1.0, "рынок труда остаётся напряжённым"
    if factor == "bond_market":
        if re.search(r"доходност\w*(?: \w+){0,2} (?:вырос|раст|повыс|подскоч)", low):
            return 1.0, "доходности облигаций растут"
        if re.search(r"доходност\w*(?: \w+){0,2} (?:сниж|упал|снизил)", low):
            return -1.0, "доходности облигаций снижаются"
    if factor == "economic_growth" and re.search(r"слаб|замедл|охлажд|рецесс|сниж", low):
        return -1.0, "экономика замедляется"

    if factor == "cyber_risk":
        if re.search(r"сниз|отраз|защит\w* усил|предотврат", low):
            return -0.5, "киберзащита усиливается"
        return 1.0, "киберриск или сбой ИТ-инфраструктуры"
    if factor == "compliance_legal":
        if re.search(r"моратори|отмен|смягч|перенес|отсроч|продл\w* моратори", low):
            return -1.0, "регуляторная нагрузка смягчается"
        if re.search(r"штраф|введ|обязательн|маркировк|блокировк|проверк|ужесточ|банкротств", low):
            return 1.0, "требования комплаенса и маркировки усиливаются"
        return 0.0, "направление не определено"

    if factor == "logistics":
        if re.search(r"тариф|стоимост|фрахт|подорож|задерж|дефицит|перегруж|огранич", low):
            return (-1.0, "логистика дешевеет") if re.search(r"сниж|удешев|отмен", low) else (1.0, "логистика дорожает или усложняется")
        if re.search(r"нов\w* маршрут|расшир|запуск|открыл", low):
            return -1.0, "логистические возможности расширяются"
        return 0.0, "направление не определено"
    # Для этих факторов общий счёт слов «рост/снижение» ненадёжен — только явные правила выше.
    if factor in ("import_costs", "export_access", "fin_regulation", "budget", "tax_burden", "sanctions"):
        return 0.0, "направление не определено"

    up = len(re.findall(UP, low))
    down = len(re.findall(DOWN, low))
    if up > down:
        return 1.0, "фактор растёт"
    if down > up:
        return -1.0, "фактор снижается"
    return 0.0, "направление не определено"


def clean_text(s: str) -> str:
    """HTML-сущности из RSS (&laquo;, &amp;quot; …) и остатки тегов — в обычный текст."""
    s = html.unescape(html.unescape(s or ""))
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", s)).strip()


@lru_cache(maxsize=4096)
def first_sentence(text: str) -> str:
    return re.split(r"(?<=[.!?])\s+(?=[А-ЯЁA-Z«\"])", text, maxsplit=1)[0]


def classify(title: str, summary: str = "", *, source: str = "", source_tag: str = "",
             link: str = "", published: Optional[str] = None, kind: str = "rss",
             regions: Iterable[str] = (), extra: Optional[dict] = None) -> dict:
    raw_title = title  # идентификатор события считается по исходному заголовку: ссылки на него не меняются
    title, summary = clean_text(title), clean_text(summary)
    text = f"{title}. {summary}".strip()
    lead = first_sentence(summary)
    focus = f"{title}. {lead}".strip()

    factors: dict[str, dict] = {}
    for pattern, factor in FACTOR_PATTERNS:
        for m in re.finditer(pattern, text, re.IGNORECASE):
            in_title = m.end() <= len(title)
            in_focus = m.end() <= len(focus)
            ctx = _window(title if in_title else focus if in_focus else text, m.start(), m.end())
            direction, why = _direction(factor, ctx)
            f = factors.setdefault(factor, {"factor": factor, "label": FACTORS[factor]["short"],
                                            "hits": 0, "direction": 0.0, "rationale": why,
                                            "matched": [], "in_title": False, "in_focus": False})
            f["hits"] += 1
            if (in_title and not f["in_title"]) or (in_focus and not f["in_focus"]) or (
                (in_title, in_focus) == (f["in_title"], f["in_focus"]) and abs(direction) > abs(f["direction"])
            ):
                f["direction"], f["rationale"] = direction, why
            f["in_title"] |= in_title
            f["in_focus"] |= in_focus
            term = m.group(0)
            if term not in f["matched"] and len(f["matched"]) < 4:
                f["matched"].append(term)

    # Отсекаем ложные макро-срабатывания: частное дебютное размещение облигаций одной компании ≠ рынок ОФЗ,
    # а единичный судебный спор конкретного завода за субсидию ≠ федеральная бюджетная политика.
    if "bond_market" in factors and PRIVATE_BOND_ISSUE.search(focus) and not re.search(r"(?-i:\bОФЗ\b)|долгов\w*\s+рын|крив\w*\s+доходност|минфин", focus, re.I):
        factors.pop("bond_market", None)
    if "budget" in factors and PRIVATE_COURT_SUBSIDY.search(focus):
        factors.pop("budget", None)

    intensity = 0.0
    if re.search(r"рекорд|резк|существенн|впервые|максимал|минимал|обвал|скач", focus, re.IGNORECASE):
        intensity += 0.15
    numbers = list(dict.fromkeys(m.group(0).strip() for m in NUM_RE.finditer(text)))[:8]
    if NUM_RE.search(focus):
        intensity += 0.1

    for f in factors.values():
        f["strength"] = round(min(1.0, 0.45 + 0.12 * f["hits"] + (0.25 if f["in_title"] else 0) + intensity), 2)

    # Отрасли.
    sectors: list[str] = []
    for sec, kws in SECTION_KEYWORDS.items():
        if any(re.search(k, text, re.IGNORECASE) for k in kws):
            sectors.append(sec)

    okved_prefixes = [pref for pref, kws in OKVED_KEYWORDS.items()
                      if any(re.search(k, text, re.IGNORECASE) for k in kws)]

    # Сущности Natasha NER + лемматизация регионов/стран через pymorphy3
    entities = extract_entities(text)
    focus_entities = extract_entities(focus)
    ner_regions, ner_countries_all, ner_countries_focus = resolve_regions_and_countries(text, focus, regions)

    # Регионы (Natasha LOC + pymorphy3 леммы + страховочный срез по основе).
    found_regions = list(ner_regions)
    for reg in regions:
        if not reg or reg in found_regions:
            continue
        stem = reg.split()[0][:-2] if len(reg.split()[0]) > 5 else reg.split()[0]
        if len(stem) >= 4 and re.search(re.escape(stem), text):
            found_regions.append(reg)

    # Страны-партнёры ВЭД в тексте (регулярки + Natasha LOC).
    found_countries = list(dict.fromkeys([
        *(cname for cname, pat in TRADE_COUNTRIES.items() if re.search(pat, text, re.IGNORECASE)),
        *ner_countries_all,
    ]))
    focus_countries = list(dict.fromkeys([
        *(c for c in found_countries if c in TRADE_COUNTRIES and re.search(TRADE_COUNTRIES[c], focus, re.IGNORECASE)),
        *(c for c in ner_countries_focus if c in found_countries),
    ]))
    trade_countries = [
        c for c in focus_countries
        if any(
            TRADE_ACTION.search(part) and (
                (c in TRADE_COUNTRIES and re.search(TRADE_COUNTRIES[c], part, re.IGNORECASE))
                or c in resolve_regions_and_countries(part, part, ())[1]
            )
            for part in (title, lead)
        )
    ]
    focus_prefixes = [p for p in okved_prefixes if any(re.search(k, title, re.IGNORECASE) for k in OKVED_KEYWORDS[p])]
    if not focus_prefixes:
        focus_prefixes = [p for p in okved_prefixes if any(re.search(k, lead, re.IGNORECASE) for k in OKVED_KEYWORDS[p])]

    title_action, lead_action = bool(BUSINESS_ACTION.search(title)), bool(BUSINESS_ACTION.search(lead))
    flist = sorted(factors.values(), key=lambda f: -f["strength"])
    base = max([f["strength"] for f in flist], default=0.0)
    has_signal = bool(flist or sectors or okved_prefixes)
    importance = round(min(1.0, 0.35 + 0.5 * base + 0.05 * len(flist)), 2) if has_signal else 0.2

    category = "macro"
    fset = {f["factor"] for f in flist}
    if fset & {"tax_burden", "fin_regulation", "sanctions", "compliance_legal", "cyber_risk"}:
        category = "regulation"
    if fset & {"oil_gas", "metals", "agri", "gold"}:
        category = "commodities"
    if fset & {"key_rate", "fx_rub", "fx_cny", "bond_market", "inflation"} and category == "macro":
        category = "macro_finance"
    if sectors and not fset - {"consumer_demand", "construction", "logistics"}:
        category = "sector"

    sents = _sentences(text)
    confirmed_dates, review_dates = extract_effective(text, published)
    title_global = bool(GLOBAL_ORG_NOISE.search(title))
    title_foreign = any(c in TRADE_COUNTRIES and re.search(TRADE_COUNTRIES[c], title, re.IGNORECASE) for c in focus_countries)
    domestic_focus = bool(DOMESTIC_FOCUS.search(title)) or (
        bool(DOMESTIC_FOCUS.search(focus)) and not title_global and not title_foreign
    )
    global_non_domestic = bool(GLOBAL_ORG_NOISE.search(focus)) and not domestic_focus
    card = {
        "id": event_id(raw_title, link),
        "title": title.strip(),
        "summary": (summary or "").strip(),
        "source": source,
        "source_tag": source_tag,
        "link": link,
        "published": published,
        "kind": kind,
        "is_synthetic": kind == "demo",
        "noise_source": "rules",
        "effective_dates": confirmed_dates,
        "dates_review": review_dates,
        "category": category,
        "factors": flist,
        "sectors": sectors,
        "okved_prefixes": okved_prefixes,
        "regions": found_regions,
        "countries": found_countries,
        "organizations": list(entities["orgs"]),
        "title_organizations": list(extract_entities(title)["orgs"]),
        "ranking_evidence": {
            "prefixes": focus_prefixes,
            "sections": [s for s in sectors if any(re.search(k, focus, re.IGNORECASE) for k in SECTION_KEYWORDS[s])],
            "countries": focus_countries,
            "trade_countries": trade_countries,
            "foreign_rate": bool(FOREIGN_RATE.search(title)),
            "global_non_domestic": global_non_domestic,
            "money_market": bool(re.search(r"\b(?:своп\w*|овернайт|RUONIA)\b", title, re.IGNORECASE)),
            "cny_market": bool(CNY_MARKET.search(focus)),
            "domestic_focus": domestic_focus,
            "trade": bool(TRADE_ACTION.search(focus)),
            "freight_market": bool(FREIGHT_MARKET.search(focus)),
            "business_action": title_action or lead_action,
            "title_context": title_action or bool(_ACTIVITY_QUANTITY.search(title)),
            "lead_context": lead_action or bool(_ACTIVITY_QUANTITY.search(lead)),
        },
        "numbers": numbers,
        "key_facts": sents[:3],
        "importance": importance,
        "classifier": "rules-v2",
    }
    if extra:
        card.update(extra)
    return card


def parse_date(s: Optional[str]) -> Optional[datetime]:
    if not s:
        return None
    for fmt in ("%Y-%m-%dT%H:%M:%S", "%Y-%m-%d", "%Y-%m-%dT%H:%M:%S.%f"):
        try:
            return datetime.strptime(s[:26], fmt)
        except ValueError:
            continue
    return None

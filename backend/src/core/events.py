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
from typing import Iterable, Optional

from .dates import effective_dates
from .taxonomy import FACTOR_PATTERNS, FACTORS, OKVED_KEYWORDS, SECTION_KEYWORDS, TRADE_COUNTRIES

UP = r"повыс|повышени|(?<![а-яё])рост|вырос|растут|растёт|увелич|подорож|ужесточ|ускор|расшир|введ|ввод|продл|максимум|превыс|подскоч|взлет|взлёт"
DOWN = r"сниз|снижен|упал|упад|падени|подешевеют|сократ|замедл|подешев|смягч|отмен|обнул|льгот|(?<!как )минимум|охлажд|дезинфляц|ослабл\w* санкц|сняти"
HOLD = r"сохранил|сохранить|оставил|оставить|без изменени|пауз|неизменн"

NUM_RE = re.compile(
    r"[-+−]?\d+(?:[.,]\d+)?\s?(?:%|п\.\s?п\.|б\.\s?п\.|млрд|млн|трлн|тыс\.?|руб|₽|\$|долл|евро|юан)",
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


def classify(title: str, summary: str = "", *, source: str = "", source_tag: str = "",
             link: str = "", published: Optional[str] = None, kind: str = "rss",
             regions: Iterable[str] = (), extra: Optional[dict] = None) -> dict:
    raw_title = title  # идентификатор события считается по исходному заголовку: ссылки на него не меняются
    title, summary = clean_text(title), clean_text(summary)
    text = f"{title}. {summary}".strip()
    low = text.lower()

    factors: dict[str, dict] = {}
    for pattern, factor in FACTOR_PATTERNS:
        for m in re.finditer(pattern, text, re.IGNORECASE):
            ctx = _window(text, m.start(), m.end())
            direction, why = _direction(factor, ctx)
            f = factors.setdefault(factor, {"factor": factor, "label": FACTORS[factor]["short"],
                                            "hits": 0, "direction": 0.0, "rationale": why,
                                            "matched": []})
            f["hits"] += 1
            if abs(direction) > abs(f["direction"]):
                f["direction"], f["rationale"] = direction, why
            term = m.group(0)
            if term not in f["matched"] and len(f["matched"]) < 4:
                f["matched"].append(term)

    title_low = title.lower()
    intensity = 0.0
    if re.search(r"рекорд|резк|существенн|впервые|максимал|минимал|обвал|скач", low):
        intensity += 0.15
    numbers = list(dict.fromkeys(m.group(0).strip() for m in NUM_RE.finditer(text)))[:8]
    if numbers:
        intensity += 0.1

    for f in factors.values():
        in_title = any(t.lower() in title_low for t in f["matched"])
        f["strength"] = round(min(1.0, 0.45 + 0.12 * f["hits"] + (0.25 if in_title else 0) + intensity), 2)
        f["in_title"] = in_title

    # Отрасли.
    sectors: list[str] = []
    for sec, kws in SECTION_KEYWORDS.items():
        if any(re.search(k, text, re.IGNORECASE) for k in kws):
            sectors.append(sec)

    okved_prefixes = [pref for pref, kws in OKVED_KEYWORDS.items()
                      if any(re.search(k, text, re.IGNORECASE) for k in kws)]

    # Регионы (по основе слова, чтобы ловить падежи).
    found_regions = []
    for reg in regions:
        if not reg:
            continue
        stem = reg.split()[0][:-2] if len(reg.split()[0]) > 5 else reg.split()[0]
        if len(stem) >= 4 and re.search(re.escape(stem), text):
            found_regions.append(reg)

    # Страны-партнёры ВЭД в тексте (динамическое сопоставление с географией компании, не только Китай).
    found_countries = [
        cname for cname, pat in TRADE_COUNTRIES.items()
        if re.search(pat, text, re.IGNORECASE)
    ]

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
        "effective_dates": effective_dates(text, published),
        "category": category,
        "factors": flist,
        "sectors": sectors,
        "okved_prefixes": okved_prefixes,
        "regions": found_regions,
        "countries": found_countries,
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

"""Одна проверяемая формулировка сигнала для отчёта, главной и PDF."""

from datetime import date
import re

from ..core.business_signals import PROCESSES, business_signal
from ..core.ranking import CONFIRMED_CHANNELS
from ..core.taxonomy import FACTORS
from ..core.text_utils import is_readable_prose

MAX_SIGNALS = 3
EMPTY_MESSAGE = "За период существенных сигналов нет"
IMPACTS = {"risk", "opportunity", "mixed", "watch"}

# Проверки, которые можно поручить при наличии соответствующего сигнала.
# Они уточняют эффект до того, как компания меняет бюджет или договоры.
TRADE_CHECKS = {
    "ceo": ("ceo", "Сверить сроки ближайших поставок и проверить, какие заказы зависят от расчётов."),
    "cfo": ("treasurer", "Сверить график платежей и подтвердить сроки расчётов через банки."),
}
RATE_CHECKS = {
    "ceo": ("ceo", "Проверить, нужно ли передвинуть инвестиции и закупки из-за условий финансирования."),
    "cfo": ("cfo", "Сверить платежи по долгу и стоимость новых заимствований с бюджетом."),
}
ROLE_CHECKS = {
    "consumer_demand": {
        "ceo": ("ceo", "Проверить текущие заказы и обновить прогноз продаж."),
        "cfo": ("cfo", "Проверить влияние прогноза продаж на маржу и денежный поток."),
    },
    "construction": {
        "ceo": ("ceo", "Сверить спрос и бронирования с планом запуска проектов."),
        "cfo": ("cfo", "Проверить, как изменение продаж повлияет на поступления и финансирование проектов."),
    },
    "logistics": {
        "ceo": ("ceo", "Сверить сроки поставок и определить заказы, для которых нужен запас времени."),
        "cfo": ("cfo", "Проверить, как изменение сроков и тарифов повлияет на себестоимость поставок."),
    },
    "import_costs": {
        "ceo": ("ceo", "Проверить сроки и условия ближайших поставок у закупок."),
        "cfo": ("cfo", "Пересчитать себестоимость и маржу по ближайшим импортным поставкам."),
    },
    "fx_regulation": TRADE_CHECKS,
    "fx_cny": {
        "ceo": ("ceo", "Уточнить у закупок, по каким заказам нужно пересогласовать цену."),
        "cfo": ("treasurer", "Проверить, какие платежи идут в юанях, и сверить курс в бюджете."),
    },
    "fx_rub": TRADE_CHECKS,
    "key_rate": RATE_CHECKS,
    "bond_market": RATE_CHECKS,
}
DOMAIN_CHECKS = {
    "finance": ("cfo", "Сверить затронутые статьи бюджета и условия ближайших расчётов."),
    "ved_fx": TRADE_CHECKS["cfo"],
    "demand_market": ROLE_CHECKS["consumer_demand"]["ceo"],
    "costs_commodities": ("ceo", "Сверить условия закупок и оценить изменение затрат."),
    "regulation_compliance": ("accountant", "Проверить применимость изменения к действующим операциям и договорам."),
}
_BANK_FORECAST = re.compile(r"\b(?:ожидаем|прогнозируем|рекомендуем|наш прогноз|по нашему прогнозу)\b", re.I)
_SOFT_FACTORS = {
    "consumer_demand", "construction", "logistics", "import_costs", "economic_growth", "competition", "energy_fuel",
}
_PROCESS_LABELS = {
    "construction": "спрос на жильё и планы запуска проектов",
    "consumer_demand": "спрос и продажи",
    "energy_fuel": "цены на топливо и электроэнергию",
}
_FUEL_KINDS = re.compile(r"бензин|дизел|электроэнерг|мазут", re.I)


def _sentence(value: str) -> str:
    text = " ".join(str(value or "").split()).strip()
    return re.split(r"(?<=[.!?])\s+(?=[А-ЯA-ZЁ])", text, maxsplit=1)[0]


def _check(ctx: dict, role: str, factor: str | None, impact: str, confirmed: bool) -> dict | None:
    flags = ctx["company"].get("profile_flags") or {}
    financing = factor in {"key_rate", "bond_market"} and (flags.get("has_credit") or flags.get("has_deposits"))
    if impact == "watch" or not factor or not (confirmed or financing or factor in _SOFT_FACTORS):
        return None
    domain = FACTORS.get(factor, {}).get("domain")
    choices = ROLE_CHECKS.get(factor, {})
    pick = choices.get(role) or choices.get("cfo") or DOMAIN_CHECKS.get(domain)
    if not pick:
        return None
    owner, text = pick
    if factor in {"key_rate", "bond_market"} and not flags.get("has_credit"):
        if not flags.get("has_deposits"):
            return None
        owner, text = "treasurer", "Сверить доходность новых размещений и остатки, доступные для депозита."
    return {"owner_role": owner, "text": text}


def build_signal(
    ctx: dict,
    role: str,
    item: dict,
    today: date,
    event_refs: list[str],
    bank: dict,
    *,
    allow_profile: bool = False,
) -> dict | None:
    ev = item["event"]
    impact = item["impact"] if item["impact"] in IMPACTS else "watch"
    factors = [
        reason for reason in item.get("reasons", [])
        if reason.get("type") == "factor"
        and reason.get("impact") in {impact, "risk", "opportunity", "mixed", "uncertain", "watch"}
    ]
    factors.sort(key=lambda reason: (
        reason["impact"] in {impact, "mixed"} or impact == "mixed",
        reason.get("value", 0) * reason.get("role_multiplier", 1),
    ), reverse=True)
    reason = factors[0] if factors else {}
    trusted = business_signal(ctx, {**item, "reasons": [reason] if reason else []}, today) or {}
    factor = "fx_regulation" if trusted and ev.get("verified_notice") else reason.get("factor")
    if ev.get("verified_notice") and trusted:
        impact = "risk"
    process = trusted.get("process") or _PROCESS_LABELS.get(factor) or PROCESSES.get(factor) or FACTORS.get(factor, {}).get("short")
    flags = ctx["company"].get("profile_flags") or {}
    if factor in {"key_rate", "bond_market"} and impact == "opportunity" and flags.get("has_deposits"):
        process = "доходность новых размещений"
    process = (process or "Операции компании").removeprefix("ваши ")
    process = process[:1].lower() + process[1:]
    confirmed = bool(trusted) or bool(reason.get("evidence") and reason.get("channel_kind") in CONFIRMED_CHANNELS)
    financing = factor in {"key_rate", "bond_market"} and (flags.get("has_credit") or flags.get("has_deposits"))
    if not allow_profile and not (factor and (confirmed or financing or factor in _SOFT_FACTORS)):
        return None
    if allow_profile and not (factor or item.get("why")):
        return None
    events = list(dict.fromkeys(event_refs))
    bank_refs = [ref for ref, entry in bank.items() if factor in entry["factors"]]
    basis = trusted.get("basis") or reason.get("text") or item.get("why") or ""
    headline = trusted.get("headline") or ev["title"]
    effect = trusted.get("effect")
    if trusted and ev.get("verified_notice") and "проверк" in ev["title"].casefold():
        headline = f"Дополнительная проверка затронет {process}"
        if role == "ceo":
            effect = "Проверка документов может сдвинуть сроки поставок, которые зависят от этих расчётов."
        elif role == "cfo":
            effect = "Проверка документов может увеличить срок прохождения трансграничных платежей."
    elif trusted and factor == "fx_cny" and impact == "risk":
        headline = "Могут вырасти затраты на расчёты в юанях"
    explanation = _sentence(effect or f"Событие может повлиять на {process}.")
    prominent = [
        ref for ref in bank_refs if confirmed and _useful_bank_view(bank[ref], ev, factor)
    ]
    fuel = _FUEL_KINDS.search(ev["title"]) if factor == "energy_fuel" else None
    story_key = (fuel.group().lower(), str(ev.get("published") or "")[:10], impact, bool(ev.get("is_synthetic"))) if fuel else None
    return {
        "_story_key": story_key,
        "id": events[0], "headline": headline, "impact": impact, "explanation": explanation,
        "process": process, "events": events, "bank": bank_refs,
        "evidence": [basis] if basis else [],
        "limitations": [] if confirmed else ["Оценка по профилю. Влияние на конкретные операции нужно проверить."],
        "effective_date": trusted.get("effective_date"),
        "next_step": _check(ctx, role, factor, impact, confirmed),
        "prominent_bank": prominent[0] if prominent else None,
    }


def _useful_bank_view(entry: dict, event: dict, factor: str | None) -> bool:
    # Прогноз по стоимости финансирования может изменить проверку бюджета.
    # Сведения об отдельной новости или устаревший прогноз остаются в источниках.
    quote = entry.get("quote") or ""
    latest = str(event.get("published") or "")[:10]
    return (factor in {"key_rate", "bond_market"} and not entry.get("stale")
            and bool(latest) and (entry.get("date") or "") >= latest
            and is_readable_prose(quote) and bool(_BANK_FORECAST.search(quote)))


def executive_summary(cards: list[dict]) -> dict:
    cards = cards[:MAX_SIGNALS]
    if not cards:
        return {"takeaway": EMPTY_MESSAGE, "signals": []}
    first = cards[0]
    label = {"risk": "Главный риск", "opportunity": "Главная возможность", "mixed": "Главные риски и возможности"}.get(
        first["impact"], "Главный сигнал",
    )
    visible = [{**card, "prominent_bank": card.get("prominent_bank") if index == 0 else None}
               for index, card in enumerate(cards)]
    return {"takeaway": f"{label} за период — {first['process']}.", "signals": visible}


def report_sections(cards: list[dict], bank: dict) -> dict:
    """Сохраняет все обоснованные сюжеты и поручения за короткой выжимкой."""
    themes, risks, opportunities = [], [], []
    actions: dict[tuple, dict] = {}
    limits = []
    related_reports = []
    for index, card in enumerate(cards):
        refs = {"events": card["events"], "bank": card["bank"]}
        evidence = card.get("evidence") or []
        text = " ".join([card["explanation"], *(fact.rstrip(".") + "." for fact in evidence)])
        themes.append({"title": card["headline"], "impact": card["impact"], "text": text, **refs})
        if card["impact"] in {"risk", "mixed", "opportunity"}:
            entries = opportunities if card["impact"] == "opportunity" else risks
            entries.append({"title": card["headline"], "text": card["explanation"], "impact": card["impact"], **refs})

        if step := card.get("next_step"):
            key = step.get("owner_role"), step["text"]
            action = actions.setdefault(key, {
                **step, "priority": "high" if index == 0 else "medium", "events": [],
                "effective_date": card.get("effective_date"),
            })
            action["events"] = list(dict.fromkeys(action["events"] + card["events"]))
        related_reports.extend(card["bank"])
        limits.extend(card.get("limitations") or [])

    references = dict.fromkeys(ref for ref in related_reports if ref in bank)
    return {
        "themes": themes, "risks": risks, "opportunities": opportunities, "actions": list(actions.values()),
        "bank_view": [
            {"text": bank[ref]["quote"], "bank": [ref]} for ref in references if bank[ref].get("quote")
        ],
        "caveats": list(dict.fromkeys(limits)),
    }


def expand_saved_brief(brief: dict) -> dict:
    """Восстанавливает разделы коротких сохранённых сводок из уже записанных данных."""
    cards = (brief.get("executive") or {}).get("signals") or []
    if not cards or brief.get("headline") != brief.get("overview"):
        return brief
    sections = report_sections(cards, brief.get("bank") or {})
    return {**brief, "overview": cards[0]["explanation"], **{
        key: brief.get(key) or value for key, value in sections.items()
    }}


def legacy_summary(brief: dict) -> dict:
    """Сохраняет ссылки старых отчётов и оставляет один блок на сюжет."""
    events, bank = brief.get("events") or {}, brief.get("bank") or {}
    if brief.get("empty"):
        return executive_summary([])
    cards, used = [], set()
    for theme in brief.get("themes") or []:
        refs = [ref for ref in theme.get("events") or [] if ref in events]
        if not refs or used.intersection(refs):
            continue
        used.update(refs)
        step = next((action for action in brief.get("actions") or []
                     if action.get("events") and set(action["events"]).issubset(refs)), None)
        cards.append({
            "id": refs[0], "headline": theme.get("title") or events[refs[0]]["title"],
            "impact": theme.get("impact") or "watch", "explanation": _sentence(theme.get("text")),
            "events": refs, "bank": [ref for ref in theme.get("bank") or [] if ref in bank],
            "evidence": [], "limitations": brief.get("caveats") or [],
            "next_step": step,
        })
    if not cards:
        for ref, event in list(events.items())[:MAX_SIGNALS]:
            cards.append({"id": ref, "headline": event["title"], "impact": event.get("impact", "watch"),
                          "explanation": _sentence(event.get("why") or event.get("summary")), "events": [ref], "bank": []})
    if not cards:
        return executive_summary([])
    return {"takeaway": _sentence(brief.get("overview") or brief.get("headline")), "signals": cards[:MAX_SIGNALS]}

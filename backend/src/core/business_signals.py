"""Personalize an event only as far as its source and company evidence allow."""

import re
from datetime import date

from .ranking import CONFIRMED_CHANNELS

# A product or activity corroborates a business channel, not the applicability
# of a specific legal rule. Unverified scope stays conditional.
TRADE_FACTORS = {"fx_cny", "fx_rub", "logistics", "import_costs", "export_access", "sanctions", "fx_regulation", "tariffs"}
PROPOSAL = re.compile(r"\b(?:законопроект\w*|проект[а-яё]* (?:закон|постановлен)|предлага\w*|предлож\w*|может вступить|планиру\w*)", re.I)
LEGAL_SCOPE = re.compile(r"маркировк|сертификац|лицензирова|отч[её]тност|пошлин|запрет|обязательн|ограничен", re.I)
MONTH_NAMES = ("января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря")
MONETARY_CHANGE = re.compile(r"ключев\w* ставк", re.I)
DOMESTIC_CENTRAL_BANK = re.compile(r"банк\w* росси[иию]|цб\s+рф|центробанк\w* росси[иию]", re.I)

PROCESSES = {
    "fx_cny": "расчёты с контрагентами из Китая",
    "fx_rub": "расчёты по валютным контрактам",
    "key_rate": "стоимость финансирования",
    "import_costs": "стоимость импортных закупок",
    "export_access": "условия экспортных поставок",
    "fx_regulation": "трансграничные расчёты",
    "logistics": "сроки и стоимость доставки",
    "labor": "расходы на персонал",
    "tariffs": "затраты на перевозки",
    "compliance_legal": "исполнение новых требований",
    "fin_regulation": "исполнение новых требований",
    "tax_burden": "налоговые обязательства",
    "sanctions": "трансграничные операции",
}


def regulatory_dates(event: dict) -> list[str]:
    text = f"{event.get('title', '')}. {event.get('summary', '')}"
    return [] if PROPOSAL.search(text) else sorted(event.get("effective_dates") or [])


def _format_day(day: date, today: date) -> str:
    label = f"{day.day} {MONTH_NAMES[day.month - 1]}"
    return f"{label} {day.year} года" if day.year != today.year else label


def _exact_source_date(event: dict, dates: list[str], today: date) -> date | None:
    text = f"{event.get('title', '')} {event.get('summary', '')}".casefold()
    for value in dates:
        day = date.fromisoformat(value)
        written = rf"\b0?{day.day}\s+{MONTH_NAMES[day.month - 1]}\b"
        numeric = rf"\b0?{day.day}\.0?{day.month}\.{day.year}\b"
        if day >= today and re.search(rf"{written}|{numeric}", text):
            return day
    return None


def business_signal(ctx: dict, item: dict, today: date) -> dict | None:
    event = item["event"]
    title = (event.get("title") or "").rstrip(". ")
    if not title or (event.get("triage") or {}).get("business_relevant") is False:
        return None
    company = ctx["company"]
    exposures = {entry["factor"]: entry for entry in ctx["exposures"]}
    flags = company.get("profile_flags") or {}
    profile = company.get("user_overrides") or {}
    factors = {entry["factor"]: entry for entry in event.get("factors", [])}
    countries = {str(country).casefold() for country in company.get("fts_countries") or []}
    if notice := event.get("verified_notice"):
        country = notice["country"]
        if not flags.get("has_fts") or country.casefold() not in countries:
            return None
        effective = date.fromisoformat(notice["effective_date"])
        formatted = _format_day(effective, today)
        return {
            "headline": f"С {formatted} {title[0].lower()}{title[1:]} — это затронет {notice['process']}",
            "process": notice["process"],
            "effect": notice.get("effect") or f"Новые требования затрагивают {notice['process']}",
            "basis": f"В профиле компании подтверждены операции ВЭД со страной «{country}»",
            "evidence": ["FTS_COUNTRY_NAME"],
            "applicability": "confirmed",
            "effective_date": effective.isoformat(),
            "impact": "risk",
        }
    evidence = event.get("ranking_evidence") or {}
    event_countries = {str(country).casefold() for country in evidence.get("countries") or event.get("countries") or []}
    regulatory = event.get("category") == "regulation" or bool(LEGAL_SCOPE.search(title) and regulatory_dates(event))
    proposal = regulatory and bool(PROPOSAL.search(f"{title}. {event.get('summary', '')}"))
    effective = _exact_source_date(event, regulatory_dates(event), today) if regulatory else None

    reasons = item.get("reasons", [])
    if item.get("impact") in {"risk", "mixed"}:
        reasons = sorted(reasons, key=lambda reason: reason.get("impact") != "risk")
    for reason in reasons:
        factor = reason.get("factor")
        process = PROCESSES.get(factor)
        effect = factors.get(factor, {}).get("direction")
        if not process or not effect or reason.get("impact") not in {"risk", "opportunity"}:
            continue
        if factor in TRADE_FACTORS and (not flags.get("has_fts") or event_countries and not countries & event_countries):
            continue
        if factor == "key_rate" and (
            not MONETARY_CHANGE.search(title)
            or not (DOMESTIC_CENTRAL_BANK.search(title) or str(event.get("source") or "").startswith("cbr"))
        ):
            continue

        channels = exposures.get(factor, {}).get("channels", [])
        relevant = [
            channel for channel in channels
            if channel["kind"] in CONFIRMED_CHANNELS and channel.get("evidence")
            and ((effect * channel["polarity"] < 0) == (reason["impact"] == "risk"))
        ]
        if not relevant:
            continue
        channel = next((c for c in relevant if not c.get("assumption")), relevant[0])
        condition = ""
        if regulatory:
            if factor != "fx_regulation" or not countries & event_countries or "банк" not in title.casefold():
                continue
            condition = "если вы проводите платежи через упомянутые банки"
        elif factor == "key_rate":
            if reason["impact"] == "risk" and not flags.get("floating_rate"):
                condition = "при новом кредите или рефинансировании"
            elif reason["impact"] == "risk":
                process = "платежи по кредитам с плавающей ставкой"
            elif reason["impact"] == "opportunity" and flags.get("has_deposits") and channel["polarity"] > 0:
                process = "доходность новых размещений"
                condition = "при продлении или новом размещении депозита"
        elif factor == "fx_cny" and "cny" not in (profile.get("currencies") or []) and (
            not evidence.get("trade") or not countries & event_countries
        ):
            process = "стоимость валютных расчётов"
            condition = "если расчёты идут в юанях"
        elif channel.get("assumption"):
            condition = "если у вас есть действующие валютные контракты"
        if factor == "key_rate" and (
            channel["polarity"] < 0 and not flags.get("has_credit")
            or channel["polarity"] > 0 and not flags.get("has_deposits")
        ):
            continue
        if proposal:
            title = title if PROPOSAL.search(title) else f"Предложение: {title}"
        if effective and not _exact_source_date({"title": title}, [effective.isoformat()], today):
            title = f"{title} (с {_format_day(effective, today)})"
        verb = "может повлиять на" if condition or proposal else "влияет на"
        suffix = f", {condition}" if condition else ""
        return {
            "headline": f"{title} — {verb} {process}{suffix}",
            "process": process,
            "effect": f"Событие {verb} {process}{suffix}",
            "basis": channel["text"],
            "evidence": channel["evidence"],
            "applicability": "conditional" if condition or proposal else "confirmed",
            "effective_date": effective.isoformat() if effective else None,
            "impact": reason["impact"],
        }
    return None


def priority_risk_order(item: dict) -> tuple:
    signal = item.get("business_signal") or {}
    return (
        -item["score"],
        signal.get("effective_date") or "9999-12-31",
        -item["relevance"],
        item["event"]["id"],
    )

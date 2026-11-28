"""Personalize an event only as far as its source and company evidence allow."""

import re
from datetime import date

from .ranking import CONFIRMED_CHANNELS
from .taxonomy import FACTORS

# A product or activity corroborates a business channel, not the applicability
# of a specific legal rule. Unverified scope stays conditional.
TRADE_FACTORS = {"fx_cny", "fx_rub", "logistics", "import_costs", "export_access", "sanctions", "fx_regulation", "tariffs"}
PROPOSAL = re.compile(r"\b(?:законопроект\w*|проект[а-яё]* (?:закон|постановлен)|предлага\w*|предлож\w*|может вступить|планиру\w*)", re.I)
LEGAL_SCOPE = re.compile(r"маркировк|сертификац|лицензирова|отч[её]тност|пошлин|запрет|обязательн|ограничен", re.I)
MONTH_NAMES = ("января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря")
MONETARY_CHANGE = re.compile(r"ключев\w* ставк", re.I)
DOMESTIC_CENTRAL_BANK = re.compile(r"банк\w* росси[иию]|цб\s+рф|центробанк\w* росси[иию]", re.I)
PAYMENT_DISRUPTION = re.compile(
    r"\b(?:задержк\w*|блокировк\w*|приостановк\w*)\s+"
    r"(?:(?:критич\w*|трансграничн\w*|валютн\w*|ближайш\w*)\s+)*(?:плат[её]ж\w*|расч[её]т\w*)\b",
    re.I,
)
DELAY_DAYS = re.compile(r"\b(\d{1,3})\s+(?:рабоч\w*\s+)?(?:дней|дня|суток)\b", re.I)
SUPPLY_DISRUPTION = re.compile(r"\b(?:остановк\w*|приостановк\w*|срыв\w*)\s+поставок\b", re.I)
SUPPLY_FACTORS = {"logistics", "import_costs", "export_access"}
PAYMENT_CHECK = "проходят ли ближайшие платежи через эти банки"
RISK_CHECKS = {
    "construction": "как меняются продажи по вашим проектам",
    "logistics": "затронуты ли маршруты ближайших поставок",
    "sanctions": "затронуты ли ваши контрагенты или банки",
    "tax_burden": "к каким операциям относятся изменения",
    "compliance_legal": "подпадают ли ваши операции под требования",
    "fin_regulation": "подпадают ли ваши операции под требования",
}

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


def _source_consequences(event: dict, pattern: re.Pattern) -> list[str]:
    text = f"{event['title'].rstrip('. ')}. {event.get('summary') or ''}"
    return [
        sentence.strip() for sentence in re.split(r"(?<=[.!?])\s+", text)
        if pattern.search(sentence) and not re.search(r"\b(?:не|без|нет)\b", sentence, re.I)
    ]


def _serious_payment_consequence(quote: str) -> bool:
    payment = PAYMENT_DISRUPTION.search(quote).group()
    return bool(re.search(r"блокировк|приостановк|критич", payment, re.I)) or any(
        int(days) >= 7 for days in DELAY_DAYS.findall(quote)
    )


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
    if (item.get("impact") in {"risk", "mixed"} and flags.get("has_fts") and countries & event_countries
            and "банк" in title.casefold() and _source_consequences(event, PAYMENT_DISRUPTION)
            and not PROPOSAL.search(title)):
        return {
            "headline": f"{title} — это может задержать платежи через эти банки",
            "process": PROCESSES["fx_regulation"],
            "factor": "fx_regulation",
            "effect": "Возможна задержка платежей через эти банки",
            "basis": f"В профиле подтверждены операции ВЭД: {', '.join(sorted(countries & event_countries)).capitalize()}",
            "evidence": ["FTS_COUNTRY_NAME"],
            "applicability": "conditional",
            "check": PAYMENT_CHECK,
            "effective_date": effective.isoformat() if effective else None,
            "impact": "risk",
        }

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
        check = None
        if regulatory:
            if factor != "fx_regulation" or not countries & event_countries or "банк" not in title.casefold():
                continue
            condition = "если вы проводите платежи через упомянутые банки"
            check = PAYMENT_CHECK
        elif factor == "key_rate":
            if reason["impact"] == "risk" and not flags.get("floating_rate"):
                condition = "при новом кредите или рефинансировании"
                check = "планируется ли новый кредит или рефинансирование"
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
            check = "есть ли ближайшие платежи в юанях"
        elif channel.get("assumption"):
            condition = "если у вас есть действующие валютные контракты"
            check = "есть ли действующие валютные контракты"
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
            "factor": factor,
            "effect": f"Событие {verb} {process}{suffix}",
            "basis": channel["text"],
            "evidence": channel["evidence"],
            "applicability": "conditional" if condition or proposal else "confirmed",
            "check": check,
            "effective_date": effective.isoformat() if effective else None,
            "impact": reason["impact"],
        }
    return None


def risk_explanation(item: dict, signal: dict | None, today: date) -> dict:
    """Assess the event's consequence and the company's exposure independently."""
    event = item["event"]
    title = event["title"].rstrip(". ")
    signal = signal if signal and signal["impact"] == "risk" else {}
    reason = next((r for r in item.get("reasons", []) if r.get("impact") == "risk" and r.get("factor")), {})
    factor = signal.get("factor") or reason.get("factor")
    process = signal.get("process") or PROCESSES.get(factor)
    confirmed = signal.get("applicability") == "confirmed"
    notice = event.get("verified_notice") if confirmed else None
    payment_issues, supply_issue = [], None
    if signal and not PROPOSAL.search(title):
        if notice or factor == "fx_regulation":
            payment_issues = _source_consequences(event, PAYMENT_DISRUPTION)
        elif factor in SUPPLY_FACTORS:
            supply_issue = next(iter(_source_consequences(event, SUPPLY_DISRUPTION)), None)
    severe_payment = next((quote for quote in payment_issues if _serious_payment_consequence(quote)), None)
    payment_issue = severe_payment or next(iter(payment_issues), None)
    check = signal.get("check") or RISK_CHECKS.get(factor) or (
        f"затронет ли это {process[0].lower()}{process[1:]}" if process else "затронет ли это ваши операции"
    )

    if notice:
        effect = signal["effect"].rstrip(". ")
        effective = date.fromisoformat(signal["effective_date"])
        days = (effective - today).days
        if days >= 0:
            units = "день" if days == 1 else "дня" if 2 <= days <= 4 else "дней"
            when = f"С {_format_day(effective, today)}"
            if days == 0:
                when = "Сегодня"
            elif days <= 7:
                when = f"Через {days} {units}"
            effect = f"{when} {effect[0].lower()}{effect[1:]}"
        summary = f"{effect}."
    elif supply_issue:
        summary = "Есть риск остановки поставок по затронутым направлениям." if confirmed else (
            f"Поставки могут остановиться — уточните, {check}."
        )
    elif confirmed and factor == "key_rate":
        summary = "Платежи по кредитам с плавающей ставкой могут вырасти."
    elif confirmed:
        summary = f"{title} — это влияет на {process}."
    elif payment_issue and check == PAYMENT_CHECK:
        payment = PAYMENT_DISRUPTION.search(payment_issue).group()
        blocked = bool(re.search(r"блокировк|приостановк", payment, re.I))
        consequence = "Возможна приостановка расчётов" if blocked else "Возможна задержка расчётов"
        summary = f"{consequence} — уточните, {check}."
    else:
        summary = f"{title} — уточните, {check}."

    process_basis = (
        f"Возможное влияние на {process[0].lower()}{process[1:]}.") if process else (FACTORS.get(factor) or {}).get("label")
    return {
        "severity": "high" if severe_payment or supply_issue else "risk",
        "severity_basis": payment_issue or supply_issue or process_basis,
        "applicability": "confirmed" if confirmed else "conditional",
        "applicability_basis": signal.get("basis") or reason.get("text") or item.get("why"),
        "check": None if confirmed else check,
        "summary": summary,
    }


def priority_risk_order(item: dict) -> tuple:
    signal = item.get("business_signal") or {}
    return (
        -item["score"],
        signal.get("effective_date") or "9999-12-31",
        -item["relevance"],
        item["event"]["id"],
    )

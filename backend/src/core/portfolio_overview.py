"""Краткое объяснение и отбор портфельных сигналов из оценок по юрлицам."""

from datetime import date, timedelta

from .business_signals import PROCESSES, business_signal, regulatory_dates, risk_explanation
from .risk import ATTENTION
from .taxonomy import FACTORS

RISK_IMPACTS = frozenset({"risk", "mixed"})
OPPORTUNITY_IMPACTS = frozenset({"opportunity", "mixed"})

# Проверочные шаги по затронутому процессу. Их можно поручить до подтверждения
# суммы ущерба или применимости требования к конкретному договору.
CHECKS = {
    "fx_regulation": "Казначейству проверить график трансграничных платежей и условия расчётов через банки.",
    "fx_cny": "Казначейству проверить, есть ли расчёты в юанях, и сверить их стоимость и сроки.",
    "fx_rub": "Казначейству сверить валюты и суммы ближайших поступлений и платежей.",
    "key_rate": "Финансовой команде сравнить условия финансирования и размещения средств с бюджетом.",
    "import_costs": "Команде закупок сверить стоимость и сроки ближайших импортных поставок.",
    "export_access": "Коммерческой команде проверить условия поставок на затронутых рынках.",
    "sanctions": "Юристам и казначейству проверить контрагентов, банки и действующие договоры на применимость ограничений.",
    "logistics": "Команде логистики сверить маршруты, тарифы и сроки ближайших поставок.",
    "tax_burden": "Бухгалтерии проверить, к каким операциям и периодам относятся изменения.",
    "consumer_demand": "Коммерческой команде сверить заказы и прогноз продаж по затронутым продуктам.",
    "construction": "Коммерческой команде проверить портфель заказов и сроки запуска проектов.",
    "labor": "Команде по персоналу сверить план найма и бюджет оплаты труда.",
}
DOMAIN_CHECKS = {
    "finance": "Финансовой команде сверить затронутые статьи бюджета и условия договоров.",
    "ved_fx": "Казначейству сверить затронутые валютные операции и ближайшие расчёты.",
    "demand_market": "Коммерческой команде сверить затронутые рынки и прогноз продаж.",
    "costs_commodities": "Операционной команде проверить контракты и плановые издержки.",
    "regulation_compliance": "Юристам проверить, к каким операциям и договорам применимо изменение.",
}


def company_signal(ctx: dict, item: dict, today: date, effect: str) -> dict:
    event = item["event"]
    effects = RISK_IMPACTS if effect == "risk" else OPPORTUNITY_IMPACTS
    factors = [r for r in item["reasons"] if r.get("type") == "factor"]
    reason = next((r for r in factors if r.get("impact") in effects), factors[0] if factors else {})
    factor = reason.get("factor")
    focused_item = {**item, "impact": effect, "reasons": [reason] if reason else []}
    signal = business_signal(ctx, focused_item, today)
    if signal and signal["impact"] != effect:
        signal = None
    signal = signal or {}
    dates = [signal["effective_date"]] if signal.get("effective_date") else []
    if not dates and not event.get("verified_notice"):
        dates = regulatory_dates(event)
    upcoming = min((value for value in dates if value >= today.isoformat()), default=None)
    if signal and event.get("verified_notice"):
        factor = "fx_regulation"
    taxonomy = FACTORS.get(factor, {})
    return {
        "headline": signal.get("headline") or event["title"],
        "effect": signal.get("effect"),
        "process": signal.get("process") or PROCESSES.get(factor) or taxonomy.get("label")
        or ctx["company"].get("okved") or "Операции компании",
        "basis": signal.get("basis") or reason.get("text") or item.get("why"),
        "effective_date": upcoming,
        "next_step": CHECKS.get(factor) or DOMAIN_CHECKS.get(taxonomy.get("domain"))
        or "Профильной команде проверить, какие договоры или операции затрагивает событие.",
        **({"risk_explanation": risk_explanation(focused_item, signal, today)} if effect == "risk" else {}),
    }


def portfolio_overview(
    items: list[dict], companies: list[dict], has_data: bool, today: date, threshold: int,
    details: dict[tuple[str, str, str], dict],
) -> dict:
    urgent_until = (today + timedelta(days=7)).isoformat()

    def order(entry: tuple[dict, dict], effect: str) -> tuple:
        item, hit = entry
        signal = details[hit["id"], item["event"]["id"], effect]
        deadline = signal["effective_date"]
        urgent = effect == "risk" and deadline is not None and deadline <= urgent_until
        serious = (signal.get("risk_explanation") or {}).get("severity") == "high"
        return not urgent, deadline if urgent else "", not serious, -hit["relevance"], -item["strong"], item["event"]["id"]

    def candidates(effect: str, allowed: set[str]) -> list[tuple[dict, dict]]:
        accepted = RISK_IMPACTS if effect == "risk" else OPPORTUNITY_IMPACTS
        entries = []
        for item in items:
            matches = [
                (item, hit) for hit in item["companies"]
                if hit["id"] in allowed and hit["relevance"] >= threshold and hit["impact"] in accepted
            ]
            if matches:
                entries.append(min(matches, key=lambda entry: order(entry, effect)))
        return sorted(entries, key=lambda entry: order(entry, effect))

    def brief(entry: tuple[dict, dict], effect: str) -> dict:
        item, lead = entry
        signal = details[lead["id"], item["event"]["id"], effect]
        deadline = signal["effective_date"]
        return {
            "event_id": item["event"]["id"],
            "lead_company_id": lead["id"],
            "impact": lead["impact"],
            "deadline_soon": deadline is not None and deadline <= urgent_until,
            **signal,
        }

    def priority_card(entry: tuple[dict, dict]) -> dict:
        item, lead = entry
        event_id = item["event"]["id"]
        affected = [
            {"id": hit["id"], "label": hit["label"], **details[hit["id"], event_id, "risk"]["risk_explanation"]}
            for hit in item["companies"] if (hit["id"], event_id, "risk") in details
        ]
        # A serious open question should remain visible even if another company
        # has an earlier deadline or a confirmed exposure to the same event.
        affected.sort(key=lambda hit: (
            hit["severity"] != "high",
            hit["severity"] == "high" and hit["applicability"] == "confirmed",
            hit["id"] != lead["id"],
        ))
        return {**brief(entry, "risk"), "item": item, "risk_companies": affected}

    directions = {}
    for company in companies:
        section = company["section"]
        group = directions.setdefault(section, {
            "section": section, "label": company["section_name"] or "Отрасль не определена", "company_ids": [],
        })
        group["company_ids"].append(company["id"])
    for group in directions.values():
        allowed = set(group["company_ids"])
        risks = candidates("risk", allowed)
        opportunities = candidates("opportunity", allowed)
        group["risk"] = brief(risks[0], "risk") if risks else None
        group["opportunity"] = brief(opportunities[0], "opportunity") if opportunities else None
        group["status"] = (
            "signals" if risks or opportunities else
            "no_signals" if has_data and group["section"] else "no_data"
        )

    top_risks = candidates("risk", {company["id"] for company in companies})[:3]
    by_company = {}
    for item in items:
        for hit in item["companies"]:
            cid = hit["id"]
            if hit["relevance"] < max(ATTENTION, threshold) or hit["impact"] not in RISK_IMPACTS:
                continue
            entry = (item, hit)
            current = by_company.get(cid)
            if current is None or order(entry, "risk") < order(current, "risk"):
                by_company[cid] = entry
    return {
        "status": "ready" if has_data else "no_data",
        "priority_signals": [priority_card(entry) for entry in top_risks],
        "company_risks": {cid: {"event_id": item["event"]["id"], "headline": item["event"]["title"]}
                          for cid, (item, _) in by_company.items()},
        "directions": sorted(directions.values(), key=lambda group: (
            group["status"] != "signals", group["section"] is None, group["label"],
        )),
    }

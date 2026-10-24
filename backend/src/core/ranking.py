"""
Персонализированный отбор и ранжирование событий (п.3 задачи кейса).

score(событие, компания) складывается из объяснимых вкладов:
  1. факторный канал — сила экспозиции компании к фактору × сила фактора в новости
     × множитель роли пользователя (CFO / казначей / CEO …);
  2. прямое попадание в отрасль компании;
  3. попадание в отрасль ключевых контрагентов (цепочка косвенного влияния);
  4. попадание в отрасль компаний группы;
  5. совпадение региона;
затем умножается на важность события и затухание по давности.

Каждый вклад возвращается пользователю как причина («почему это у вас в ленте»),
а знак (риск / возможность) — из полярности экспозиции и направления фактора.
"""

from __future__ import annotations

import math
from datetime import datetime
from typing import Optional

from .events import parse_date
from .taxonomy import SECTION_NAMES

HALF_LIFE_DAYS = 21.0
SECTOR_ONLY_VALUE = 0.3   # отрасль совпала, экономического сигнала в новости нет
SECTOR_FULL_VALUE = 0.55  # отрасль совпала и в новости сильный сигнал


def _impact(polarity: int, direction: float, mixed: bool) -> str:
    if direction == 0:
        return "uncertain"
    if mixed:
        return "mixed"
    return "opportunity" if polarity * direction > 0 else "risk"


def score_event(ctx: dict, event: dict, now: Optional[datetime] = None) -> dict:
    comp = ctx["company"]
    exposures = {e["factor"]: e for e in ctx["exposures"]}
    contribs: list[dict] = []

    for f in event.get("factors", []):
        e = exposures.get(f["factor"])
        if not e:
            continue
        mult = e.get("role_multiplier", 1.0)
        value = e["weight"] * f["strength"] * mult
        if value < 0.08:
            continue
        top = e["channels"][0]
        impact = _impact(e["polarity"], f.get("direction", 0.0), e.get("mixed", False))
        contribs.append({
            "type": "factor",
            "factor": f["factor"],
            "label": e["short"],
            "value": round(value, 3),
            "impact": impact,
            "text": f"{e['label']}: {top['text']}",
            "event_signal": f.get("rationale"),
            "evidence": top.get("evidence", []),
            "channel_kind": top.get("kind"),
        })

    sec = comp.get("section")
    ev_secs = set(event.get("sectors", []))
    code = str(comp.get("okved_code") or "")
    sub = [p for p in event.get("okved_prefixes", []) if code.startswith(p)]
    if sub:
        contribs.append({"type": "subsector", "label": "Ваш вид деятельности", "value": 1.3,
                         "impact": "uncertain",
                         "text": f"Событие касается именно вашего вида деятельности (ОКВЭД {code}: {comp.get('okved')})",
                         "evidence": ["MAINOKVED_CODE"]})
    if sec and sec in ev_secs and not sub:
        # Совпадение одной лишь отрасли без экономического сигнала (ставка, курс, налоги…) — слабая связь:
        # «аэропорт возобновил рейсы» не повод для сводки у транспортной компании. Вес растёт с силой сигнала.
        signal = max([f.get("strength", 0.0) for f in event.get("factors", [])], default=0.0)
        sector_value = round(SECTOR_ONLY_VALUE + (SECTOR_FULL_VALUE - SECTOR_ONLY_VALUE) * min(1.0, signal / 0.6), 3)
        contribs.append({"type": "sector", "label": "Ваша отрасль", "value": sector_value, "impact": "uncertain",
                         "text": f"Событие прямо касается отрасли «{SECTION_NAMES.get(sec, sec)}»",
                         "evidence": ["MAINOKVED_CODE"]})

    cps = ctx["counterparties"]
    for role_key, role_ru in (("suppliers", "поставщики"), ("customers", "покупатели")):
        prefs = event.get("okved_prefixes", [])
        hit = [c for c in cps.get(role_key, [])
               if (c.get("section") in ev_secs and c.get("section") != sec)
               or any(str(c.get("okved_code") or "").startswith(p) for p in prefs)]
        if hit:
            names = ", ".join(c["id"] for c in hit[:3])
            contribs.append({"type": "counterparty", "label": f"Контрагенты ({role_ru})",
                             "value": round(0.25 + 0.08 * min(len(hit), 3), 3), "impact": "uncertain",
                             "text": f"Затронута отрасль ваших ключевых {role_ru[:-1]}ов"
                                     if role_ru == "покупатели" else
                                     f"Затронута отрасль ваших ключевых поставщиков: {names} "
                                     f"({hit[0].get('section_name')})",
                             "counterparties": [c["id"] for c in hit],
                             "evidence": ["payments:" + c["id"] for c in hit[:3]]})
            if role_ru == "покупатели":
                contribs[-1]["text"] = (f"Затронута отрасль ваших ключевых покупателей: {names} "
                                        f"({hit[0].get('section_name')})")

    members = comp.get("group", {}).get("members", [])
    gh = [m for m in members if m.get("section") in ev_secs and m.get("section") != sec]
    if gh:
        contribs.append({"type": "group", "label": "Группа компаний", "value": 0.25, "impact": "uncertain",
                         "text": f"Касается отрасли компаний вашей группы: {', '.join(m['id'] for m in gh[:3])}",
                         "evidence": ["GROUP_ID"]})

    if comp.get("region") and comp["region"] in event.get("regions", []):
        contribs.append({"type": "region", "label": "Регион", "value": 0.3, "impact": "uncertain",
                         "text": f"Упоминается ваш регион: {comp['region']}", "evidence": ["REGION"]})

    contribs.sort(key=lambda c: -c["value"])
    # Убывающая отдача: 1-й вклад целиком, далее с весами 0.6, 0.4, 0.25.
    weights = [1.0, 0.6, 0.4, 0.25, 0.15]
    raw = sum(c["value"] * w for c, w in zip(contribs, weights))

    published = parse_date(event.get("published"))
    days = None
    recency = 1.0
    if published and now:
        days = max(0.0, (now - published).total_seconds() / 86400)
        recency = max(0.35, 0.5 ** (days / HALF_LIFE_DAYS))
    importance = event.get("importance", 0.5)
    # Специфичность: событие про вашу отрасль/контрагентов важнее общего макрофона,
    # который одинаково касается всех — так лента у разных компаний действительно разная.
    specific = any(c["type"] in ("subsector", "sector", "counterparty", "group", "region") for c in contribs)
    specificity = 1.2 if specific else 0.8
    score = raw * (0.5 + 0.5 * importance) * recency * specificity
    relevance = round(100 * (1 - math.exp(-1.15 * score)))

    risk = sum(c["value"] for c in contribs if c["impact"] == "risk")
    opp = sum(c["value"] for c in contribs if c["impact"] == "opportunity")
    if risk > 0 and opp > 0 and min(risk, opp) / max(risk, opp) > 0.5:
        overall = "mixed"
    elif risk > opp:
        overall = "risk"
    elif opp > risk:
        overall = "opportunity"
    else:
        overall = "watch"

    return {
        "event_id": event["id"],
        "relevance": relevance,
        "score": round(score, 4),
        "impact": overall,
        "recency_days": round(days, 1) if days is not None else None,
        "specific": specific,
        "reasons": contribs[:5],
        "why": "; ".join(c["text"] for c in contribs[:2]) if contribs else "Слабая связь с профилем компании",
    }


def rank_events(ctx: dict, events: list[dict], *,
                min_relevance: int = 0, now: Optional[datetime] = None) -> list[dict]:
    if now is None:
        dates = [parse_date(e.get("published")) for e in events]
        dates = [d for d in dates if d]
        now = max(dates) if dates else datetime.now()
    out = []
    for ev in events:
        if ev.get("duplicate_of"):  # тот же сюжет из другого источника — уже в карточке-«голове»
            continue
        s = score_event(ctx, ev, now=now)
        if s["relevance"] < min_relevance:
            continue
        out.append({**s, "event": ev})
    out.sort(key=lambda x: (-x["relevance"], x["recency_days"] or 0))
    for i, item in enumerate(out, 1):
        item["rank"] = i
    return out

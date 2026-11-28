"""Объяснимое ранжирование. Сначала устанавливаем связь новости с бизнесом,
затем учитываем роль, давность, важность источника и обратную связь."""

from __future__ import annotations

import math
from collections import Counter
from datetime import datetime
from typing import Optional

from . import semantic as semantic_mod
from .activity import matches_activity_name
from .events import first_sentence, parse_date
from .taxonomy import SECTION_NAMES

HALF_LIFE_DAYS = 21.0
SEM_PARAMS = {"embeddings": (0.35, 1.0, 0.80), "lexical": (0.09, 1.8, 0.92)}
GENERAL_FACTORS = {"key_rate", "inflation", "labor", "economic_growth", "fx_rub", "bond_market"}
TRADE_FACTORS = {"import_costs", "export_access", "sanctions", "fx_regulation", "logistics"}
ECONOMY_WIDE_FACTORS = {"tax_burden", "budget", "compliance_legal", "cyber_risk", "tariffs"}
COMMODITY_FACTORS = {"oil_gas", "metals", "agri", "gold", "energy_fuel"}
FREIGHT_ACTIVITIES = ["49.2", "49.4", "50.2", "50.4", "51.2", "52"]
CONFIRMED_CHANNELS = {"product", "fts", "user_profile", "scale"}
COUNTRY_ALIASES = {
    "кнр": "китай", "китайская народная республика": "китай",
    "турецкая республика": "турция", "республика казахстан": "казахстан",
    "республика беларусь": "беларусь", "белоруссия": "беларусь",
    "объединённые арабские эмираты": "оаэ", "эмираты": "оаэ",
    "республика индия": "индия", "республика индонезия": "индонезия",
    "ес": "европа", "евросоюз": "европа", "европейский союз": "европа",
}
DIVERSITY_LAMBDA = 0.3   # штраф за похожесть на уже выбранные события (MMR)
DIVERSITY_POOL = 60
DIVERSITY_MAX_GAP = 10


def _country_key(name: str) -> str:
    key = " ".join(name.casefold().split())
    return COUNTRY_ALIASES.get(key, key)


def _matches_activity(code: object, prefixes: list[str]) -> bool:
    code = str(code or "")
    # Например, группа 49.4 включает 49.41 и 49.41.2.
    return any(code.startswith(p) for p in prefixes)


def _matches_semantic_okved(code: object, semantic_okveds: list[dict]) -> Optional[dict]:
    """Проверяет попадание кода ОКВЭД компании (или подкода) в топ-5 матрицы 546 ОКВЭД (BGE-M3)."""
    c = str(code or "").strip()
    if not c or not semantic_okveds:
        return None
    parts = c.split(".")
    if len(parts[0]) == 1 and parts[0].isdigit():
        c = "0" + c
    for item in semantic_okveds:
        sc = str(item.get("code") or "")
        if not sc:
            continue
        if c == sc or (len(sc) >= 4 and c.startswith(sc + ".")) or (len(c) >= 4 and sc.startswith(c + ".")):
            return item
    return None


def _impact(polarity: int, direction: float, mixed: bool) -> str:
    if direction == 0:
        return "uncertain"
    if mixed:
        return "mixed"
    return "opportunity" if polarity * direction > 0 else "risk"


def score_event(
    ctx: dict,
    event: dict,
    now: Optional[datetime] = None,
    semantic: Optional[dict] = None,
    feedback_prefs: Optional[dict] = None,
) -> dict:
    comp = ctx["company"]
    exposures = {e["factor"]: e for e in ctx["exposures"]}
    contribs: list[dict] = []
    evidence = event.get("ranking_evidence") or {}
    rejected = (event.get("triage") or {}).get("business_relevant") is False
    prefixes = [] if rejected else evidence.get("prefixes", event.get("okved_prefixes", []))
    sections = set() if rejected else set(evidence.get("sections", event.get("sectors", [])))
    code = comp.get("okved_code")
    section = comp.get("section")
    profile_countries = {_country_key(str(c)) for c in comp.get("fts_countries") or []}
    event_countries = evidence.get("countries", event.get("countries") or [])
    matched_countries = [c for c in evidence.get("trade_countries", []) if _country_key(c) in profile_countries]
    trade = evidence.get("trade", False)
    geographic_trade = trade and bool(matched_countries)
    foreign_only = bool(
        (event_countries and not matched_countries and not evidence.get("domestic_focus"))
        or evidence.get("global_non_domestic")
    )
    scope_matches = not rejected and not (foreign_only and trade)
    rule_match = scope_matches and _matches_activity(code, prefixes)
    title = event.get("title") or ""
    lead = first_sentence(event.get("summary") or "")
    activity_context = {
        "title_context": evidence.get("title_context", False),
        "lead_context": evidence.get("lead_context", False),
    }
    name_match = scope_matches and matches_activity_name(comp.get("okved"), code, title, lead, **activity_context)
    direct = rule_match or name_match
    broad_sector = bool(section and section in sections and not prefixes)
    freight_market = (
        evidence.get("freight_market") and _matches_activity(code, FREIGHT_ACTIVITIES)
        and (not event_countries or geographic_trade)
    )
    strength = 0
    matched_factors = set()
    business_action = not rejected and evidence.get("business_action", False)
    sem_okveds = [] if rejected else (event.get("semantic_okveds") or [])
    sem_okved_hit = (
        _matches_semantic_okved(code, sem_okveds)
        if (scope_matches and not rule_match and not name_match and (business_action or evidence.get("title_context")))
        else None
    )
    direct = direct or bool(sem_okved_hit)

    for f in event.get("factors", []):
        factor = f["factor"]
        e = exposures.get(factor)
        if rejected or not e or (f.get("by_model") and not f.get("model_confirmed")) or not f.get("in_focus", f.get("in_title", True)):
            continue
        channels = e.get("channels") or []
        if not channels:
            continue
        confirmed = any(c["kind"] in CONFIRMED_CHANNELS for c in channels)
        user_confirmed = any(c["kind"] == "user_profile" for c in channels)
        if factor == "key_rate" and (evidence.get("foreign_rate") or foreign_only):
            continue
        if factor in {"key_rate", "fx_cny"} and evidence.get("money_market"):
            if section != "K" and ctx.get("role") != "treasurer":
                continue
        if factor == "fx_cny":
            if not evidence.get("cny_market", True) or ("китай" not in profile_countries and section != "K"):
                continue
        elif factor in {"inflation", "economic_growth", "labor", "agri", "consumer_demand", "budget"} and foreign_only:
            continue
        elif factor in TRADE_FACTORS:
            if not (direct or geographic_trade and (not prefixes or factor == "fx_regulation")
                    or broad_sector and not event_countries
                    or factor == "logistics" and freight_market
                    or not prefixes and not event_countries and confirmed and trade):
                continue
        elif factor not in GENERAL_FACTORS and factor not in COMMODITY_FACTORS:
            economy_wide = factor in ECONOMY_WIDE_FACTORS and not prefixes and not sections
            if not (direct or broad_sector or economy_wide or factor == "tariffs" and freight_market
                    or (user_confirmed and not prefixes)):
                continue
        mult = e.get("role_multiplier", 1.0)
        value = e["weight"] * f["strength"]
        if value < 0.08:
            continue
        top = channels[0]
        matched_factors.add(factor)
        if factor == "fx_cny" and confirmed and "китай" in profile_countries and not evidence.get("money_market"):
            strength = 3
        else:
            strength = max(strength, 2 if confirmed else 1)
        impact = _impact(e["polarity"], f.get("direction", 0.0), e.get("mixed", False))
        contribs.append({
            "type": "factor",
            "factor": factor,
            "label": e["short"],
            "value": round(value, 3),
            "role_multiplier": mult,
            "impact": impact,
            "text": f"{e['label']}: {top['text']}",
            "event_signal": f.get("rationale"),
            "evidence": top.get("evidence", []),
            "channel_kind": top.get("kind"),
        })

    notice = event.get("verified_notice")
    if not rejected and notice and (comp.get("profile_flags") or {}).get("has_fts") \
            and _country_key(notice["country"]) in profile_countries:
        strength = 3
        contribs.append({
            "type": "country",
            "label": "Подтверждённая сфера действия",
            "value": 1.3,
            "impact": "risk",
            "text": f"Требование распространяется на операции ВЭД со страной «{notice['country']}»",
            "evidence": ["FTS_COUNTRY_NAME"],
        })

    if rule_match and (business_action or matched_factors):
        strength = 3
        contribs.append({"type": "subsector", "label": "Ваш вид деятельности", "value": 1.3,
                         "impact": "uncertain",
                         "text": f"Событие касается именно вашего вида деятельности (ОКВЭД {code}: {comp.get('okved')})",
                         "evidence": ["MAINOKVED_CODE"]})
    elif name_match:
        strength = max(strength, 2)
        contribs.append({"type": "subsector", "label": "Ваш вид деятельности", "value": 0.75,
                         "impact": "uncertain", "text": f"Тема новости совпадает с деятельностью из профиля: {comp['okved']}",
                         "evidence": ["MAINOKVED_NAME"]})
    elif sem_okved_hit:
        strength = max(strength, 2)
        contribs.append({"type": "subsector", "label": "Ваш вид деятельности", "value": 0.68,
                         "impact": "uncertain",
                         "text": f"Тема новости по смыслу соответствует вашему ОКВЭД {code}: {comp.get('okved')}",
                         "evidence": ["MAINOKVED_NAME"]})
    focused_sector = (broad_sector and matched_factors - GENERAL_FACTORS
                       or freight_market and matched_factors & {"logistics", "tariffs"})
    if focused_sector:
        strength = max(strength, 2)
        contribs.append({"type": "sector", "label": "Ваша отрасль", "value": 0.45, "impact": "uncertain",
                         "text": f"Событие касается отрасли «{SECTION_NAMES.get(section, section)}»",
                         "evidence": ["MAINOKVED_CODE"]})

    cps = ctx["counterparties"]
    for role_key, role_ru in (("suppliers", "поставщики"), ("customers", "покупатели")):
        hit = [
            c for c in cps.get(role_key, [])
            if scope_matches and (c.get("share") or 0) >= 0.05
            and (
                (_matches_activity(c.get("okved_code"), prefixes) and (business_action or matched_factors))
                or matches_activity_name(c.get("okved"), c.get("okved_code"), title, lead, **activity_context)
                or (business_action and _matches_semantic_okved(c.get("okved_code"), sem_okveds) is not None)
            )
        ]
        if hit:
            strength = max(strength, 1)
            names = ", ".join(c["id"] for c in hit[:3])
            contribs.append({"type": "counterparty", "label": f"Контрагенты ({role_ru})",
                             "value": 0.35, "impact": "uncertain",
                             "text": f"Событие касается вида деятельности контрагентов ({role_ru}): {names}",
                             "counterparties": [c["id"] for c in hit],
                             "evidence": ["payments:" + c["id"] for c in hit[:3]]})

    members = comp.get("group", {}).get("members", [])
    gsize = int(comp.get("group", {}).get("size") or 1)
    gh = [m for m in members if _matches_activity(m.get("okved_code"), prefixes)]
    if gh and strength and gsize <= 25 and not direct:
        contribs.append({"type": "group", "label": "Группа компаний", "value": 0.15, "impact": "uncertain",
                         "text": f"Касается вида деятельности компаний группы: {', '.join(m['id'] for m in gh[:3])}",
                         "evidence": ["GROUP_ID"]})

    if (direct or broad_sector) and strength and comp.get("region") in (event.get("regions") or []):
        contribs.append({"type": "region", "label": "Регион", "value": 0.10, "impact": "uncertain",
                         "text": f"Упоминается ваш регион: {comp['region']}", "evidence": ["REGION"]})

    if not rejected and geographic_trade and (direct or not prefixes or matched_factors & {"fx_regulation"}):
        strength = max(strength, 2)
        contribs.append({"type": "country", "label": "Страны ВЭД", "value": 0.45, "impact": "uncertain",
                         "text": f"Торговое событие связано со страной ВЭД: {', '.join(matched_countries[:3])}",
                         "evidence": ["FTS_COUNTRY_NAME"]})

    sim_min, z_min, pct_min = SEM_PARAMS.get((semantic or {}).get("mode"), SEM_PARAMS["lexical"])
    semantic_bonus = 0.0
    if strength and semantic and semantic["sim"] >= sim_min and semantic["z"] >= z_min and semantic["pct"] >= pct_min:
        semantic_bonus = 0.10
        contribs.append({"type": "semantic", "label": "Близость по смыслу", "value": semantic_bonus,
                         "impact": "uncertain",
                         "text": "Тема новости по смыслу близка профилю компании (отрасль, продукты, контрагенты)",
                         "evidence": ["MAINOKVED_NAME"], "similarity": round(semantic["sim"], 3),
                         "mode": semantic.get("mode")})

    contribs.sort(key=lambda c: -c["value"])
    # Убывающая отдача: 1-й вклад целиком, далее с весами 0.6, 0.4, 0.25.
    weights = [1.0, 0.6, 0.4, 0.25, 0.15]
    business_contribs = [c for c in contribs if c["type"] != "semantic"]
    raw = sum(c["value"] * w for c, w in zip(business_contribs, weights))
    role_values = sorted((c["value"] * c.get("role_multiplier", 1.0) for c in business_contribs), reverse=True)
    role_raw = sum(value * weight for value, weight in zip(role_values, weights))

    published = parse_date(event.get("published"))
    days = None
    recency = 1.0
    if published and now:
        days = max(0.0, (now - published).total_seconds() / 86400)
        recency = max(0.35, 0.5 ** (days / HALF_LIFE_DAYS))
    importance = event.get("importance", 0.5)
    importance_factor = 0.5 + 0.5 * importance
    specific = any(c["type"] in ("subsector", "sector", "counterparty", "country") for c in contribs)

    # Учёт обратной связи компании (лайки/дизлайки разборов и скрытия «не про мой бизнес»)
    feedback_factor = 1.0
    if feedback_prefs and strength:
        eid = event.get("id")
        if eid in (feedback_prefs.get("hidden_events") or set()):
            feedback_factor *= 0.35
        ev_mult = (feedback_prefs.get("event_multipliers") or {}).get(eid)
        if ev_mult is not None:
            feedback_factor *= float(ev_mult)
        fmults = feedback_prefs.get("factor_multipliers") or {}
        matched_fmults = [
            float(fmults[c["factor"]])
            for c in contribs
            if c.get("type") == "factor" and c.get("factor") in fmults
        ]
        if matched_fmults:
            feedback_factor *= sum(matched_fmults) / len(matched_fmults)
        feedback_factor = round(max(0.35, min(1.20, feedback_factor)), 3)
        if abs(feedback_factor - 1.0) >= 0.02:
            direction_note = "повышен" if feedback_factor > 1.0 else "снижен"
            contribs.append({
                "type": "feedback",
                "label": "Обратная связь",
                "value": round(abs(feedback_factor - 1.0) * 0.2, 3),
                "impact": "uncertain",
                "text": f"Приоритет {direction_note} с учётом прошлых оценок компании (×{feedback_factor:.2f})",
                "evidence": ["FEEDBACK"],
            })

    score = (role_raw + semantic_bonus) * importance_factor * recency * feedback_factor
    relevance = 0 if not strength else max(0, min(100, round(100 * (1 - math.exp(-1.15 * raw)))))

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

    priority_level = "high" if relevance >= 78 else "medium" if relevance >= 48 else "low"
    prio_ru = {"high": "Высокий приоритет", "medium": "Средний приоритет", "low": "Низкий приоритет"}[priority_level]
    top_chan = contribs[0]["label"] if contribs else "слабый фон"
    just_parts = [f"{prio_ru} ({relevance}/100): ведущий канал — {top_chan}"]
    if days is not None:
        just_parts.append(f"свежесть ×{recency:.2f}")
    if abs(feedback_factor - 1.0) >= 0.02:
        just_parts.append(f"обратная связь ×{feedback_factor:.2f}")

    return {
        "event_id": event["id"],
        "relevance": relevance,
        "relevance_tier": strength,
        "score": round(score, 4),
        "priority_level": priority_level,
        "priority_justification": " · ".join(just_parts),
        "score_breakdown": {
            "channel_raw": round(raw, 4),
            "importance_factor": round(importance_factor, 3),
            "recency_factor": round(recency, 3),
            "specificity_factor": 1.0,
            "role_channel_raw": round(role_raw, 4),
            "semantic_bonus": semantic_bonus,
            "feedback_factor": feedback_factor,
            "final_score": round(score, 4),
        },
        "impact": overall,
        "recency_days": round(days, 1) if days is not None else None,
        "specific": specific,
        "reasons": contribs[:5],
        "why": "; ".join(c["text"] for c in contribs[:2]) if contribs else "Слабая связь с профилем компании",
    }


def relevance_order(item: dict) -> tuple:
    days = item["recency_days"]
    return -item["score"], -item["relevance"], days if days is not None else math.inf


def _topics(item: dict) -> tuple[str, ...]:
    reasons = item.get("reasons")
    if reasons is None:
        return tuple(f["factor"] for f in item["event"].get("factors", [])[:2])
    factors = tuple(r["factor"] for r in reasons if r["type"] == "factor")[:2]
    return factors or (("activity",) if any(r["type"] == "subsector" for r in reasons) else ())


def diversify(items: list[dict], lam: float = DIVERSITY_LAMBDA, pool: int = DIVERSITY_POOL) -> list[dict]:
    """Учитывает похожесть и охват тем (MMR по пулу кандидатов)."""
    head, tail = list(items[:pool]), list(items[pool:])
    topics = {id(x): _topics(x) for x in head}
    sigs = {key: frozenset(topic) for key, topic in topics.items()}
    coverage: Counter[str] = Counter()
    chosen: list[dict] = []
    while head:
        max_rem = max(x["relevance"] for x in head)

        def priority(x):
            return x.get("score", x["relevance"]) if chosen else x["relevance"]

        def adjusted(x):
            sx = sigs[id(x)]
            topic = topics[id(x)]
            if not topic:
                return priority(x)
            sim = max((len(sx & sigs[id(c)]) / len(sx | sigs[id(c)]) for c in chosen if sx | sigs[id(c)]), default=0.0)
            remaining = (1 - lam) ** coverage[topic[0]]
            return priority(x) * min(1 - lam * sim, remaining)

        candidates = [x for x in head if max_rem - x["relevance"] <= DIVERSITY_MAX_GAP]
        best = max(candidates, key=adjusted)
        head.remove(best)
        if best is not max(candidates, key=priority):
            best["diversified"] = True
            best["priority_justification"] = (
                f"{best.get('priority_justification', '')}, поднято для охвата разных тем".lstrip(", ")
            )
        chosen.append(best)
        if best_topics := topics[id(best)]:
            coverage[best_topics[0]] += 1
    return chosen + tail


def rank_events(
    ctx: dict,
    events: list[dict],
    *,
    min_relevance: int = 0,
    now: Optional[datetime] = None,
    use_semantic: bool = True,
    diverse: bool = True,
    feedback_prefs: Optional[dict] = None,
) -> list[dict]:
    if now is None:
        dates = [parse_date(e.get("published")) for e in events]
        dates = [d for d in dates if d]
        now = max(dates) if dates else datetime.now()
    sem: dict[str, dict] = {}
    if use_semantic and semantic_mod.ENABLED:
        pool = [e for e in events if not e.get("duplicate_of")]
        if len(pool) >= semantic_mod.MIN_POOL:
            sims, how = semantic_mod.similarities(ctx, pool)
            sem = {k: {**v, "mode": how} for k, v in semantic_mod.standardize(sims).items()}
    out = []
    for ev in events:
        if ev.get("duplicate_of"):  # тот же сюжет из другого источника — уже в карточке-«голове»
            continue
        s = score_event(ctx, ev, now=now, semantic=sem.get(ev["id"]), feedback_prefs=feedback_prefs)
        if s["relevance"] < min_relevance:
            continue
        out.append({**s, "event": ev})
    out.sort(key=relevance_order)
    if diverse:
        out = diversify(out)
    for i, item in enumerate(out, 1):
        item["rank"] = i
    return out

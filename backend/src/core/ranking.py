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

from . import semantic as semantic_mod
from .events import parse_date
from .taxonomy import SECTION_NAMES

HALF_LIFE_DAYS = 21.0
SECTOR_ONLY_VALUE = 0.3   # отрасль совпала, экономического сигнала в новости нет
SECTOR_FULL_VALUE = 0.55  # отрасль совпала и в новости сильный сигнал
# Смысловая близость учитывается только у заметного «выброса» в пуле: z-оценка и перцентиль.
# Для словарного режима (до загрузки модели) пороги строже: он шумнее модельного.
SEM_PARAMS = {"embeddings": (1.0, 0.8, 0.15, 0.40), "lexical": (1.8, 0.92, 0.10, 0.25)}
DIVERSITY_LAMBDA = 0.3   # штраф за похожесть на уже выбранные события (MMR)
DIVERSITY_POOL = 60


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
    gsize = int(comp.get("group", {}).get("size") or 1)
    gh = [m for m in members if m.get("section") in ev_secs and m.get("section") != sec]
    # Не поднимаем несвязанный бытовой/внешний шум без экономических факторов через огромные группы (>30 юрлиц)
    if gh and (event.get("factors") or gsize <= 25):
        g_val = 0.25 if (event.get("factors") and gsize <= 25) else (0.12 if event.get("factors") else 0.08)
        contribs.append({"type": "group", "label": "Группа компаний", "value": g_val, "impact": "uncertain",
                         "text": f"Касается отрасли компаний вашей группы: {', '.join(m['id'] for m in gh[:3])}",
                         "evidence": ["GROUP_ID"]})

    if comp.get("region") and comp["region"] in event.get("regions", []):
        contribs.append({"type": "region", "label": "Регион", "value": 0.3, "impact": "uncertain",
                         "text": f"Упоминается ваш регион: {comp['region']}", "evidence": ["REGION"]})

    # Динамическое сопоставление стран ВЭД компании (Китай, Турция, Казахстан, ОАЭ, Беларусь, Индия, Европа…)
    ev_countries = event.get("countries") or []
    comp_countries = comp.get("fts_countries") or []
    if ev_countries and comp_countries:
        comp_low = [str(c).lower() for c in comp_countries]
        matched_countries = [
            ec for ec in ev_countries
            if any(ec.lower() in cl or cl in ec.lower() for cl in comp_low)
        ]
        if matched_countries:
            contribs.append({
                "type": "country",
                "label": "Страны ВЭД",
                "value": 0.45,
                "impact": "uncertain",
                "text": f"Затронута страна ВЭД компании: {', '.join(matched_countries[:3])}",
                "evidence": ["FTS_COUNTRY_NAME"],
            })

    z_min, pct_min, v_min, v_max = SEM_PARAMS.get((semantic or {}).get("mode"), SEM_PARAMS["lexical"])
    if semantic and semantic["z"] >= z_min and semantic["pct"] >= pct_min:
        value = v_min + (v_max - v_min) * min(1.0, (semantic["z"] - z_min) / 1.5)
        contribs.append({"type": "semantic", "label": "Близость по смыслу", "value": round(value, 3),
                         "impact": "uncertain",
                         "text": "Тема новости по смыслу близка профилю компании (отрасль, продукты, контрагенты)",
                         "evidence": ["MAINOKVED_NAME"], "similarity": round(semantic["sim"], 3),
                         "mode": semantic.get("mode")})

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
    importance_factor = 0.5 + 0.5 * importance
    # Специфичность: событие про вашу отрасль/контрагентов важнее общего макрофона,
    # который одинаково касается всех — так лента у разных компаний действительно разная.
    specific = any(c["type"] in ("subsector", "sector", "counterparty", "group", "region", "country") for c in contribs)
    specificity = 1.2 if specific else 0.8

    # Учёт обратной связи компании (лайки/дизлайки разборов и скрытия «не про мой бизнес»)
    feedback_factor = 1.0
    if feedback_prefs:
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

    score = raw * importance_factor * recency * specificity * feedback_factor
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

    priority_level = "high" if relevance >= 78 else "medium" if relevance >= 48 else "low"
    prio_ru = {"high": "Высокий приоритет", "medium": "Средний приоритет", "low": "Низкий приоритет"}[priority_level]
    top_chan = contribs[0]["label"] if contribs else "слабый фон"
    just_parts = [f"{prio_ru} ({relevance}/100): ведущий канал — {top_chan}"]
    if specific:
        just_parts.append("прямая привязка к отрасли/контрагентам (×1.2)")
    if days is not None:
        just_parts.append(f"свежесть ×{recency:.2f}")
    if abs(feedback_factor - 1.0) >= 0.02:
        just_parts.append(f"обратная связь ×{feedback_factor:.2f}")

    return {
        "event_id": event["id"],
        "relevance": relevance,
        "score": round(score, 4),
        "priority_level": priority_level,
        "priority_justification": " · ".join(just_parts),
        "score_breakdown": {
            "channel_raw": round(raw, 4),
            "importance_factor": round(importance_factor, 3),
            "recency_factor": round(recency, 3),
            "specificity_factor": specificity,
            "feedback_factor": feedback_factor,
            "final_score": round(score, 4),
        },
        "impact": overall,
        "recency_days": round(days, 1) if days is not None else None,
        "specific": specific,
        "reasons": contribs[:5],
        "why": "; ".join(c["text"] for c in contribs[:2]) if contribs else "Слабая связь с профилем компании",
    }


def _signature(item: dict) -> frozenset:
    ev = item["event"]
    return frozenset([f["factor"] for f in ev.get("factors", [])[:2]] + ["sec:" + x for x in ev.get("sectors", [])])


def diversify(items: list[dict], lam: float = DIVERSITY_LAMBDA, pool: int = DIVERSITY_POOL) -> list[dict]:
    """MMR: следующий элемент — лучший по relevance·(1 − λ·похожесть на уже выбранные).

    Похожесть — доля общих факторов и отраслей. Лента не превращается в десять новостей про ставку,
    а самое значимое событие остаётся первым. Сами значения relevance не меняются."""
    head, tail = list(items[:pool]), items[pool:]
    sigs = {id(x): _signature(x) for x in head}
    chosen: list[dict] = []
    while head:
        max_rem = max(x["relevance"] for x in head)
        def adj(x):
            sx = sigs[id(x)]
            sim = max((len(sx & sigs[id(c)]) / len(sx | sigs[id(c)]) for c in chosen if sx | sigs[id(c)]), default=0.0)
            return x["relevance"] * (1 - lam * sim)
        best = max(head, key=adj)
        head.remove(best)
        if best["relevance"] < max_rem:
            best["diversified"] = True
            best["priority_justification"] = (
                f"{best.get('priority_justification', '')}, поднято для охвата разных тем".lstrip(", ")
            )
        chosen.append(best)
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
    out.sort(key=lambda x: (-x["relevance"], x["recency_days"] or 0))
    if diverse:
        out = diversify(out)
    for i, item in enumerate(out, 1):
        item["rank"] = i
    return out

"""
Детерминированный аналитик на правилах (Playbook-based Fallback Synthesizer).

Используется в двух сценариях:
  1. Фаза 1 двухэтапного разбора (мгновенный черновик < 1 с до завершения LLM-синтеза).
  2. Полный fallback при недоступности LLM, исчерпании дневного бюджета или ремонте пустых секций.
"""

from __future__ import annotations

import re

from ..core.taxonomy import FACTORS
from ..core.text_utils import is_readable_prose
from .playbook import play, scenarios

IMPACT_RU = {
    "risk": "Риск",
    "opportunity": "Возможность",
    "mixed": "Риски и возможности",
    "watch": "Под наблюдением",
    "uncertain": "Под наблюдением",
}


def map_company_fields_to_evidence(fields: list[str], evidence: dict[str, dict]) -> list[str]:
    """Сопоставляет имена полей скоринга с идентификаторами доказательств (F:*, C:*)."""
    out: list[str] = []
    for f in fields:
        if f.startswith("payments:"):
            cid = "C:" + f.split(":", 1)[1]
            if cid in evidence:
                out.append(cid)
            continue
        for k, v in evidence.items():
            if v["type"] == "company" and (f in str(v.get("field")) or str(v.get("field")) in f):
                out.append(k)
    return out


def synthesize_deterministic(st: dict) -> dict:
    """Строит полный структурированный 6-блочный разбор на основе правил и playbook."""
    ev, ctx, rel, E = st["event"], st["ctx"], st["relevance"], st["evidence"]
    role = st["role"]
    factor_reasons = [r for r in rel["reasons"] if r["type"] == "factor"]
    top = factor_reasons[0] if factor_reasons else None
    impact = rel["impact"] if rel["impact"] in IMPACT_RU else "watch"

    facts = [
        {"text": s, "origin": "fact", "evidence": ["N1"]}
        for s in (ev.get("key_facts") or [ev["title"]])[:3]
    ]

    why = []
    for r in rel["reasons"][:4]:
        ev_ids = map_company_fields_to_evidence(r.get("evidence", []), E)
        if r.get("factor") and f"X:{r['factor']}" in E:
            ev_ids.append(f"X:{r['factor']}")
        why.append({"text": r["text"], "origin": "ai", "evidence": sorted(set(ev_ids)) or ["N1"]})

    risks, opps = [], []
    for r in factor_reasons[:4]:
        imp = r["impact"]
        p = play(r["factor"], "opportunity" if imp == "opportunity" else "risk")
        bank_ids = [
            k
            for k, v in E.items()
            if v["type"] == "bank_research"
            and not v.get("stale")
            and r["factor"] in (st["bank"][int(k[1:]) - 1].get("factors", []))
        ][:2]
        text = p["consequence"]
        if imp in ("uncertain", "mixed"):
            text = "При неблагоприятном развитии: " + text[0].lower() + text[1:]
        item = {
            "text": text,
            "mechanism": p["mechanism"],
            "origin": "ai",
            "severity": "high" if r["value"] > 0.55 else "medium" if r["value"] > 0.3 else "low",
            "horizon": "1–3 месяца",
            "evidence": ["N1", f"X:{r['factor']}"] + bank_ids,
        }
        (opps if imp == "opportunity" else risks).append(item)
        if imp == "mixed":
            p2 = play(r["factor"], "opportunity")
            opps.append({**item, "text": p2["consequence"], "mechanism": p2["mechanism"]})

    by_rel: dict[str, list] = {}
    for h in st.get("cp_hits", []):
        by_rel.setdefault(h["relation"], []).append(h)
    rel_acc = {
        "поставщик": "ключевых поставщиков",
        "покупатель": "ключевых покупателей",
        "компания группы": "компании группы",
    }
    for relname, hs in list(by_rel.items())[:2]:
        fl = sorted({FACTORS[f["factor"]]["short"] for h in hs for f in h["factors"]})
        who = ", ".join(f"{h['id']} ({h.get('section_name') or h.get('okved')})" for h in hs[:3])
        risks.append(
            {
                "text": (
                    f"Косвенный канал через {rel_acc.get(relname, relname)}: {who}"
                    f"{' — ' + ', '.join(fl) if fl else ''}. Возможны изменения цен, сроков "
                    f"или объёмов по этим контрагентам"
                ),
                "mechanism": "событие → отрасль контрагента → условия поставок/оплаты",
                "origin": "ai",
                "severity": "medium",
                "horizon": "1–6 месяцев",
                "evidence": [f"C:{h['id']}" for h in hs[:3]] + ["N1"],
            }
        )

    bank_items = []
    for k, v in E.items():
        if v["type"] != "bank_research":
            continue
        quotes = [q for q in (v.get("view_quotes") or []) if is_readable_prose(q)]
        if not quotes:
            first = next(
                (x for x in re.split(r"(?<=[.!?])\s+", v["text"]) if is_readable_prose(x) and len(x) > 40),
                None,
            )
            if not first:
                continue
            quotes = [first[:300]]
        note = " (отчёт устарел — использовать с осторожностью)" if v.get("stale") else ""
        bank_items.append({"text": quotes[0] + note, "origin": "bank", "evidence": [k]})
        if len(bank_items) >= 3:
            break

    actions, seen = [], set()
    lens_order = {role: 0}
    for r in factor_reasons[:3]:
        imp = "opportunity" if r["impact"] == "opportunity" else "risk"
        p = play(r["factor"], imp)
        for text, owner in sorted(p["actions"], key=lambda a: lens_order.get(a[1], 1)):
            if text in seen:
                continue
            seen.add(text)
            actions.append(
                {
                    "text": text,
                    "owner_role": owner,
                    "priority": "high" if owner == role else "medium",
                    "origin": "ai",
                    "evidence": [f"X:{r['factor']}", "N1"],
                }
            )
        for prod in p["products"][:1]:
            if prod not in seen and not any(prod.startswith(x) for x in ctx["company"]["products"]):
                seen.add(prod)
                actions.append(
                    {
                        "text": f"Обсудить с менеджером Альфа-Банка: {prod}",
                        "owner_role": role,
                        "priority": "medium",
                        "origin": "ai",
                        "product": prod,
                        "evidence": [f"X:{r['factor']}"],
                    }
                )
    actions = actions[:5]

    scen = []
    if top:
        scen = [{"name": n, "trigger": t, "effect": e} for n, t, e in scenarios(top["factor"])]

    questions = []
    for r in factor_reasons[:2]:
        questions += play(r["factor"], r["impact"]).get("questions", [])
    questions += ctx.get("data_quality", [])

    label = top["label"] if top else (rel["reasons"][0]["label"] if rel["reasons"] else "Фон")
    if top:
        core = play(top["factor"], "opportunity" if top["impact"] == "opportunity" else "risk")["consequence"]
    else:
        core = ev["title"]
    core = re.split(r"[:;]", core)[0]
    headline = f"{IMPACT_RU[impact]} · {label}: {core[:160]}"

    # Многофакторная связка: событие × несколько экспозиций × позиция банка.
    if len(factor_reasons) >= 2:
        labels = ", ".join(r["label"] for r in factor_reasons[:3])
        why.append(
            {
                "text": (
                    f"Событие действует на компанию одновременно по нескольким каналам ({labels}) — "
                    f"эффекты складываются, а не компенсируют друг друга"
                ),
                "origin": "ai",
                "evidence": [f"X:{r['factor']}" for r in factor_reasons[:3] if f"X:{r['factor']}" in E]
                or ["N1"],
            }
        )

    return {
        "headline": headline,
        "impact": impact,
        "severity": "high" if rel["relevance"] >= 75 else "medium" if rel["relevance"] >= 50 else "low",
        "horizon": "1–3 месяца",
        "what_happened": {
            "summary": ev.get("summary") or ev["title"],
            "facts": facts,
            "unknowns": ["Источник не раскрывает влияние на конкретные контракты компании"],
        },
        "why_it_matters": why,
        "consequences": {"risks": risks[:4], "opportunities": opps[:3]},
        "bank_view": {"items": bank_items},
        "actions": actions,
        "scenarios": scen,
        "open_questions": list(dict.fromkeys(questions))[:4],
    }

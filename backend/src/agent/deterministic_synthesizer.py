"""
Детерминированный аналитик на правилах (Playbook-based Fallback Synthesizer).

Используется в двух сценариях:
  1. Фаза 1 двухэтапного разбора (мгновенный черновик < 1 с до завершения LLM-синтеза).
  2. Полный fallback при недоступности LLM, исчерпании дневного бюджета или ремонте пустых секций.
"""

from __future__ import annotations

import re

from ..core.taxonomy import FACTORS
from ..core.text_utils import is_readable_prose, tidy_quote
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
        # В карточке профиля код и название деятельности хранятся в одном доказательстве.
        if f == "MAINOKVED_NAME":
            f = "MAINOKVED_CODE"
        if f.startswith("payments:"):
            cid = "C:" + f.split(":", 1)[1]
            if cid in evidence:
                out.append(cid)
            continue
        for k, v in evidence.items():
            if v["type"] == "company" and (f in str(v.get("field")) or str(v.get("field")) in f):
                out.append(k)
    return out


_VED_FACTORS = frozenset({"fx_rub", "fx_cny", "import_costs", "export_access"})
_CHINA_RE = re.compile(r"китай|кнр|юан|cny", re.I)
_DEBT_RE = re.compile(r"ковенант|долг|транш|кредит|рефинансир|своп|плавающ", re.I)
_VED_ACTION_RE = re.compile(r"валютн|импорт|экспорт|вэд|форвард|аккредитив", re.I)
_DEPOSIT_RE = re.compile(r"депозит|излишк|ликвидност|размещен|неснижаем", re.I)


def _profile_flags(ctx: dict) -> dict:
    comp = ctx.get("company") or {}
    flags = comp.get("profile_flags")
    if isinstance(flags, dict):
        return flags
    products = " ".join(comp.get("products") or []).lower()
    countries = comp.get("fts_countries") or []
    cps = ctx.get("counterparties") or {}
    return {
        "has_fts": bool(countries),
        "has_china_fts": any("китай" in str(c).lower() for c in countries),
        "has_credit": any(k in products for k in ("кредит", "лизинг", "овердрафт")),
        "has_deposits": any(k in products for k in ("депозит", "рко")),
        "has_suppliers": bool(cps.get("suppliers")),
        "has_customers": bool(cps.get("customers")),
        "has_group": (comp.get("group") or {}).get("size", 1) > 1,
    }


def check_action_applicability(
    text: str,
    *,
    product: str | None = None,
    factor: str | None = None,
    ctx: dict,
) -> tuple[bool, str, str, str]:
    """Проверяет условия применимости рекомендации или продукта банка к профилю компании.

    Возвращает `(keep, status, condition_text, adjusted_text)`:
      * `status`: `"confirmed"` | `"conditional"` | `"inapplicable"`.
      * Если условие критично и не выполнено (напр. расчёты в юанях без Китая в ФТС,
        или продукт хеджирования долга без кредитных продуктов) — продукт/действие отбрасывается
        (`keep=False`) либо явно оговаривается условием применимости.
    """
    flags = _profile_flags(ctx)
    combined = f"{text} {product or ''}"
    is_product = bool(product)

    # 1. Операции с Китаем / юанем — только при наличии Китая в ФТС
    if factor == "fx_cny" or _CHINA_RE.search(combined):
        if flags.get("has_china_fts"):
            return True, "confirmed", "Подтверждена торговля с Китаем по данным ФТС (FTS_COUNTRY_NAME)", text
        return False, "inapplicable", "В данных ФТС компании нет операций с Китаем", text

    # 2. ВЭД / импорт / экспорт / валютное хеджирование
    if factor in ("fx_rub", "import_costs", "export_access") or _VED_ACTION_RE.search(combined):
        if flags.get("has_fts"):
            countries = ", ".join((ctx.get("company") or {}).get("fts_countries") or []) or "ФТС"
            return True, "confirmed", f"Подтверждена запись о ВЭД в базе ФТС ({countries})", text
        if is_product:
            return False, "inapplicable", "Прямая ВЭД не подтверждена в базе ФТС — продукт требует уточнения", text
        cond = "При наличии валютных или импортных контрактов (в базе ФТС не подтверждено)"
        adjusted = f"{cond}: {text[0].lower()}{text[1:]}" if not text.lower().startswith("при наличии") else text
        return True, "conditional", cond, adjusted

    # 3. Долговые / процентные рекомендации и продукты (кредиты, свопы, ковенанты)
    if _DEBT_RE.search(combined) and not _DEPOSIT_RE.search(combined):
        if flags.get("has_credit"):
            return True, "confirmed", "Есть кредитные или лизинговые продукты в Альфа-Банке", text
        if is_product:
            return False, "inapplicable", "Кредитные/лизинговые продукты в банке не зафиксированы", text
        cond = "При наличии кредитов или лизинга (в Альфа-Банке не зафиксировано)"
        adjusted = f"{cond}: {text[0].lower()}{text[1:]}" if not text.lower().startswith("при наличии") else text
        return True, "conditional", cond, adjusted

    # 4. Депозитные / казначейские рекомендации по ликвидности
    if _DEPOSIT_RE.search(combined):
        if flags.get("has_deposits"):
            return True, "confirmed", "Есть депозитные продукты в Альфа-Банке (CL_PRODUCT_DEP_MARK)", text
        cond = "При наличии свободной ликвидности на счетах"
        adjusted = f"{cond}: {text[0].lower()}{text[1:]}" if not text.lower().startswith("при наличии") else text
        return True, "conditional", cond, adjusted

    # 5. Общие операционные рекомендации — привязаны к ОКВЭД / профилю
    okved = (ctx.get("company") or {}).get("okved_code") or "профилю"
    return True, "confirmed", f"Применимо по профилю деятельности (ОКВЭД {okved})", text


def synthesize_deterministic(st: dict) -> dict:
    """Строит полный структурированный 6-блочный разбор на основе правил и playbook."""
    ev, ctx, rel, E = st["event"], st["ctx"], st["relevance"], st["evidence"]
    role = st["role"]
    flags = _profile_flags(ctx)
    comp = ctx.get("company") or {}
    okved_desc = f"ОКВЭД {comp.get('okved_code') or 'н/д'} («{(comp.get('okved') or 'основная деятельность')[:64]}»)"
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
        if r["type"] == "subsector" and "N1" in E:
            ev_ids.append("N1")
        txt = r["text"]
        if r.get("type") == "factor" and "ОКВЭД" not in txt and r.get("channel_kind") == "sector":
            txt = f"{txt} (привязка к деятельности: {okved_desc})"
        why.append({"text": txt, "origin": "ai", "evidence": sorted(set(ev_ids)) or ["N1"]})

    if not why:
        why.append({
            "text": "По сведениям о компании прямое влияние события пока не подтверждено.",
            "origin": "ai",
            "evidence": ["N1", *(["F:okved"] if "F:okved" in E else [])],
        })

    risks, opps = [], []
    extra_questions: list[str] = []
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
        # Не приписываем компании прямой ВЭД/импорт/экспорт, если данных ФТС нет
        if r["factor"] in _VED_FACTORS and not flags.get("has_fts"):
            text = (
                "Косвенный отраслевой эффект (прямых данных ФТС о ВЭД и закупках компании нет): "
                + text[0].lower()
                + text[1:]
            )
            extra_questions.append(
                "Есть ли у компании прямые или косвенные валютные/импортные закупки по этому направлению?"
            )
        elif r["factor"] == "fx_cny" and not flags.get("has_china_fts"):
            text = (
                "Косвенный эффект через отрасль (торговля с Китаем в ФТС не зафиксирована): "
                + text[0].lower()
                + text[1:]
            )
        elif imp in ("uncertain", "mixed"):
            text = "При неблагоприятном развитии по затронутому контуру: " + text[0].lower() + text[1:]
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
                    f"{' — ' + ', '.join(fl) if fl else ''}. Эффект ограничен контуром расчётов и поставок "
                    f"по этим контрагентам (без переноса на весь бизнес)"
                ),
                "mechanism": "событие → отрасль контрагента → условия поставок/оплаты по конкретному контуру",
                "origin": "ai",
                "severity": "medium",
                "horizon": "1–6 месяцев",
                "evidence": [f"C:{h['id']}" for h in hs[:3]] + ["N1"],
            }
        )

    if not risks and not opps and "F:okved" in E and any(r["type"] == "subsector" for r in rel["reasons"]):
        risks.append({
            "text": "Если событие затронет операции по указанному виду деятельности, "
                    "компании может потребоваться пересмотреть порядок этих операций и оценить расходы на изменения.",
            "mechanism": "событие в подотрасли → применимость к операциям → расходы на адаптацию",
            "origin": "ai",
            "severity": "low",
            "horizon": "после уточнения применимости",
            "evidence": ["N1", "F:okved"],
        })

    bank_items = []
    seen_bank_titles: set[str] = set()
    for k, v in E.items():
        if v["type"] != "bank_research":
            continue
        title = str(v.get("title") or "")
        if title and title in seen_bank_titles:
            continue
        quotes = [tidy_quote(q) for q in (v.get("view_quotes") or []) if is_readable_prose(q)]
        if not quotes:
            first = next(
                (tidy_quote(x) for x in re.split(r"(?<=[.!?])\s+", v["text"]) if is_readable_prose(x) and len(x) > 40),
                None,
            )
            if not first:
                continue
            quotes = [first[:300]]
        if title:
            seen_bank_titles.add(title)
        note = " (отчёт устарел — использовать с осторожностью)" if v.get("stale") else ""
        bank_items.append({"text": quotes[0] + note, "origin": "bank", "evidence": [k]})
        if len(bank_items) >= 2:
            break

    actions, seen = [], set()
    lens_order = {role: 0}
    for r in factor_reasons[:3]:
        imp = "opportunity" if r["impact"] == "opportunity" else "risk"
        p = play(r["factor"], imp)
        for text, owner in sorted(p["actions"], key=lambda a: lens_order.get(a[1], 1)):
            keep, app_status, app_cond, adjusted = check_action_applicability(
                text, factor=r["factor"], ctx=ctx
            )
            if not keep or adjusted in seen:
                continue
            seen.add(adjusted)
            actions.append(
                {
                    "text": adjusted,
                    "owner_role": owner,
                    "priority": "high" if (owner == role and app_status == "confirmed") else "medium",
                    "origin": "ai",
                    "applicability": {"status": app_status, "condition": app_cond},
                    "evidence": [f"X:{r['factor']}", "N1"],
                }
            )
        for prod in p["products"][:1]:
            if prod in seen or any(prod.startswith(x) for x in comp.get("products") or []):
                continue
            keep, app_status, app_cond, _ = check_action_applicability(
                prod, product=prod, factor=r["factor"], ctx=ctx
            )
            if not keep:
                continue
            seen.add(prod)
            actions.append(
                {
                    "text": f"Обсудить с менеджером Альфа-Банка: {prod}",
                    "owner_role": role,
                    "priority": "medium",
                    "origin": "ai",
                    "product": prod,
                    "applicability": {"status": app_status, "condition": app_cond},
                    "evidence": [f"X:{r['factor']}"],
                }
            )
    if not actions:
        # Гарантируем минимум одно применимое проверочное действие, если все шаблоны отфильтрованы по условиям
        ev_id = f"X:{top['factor']}" if top and f"X:{top['factor']}" in E else "N1"
        actions.append(
            {
                "text": f"Проверить фактическую долю затронутого контура в выручке и закупках ({okved_desc}) перед принятием решений",
                "owner_role": role,
                "priority": "medium",
                "origin": "ai",
                "applicability": {"status": "confirmed", "condition": f"Проверочный шаг по {okved_desc}"},
                "evidence": [ev_id, "N1"] if ev_id != "N1" else ["N1"],
            }
        )
    actions = actions[:5]

    scen = []
    if top:
        scen = [{"name": n, "trigger": t, "effect": e} for n, t, e in scenarios(top["factor"])]

    questions = []
    for r in factor_reasons[:2]:
        questions += play(r["factor"], r["impact"]).get("questions", [])
    questions += extra_questions
    questions += ctx.get("data_quality", [])

    label = top["label"] if top else (rel["reasons"][0]["label"] if rel["reasons"] else "Фон")
    if top:
        core = play(top["factor"], "opportunity" if top["impact"] == "opportunity" else "risk")["consequence"]
    else:
        core = ev["title"]
    core = re.split(r"[:;]", core)[0]
    headline = f"{IMPACT_RU[impact]} · {label}: {core[:160]}"

    # Многофакторная связка: учитываем знаки каналов и не переносим один индикатор на весь бизнес.
    if len(factor_reasons) >= 2:
        labels = ", ".join(r["label"] for r in factor_reasons[:3])
        imps = {r["impact"] for r in factor_reasons[:3]}
        if imps <= {"risk"} or imps <= {"opportunity"}:
            relation_note = "каналы действуют в одном направлении, но каждый затрагивает свой контур бизнеса"
        else:
            relation_note = "каналы разнонаправлены и частично компенсируют друг друга по разным контурам бизнеса"
        why.append(
            {
                "text": f"Событие затрагивает несколько факторов ({labels}): {relation_note}",
                "origin": "ai",
                "evidence": [f"X:{r['factor']}" for r in factor_reasons[:3] if f"X:{r['factor']}" in E]
                or ["N1"],
            }
        )

    # Приоритизируем действия под выбранную роль пользователя (сначала шаги его роли, затем общие и продукты)
    cur_role = st.get("role") or ctx.get("role") or ""
    actions.sort(
        key=lambda a: (
            1 if a.get("product") else 0,
            0 if a.get("owner_role") == cur_role else 1,
            0 if a.get("priority") == "high" else 1,
        )
    )

    # Исключаем вопросы, на которые пользователь уже ответил в «Уточнить профиль бизнеса»
    ovr = (ctx.get("company") or {}).get("user_overrides") or {}
    filtered_q: list[str] = []
    for q in dict.fromkeys(questions):
        ql = q.lower()
        if ("has_credit" in ovr or "floating_rate" in ovr) and re.search(r"кредит|плавающ|лизинг", ql):
            continue
        if (ovr.get("trade_mode") or ovr.get("import_share_pct") is not None) and re.search(r"доля (?:закупок|импорта)|прямые или косвенные валютные", ql):
            continue
        if (ovr.get("currencies") or ovr.get("fx_revenue_share_pct") is not None or ovr.get("trade_mode") == "domestic") and re.search(r"номинирован\w* в валют|валютн\w* выручк|доля выручки валютн", ql):
            continue
        filtered_q.append(q)

    return {
        "headline": headline,
        "impact": impact,
        "severity": "high" if rel["relevance"] >= 75 else "medium" if rel["relevance"] >= 50 else "low",
        "horizon": "1–3 месяца",
        "what_happened": {
            "summary": ev.get("summary") or ev["title"],
            "facts": facts,
            "unknowns": ["Источник не раскрывает долю затронутого контура в конкретных контрактах и закупках компании"],
        },
        "why_it_matters": why,
        "consequences": {"risks": risks[:4], "opportunities": opps[:3]},
        "bank_view": {"items": bank_items},
        "actions": actions,
        "scenarios": scen,
        "open_questions": filtered_q[:4],
    }

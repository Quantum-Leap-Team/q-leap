"""
Движок бизнес-контекста компании (п.1 задачи кейса).

Превращает строку enriched-профиля + граф платежей + группу компаний в
объяснимую «карту экспозиций»: через какие каналы (факторы) внешние события
доходят до конкретной компании, с какой силой и в какую сторону.

Каждый вклад в экспозицию (channel) содержит человекочитаемое объяснение и
ссылку на поле данных, из которого он выведен. Это и есть «признаки компании,
повлиявшие на вывод» (критерий 12): их можно показать пользователю и жюри.

Никакой LLM здесь не используется — результат детерминирован и воспроизводим.
"""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from typing import Any, Optional

from .data import DataStore, as_float, as_list, clean, flag, get_store
from .taxonomy import (
    BASIS_LABELS, load_factor_basis,
    FACTORS, ROLE_LENSES, SECTION_NAMES, okved_division, okved_section, sector_sensitivity,
)

# Факторы, рост которых для покупателя означает удорожание поставок.
COST_FACTORS = {
    "metals", "oil_gas", "agri", "import_costs", "fx_rub", "fx_cny", "inflation",
    "labor", "logistics", "tax_burden", "sanctions", "key_rate", "tariffs", "energy_fuel",
}

EXPORT_DIVISIONS = {"06", "07", "08", "19", "20", "24", "16", "17"}
EXPORT_SECTIONS = {"A", "B"}


def fmt_rub(v: Optional[float]) -> str:
    if v is None:
        return "н/д"
    v = float(v)
    if abs(v) >= 1e9:
        return f"{v / 1e9:,.1f} млрд ₽".replace(",", " ").replace(".", ",")
    if abs(v) >= 1e6:
        return f"{v / 1e6:,.0f} млн ₽".replace(",", " ")
    return f"{v:,.0f} ₽".replace(",", " ")


def _short(name: Optional[str], n: int = 48) -> str:
    name = name or "н/д"
    return name if len(name) <= n else name[: n - 1].rstrip() + "…"


# Факторы, которые реально «передаются» по цепочке контрагентов.
PROPAGATING = {"metals", "oil_gas", "agri", "import_costs", "fx_rub", "fx_cny", "logistics",
               "sanctions", "consumer_demand", "construction", "export_access", "budget"}


def _headcount_upper(grad: Any) -> Optional[int]:
    if not isinstance(grad, str):
        return None
    nums = [int(x) for x in re.findall(r"\d+", grad)]
    return max(nums) if nums else None


class _ExposureBuilder:
    def __init__(self):
        self.channels: dict[str, list[dict]] = defaultdict(list)

    def add(self, factor: str, weight: float, polarity: int, kind: str, text: str,
            evidence: list[str], assumption: bool = False):
        if factor not in FACTORS or weight <= 0:
            return
        self.channels[factor].append({
            "kind": kind, "weight": round(float(weight), 3), "polarity": int(polarity),
            "text": text, "evidence": evidence, "assumption": assumption,
        })

    def build(self) -> list[dict]:
        out = []
        for factor, chans in self.channels.items():
            # noisy-OR: несколько независимых каналов усиливают экспозицию.
            prod = 1.0
            for c in chans:
                prod *= (1 - min(c["weight"], 0.95))
            weight = 1 - prod
            signed = sum(c["weight"] * c["polarity"] for c in chans)
            neg = sum(c["weight"] for c in chans if c["polarity"] < 0)
            pos = sum(c["weight"] for c in chans if c["polarity"] > 0)
            mixed = neg > 0.15 and pos > 0.15
            polarity = 1 if signed > 0 else -1
            chans_sorted = sorted(chans, key=lambda c: -c["weight"])
            out.append({
                "factor": factor,
                "label": FACTORS[factor]["label"],
                "short": FACTORS[factor]["short"],
                "weight": round(weight, 3),
                "polarity": polarity,
                "mixed": mixed,
                "direction_text": _direction_text(factor, polarity, mixed),
                "channels": chans_sorted,
            })
        basis = _BASIS
        for e in out:
            b = basis.get(e["factor"], "team")
            e["basis"] = b
            e["basis_text"] = BASIS_LABELS[b]
        out.sort(key=lambda e: -e["weight"])
        return out


_BASIS = load_factor_basis()


def _direction_text(factor: str, polarity: int, mixed: bool) -> str:
    label = FACTORS[factor]["short"]
    if mixed:
        return f"{label}: разнонаправленное влияние (есть и риски, и выгоды)"
    return (f"{label}: рост фактора скорее выгоден" if polarity > 0
            else f"{label}: рост фактора скорее вредит")


def build_context(uid: str, role: Optional[str] = None,
                  store: Optional[DataStore] = None) -> dict:
    store = store or get_store()
    r = store.row(uid)
    eb = _ExposureBuilder()
    features: list[dict] = []
    quality: list[str] = []

    code = clean(r.get("MAINOKVED_CODE"))
    section = okved_section(code)
    okved_name = clean(r.get("MAINOKVED_NAME"))
    revenue = clean(r.get("REVENUE_COMPANY"))

    # ------------------------------------------------------------------ #
    # 1. Отрасль
    # ------------------------------------------------------------------ #
    countries = [c.strip().title() for c in str(r.get("FTS_COUNTRY_NAME") or "").split(",")
                 if c.strip() and c.strip().lower() not in ("none", "nan")]
    fts = flag(r.get("FTS_FLAG")) or bool(countries)
    _VED_FACTORS = {"import_costs", "fx_rub", "fx_cny", "export_access"}
    if code:
        features.append({"key": "okved", "label": "Основной ОКВЭД",
                         "value": f"{code} — {okved_name}", "source": "MAINOKVED_CODE"})
        for factor, (w, p) in sector_sensitivity(code).items():
            if not fts and factor in _VED_FACTORS:
                eb.add(
                    factor,
                    w,
                    p,
                    "sector",
                    f"Косвенная отраслевая чувствительность (ОКВЭД {code}, «{_short(okved_name)}»); "
                    f"прямых данных ФТС о ВЭД и импортных закупках компании нет",
                    ["MAINOKVED_CODE"],
                    assumption=True,
                )
            else:
                eb.add(
                    factor,
                    w,
                    p,
                    "sector",
                    f"Отраслевая чувствительность по виду деятельности (ОКВЭД {code}, «{_short(okved_name)}»)",
                    ["MAINOKVED_CODE"],
                )
    else:
        quality.append("Не указан ОКВЭД — отраслевые экспозиции не рассчитаны")

    # ------------------------------------------------------------------ #
    # 2. Масштаб и группа компаний
    # ------------------------------------------------------------------ #
    grev = clean(r.get("group_revenue"))
    gsize = int(as_float(r.get("group_size"), 1))
    if revenue is not None:
        features.append({"key": "revenue", "label": "Выручка компании",
                         "value": fmt_rub(revenue), "source": "REVENUE_COMPANY"})
    else:
        quality.append("Нет данных о выручке — масштаб оценён по группе/сотрудникам")
    if gsize > 1:
        features.append({"key": "group", "label": "Группа компаний",
                         "value": f"{gsize} юрлиц, суммарная выручка {fmt_rub(grev)}",
                         "source": "GROUP_ID"})
    if bool(r.get("is_large_business")):
        basis = ("по выручке компании" if r.get("large_basis") == "company"
                 else "по суммарной выручке группы")
        features.append({"key": "segment", "label": "Сегмент",
                         "value": f"Крупный бизнес (>15 млрд ₽ {basis})", "source": "REVENUE_COMPANY/GROUP_ID"})

    # ------------------------------------------------------------------ #
    # 3. Продукты банка → финансовые экспозиции
    # ------------------------------------------------------------------ #
    products = as_list(r.get("bank_products"))
    if flag(r.get("CL_PRODUCT_LOA_MARK")):
        eb.add("key_rate", 0.55, -1, "product",
               "Есть кредитные продукты: стоимость обслуживания долга и рефинансирования зависит от ставки",
               ["CL_PRODUCT_LOA_MARK"])
        eb.add("bond_market", 0.25, -1, "product",
               "Заёмщик: при росте доходностей дорожает и рыночное фондирование", ["CL_PRODUCT_LOA_MARK"],
               assumption=True)
    if flag(r.get("CL_PRODUCT_LEA_MARK")):
        eb.add("key_rate", 0.35, -1, "product",
               "Лизинг: платежи по новым договорам привязаны к стоимости фондирования",
               ["CL_PRODUCT_LEA_MARK"])
    if flag(r.get("FACTORING_MARK")):
        eb.add("key_rate", 0.3, -1, "product",
               "Факторинг: дисконт по уступке требований растёт вместе со ставкой", ["FACTORING_MARK"])
    if flag(r.get("CL_PRODUCT_DEP_MARK")):
        eb.add("key_rate", 0.35, +1, "product",
               "Есть депозиты: высокая ставка повышает доходность свободной ликвидности",
               ["CL_PRODUCT_DEP_MARK"])
    if flag(r.get("CL_PRODUCT_GAR_MARK")):
        eb.add("budget", 0.3, +1, "product",
               "Банковские гарантии обычно обеспечивают контракты, в т.ч. госзаказ",
               ["CL_PRODUCT_GAR_MARK"], assumption=True)
    if flag(r.get("CL_PRODUCT_ZPP_MARK")):
        eb.add("labor", 0.3, -1, "product",
               "Зарплатный проект: ФОТ — существенная статья расходов, рост зарплат давит на маржу",
               ["CL_PRODUCT_ZPP_MARK"])
    if products:
        features.append({"key": "products", "label": "Продукты Альфа-Банка",
                         "value": ", ".join(products), "source": "CL_PRODUCT_*_MARK"})

    # ------------------------------------------------------------------ #
    # 4. ВЭД (база ФТС) и страны
    # ------------------------------------------------------------------ #
    fts_role_assumed: Optional[str] = None
    if fts:
        division = okved_division(code)
        exporter = section in EXPORT_SECTIONS or division in EXPORT_DIVISIONS
        fts_role_assumed = "exporter" if exporter else "importer"
        role_txt = "экспортёр (оценка по ОКВЭД)" if exporter else "импортёр (оценка по ОКВЭД)"
        ev = ["FTS_FLAG", "FTS_COUNTRY_NAME"]
        countries_str = ", ".join(countries) if countries else "страны не указаны"
        features.append({"key": "fts", "label": "Внешнеэкономическая деятельность",
                         "value": f"Подтверждена запись в ФТС ({countries_str}); "
                                  f"вероятная роль — {role_txt} (доля ВЭД в ФТС не раскрывается)", "source": "FTS_FLAG"})
        if exporter:
            eb.add("export_access", 0.6, +1, "fts",
                   f"Есть ВЭД по данным ФТС ({countries_str}); по ОКВЭД {code} вероятна экспортная ориентация",
                   ev, assumption=True)
            eb.add("fx_rub", 0.5, +1, "fts",
                   f"ВЭД по данным ФТС ({countries_str}): при наличии экспортной выручки слабый рубль поддерживает рублёвую выручку",
                   ev, assumption=True)
        else:
            eb.add("import_costs", 0.6, -1, "fts",
                   f"Есть ВЭД по данным ФТС ({countries_str}); для ОКВЭД {code} типичен импорт — доля импортных закупок требует уточнения",
                   ev, assumption=True)
            eb.add("fx_rub", 0.45, -1, "fts",
                   f"ВЭД по данным ФТС ({countries_str}): при импортных контрактах ослабление рубля удорожает валютную часть закупок",
                   ev, assumption=True)
        if any("Китай" in c for c in countries):
            eb.add("fx_cny", 0.7, +1 if exporter else -1, "fts",
                   "Подтверждена торговля с Китаем (ФТС): чувствительность расчётного контура к курсу CNY и срокам платежей", ev)
        risky = [c for c in countries if c not in ("Китай", "Беларусь", "Казахстан")]
        if countries:
            eb.add("sanctions", 0.3 + 0.05 * min(len(risky), 4), -1, "fts",
                   f"Внешнеторговые операции (ФТС: {', '.join(countries)}) подвержены рискам вторичных санкций "
                   f"и платёжных ограничений", ev)
            eb.add("logistics", 0.35, -1, "fts",
                   f"Международная логистика (ФТС: {', '.join(countries)}): сроки и стоимость трансграничной доставки", ev)

    # ------------------------------------------------------------------ #
    # 5. Персонал, стадия, возраст
    # ------------------------------------------------------------------ #
    workers = clean(r.get("AMOUNT_WORKERS_FNS_GRADATION")) or clean(r.get("AMOUNT_WORKERS_SPARK_GRADATION"))
    up = _headcount_upper(workers)
    if workers:
        features.append({"key": "workers", "label": "Численность (ФНС/СПАРК)", "value": str(workers),
                         "source": "AMOUNT_WORKERS_*_GRADATION"})
    if up and up > 250:
        eb.add("labor", min(0.2 + up / 10000, 0.5), -1, "scale",
               f"Крупный штат ({workers}): дефицит кадров и индексация зарплат заметно влияют на расходы",
               ["AMOUNT_WORKERS_FNS_GRADATION"])
    stage = clean(r.get("ECO_MARK_LABEL"))
    if stage:
        features.append({"key": "stage", "label": "Стадия развития", "value": stage, "source": "ECO_MARK_LABEL"})
        if "рост" in stage.lower():
            eb.add("key_rate", 0.25, -1, "stage", "Стадия активного роста: высокая потребность в финансировании",
                   ["ECO_MARK_LABEL"], assumption=True)
    if clean(r.get("COMPANY_AGE_YEARS_GRADATION")):
        features.append({"key": "age", "label": "Возраст компании, лет",
                         "value": str(r.get("COMPANY_AGE_YEARS_GRADATION")), "source": "COMPANY_AGE_YEARS_GRADATION"})
    region = clean(r.get("REGION"))
    if region:
        features.append({"key": "region", "label": "Регион", "value": f"{region}, {clean(r.get('CITY')) or ''}".strip(", "),
                         "source": "REGION"})

    # ------------------------------------------------------------------ #
    # 6. Контрагенты (граф платежей) → косвенные экспозиции
    # ------------------------------------------------------------------ #
    inc = as_float(r.get("incoming_total_amt"))
    out = as_float(r.get("outgoing_total_amt"))
    sup = store.suppliers.get(uid, [])
    cus = store.customers.get(uid, [])
    suppliers = _cp_list(store, sup)
    customers = _cp_list(store, cus)
    _add_counterparty_channels(eb, store, suppliers, "supplier")
    _add_counterparty_channels(eb, store, customers, "customer")
    if not sup and not cus:
        quality.append("Нет данных о платежах — косвенное влияние через контрагентов не оценено")

    sector_mix = Counter()
    for cp in suppliers + customers:
        if cp.get("section"):
            sector_mix[cp["section"]] += 1

    # ------------------------------------------------------------------ #
    # 7. Группа компаний → экспозиции дочерних/сестринских компаний
    # ------------------------------------------------------------------ #
    members = [m for m in store.group_members(uid) if m != uid]
    member_briefs = []
    for m in members[:12]:
        b = store.brief(m)
        b["section"] = okved_section(b.get("okved_code"))
        b["section_name"] = SECTION_NAMES.get(b["section"] or "", None)
        member_briefs.append(b)
        if b.get("okved_code") and okved_section(b["okved_code"]) != section:
            for factor, (w, p) in sector_sensitivity(b["okved_code"]).items():
                eb.add(factor, w * 0.3, p, "group",
                       f"Компания группы {m} ({b.get('okved')}) чувствительна к фактору "
                       f"«{FACTORS[factor]['short']}»", ["GROUP_ID", "MAINOKVED_CODE"])

    exposures = eb.build()

    # Канал "собственник" — если у банка есть достоверные данные
    if r.get("NEGATIVEMARK") == 1 or r.get("NEGATIVEMARK") == 1.0:
        features.append({
            "key": "key_owner",
            "label": "Ключевой собственник",
            "value": "банк располагает достоверными данными",
            "source": "NEGATIVEMARK",
        })

    # Роль пользователя меняет приоритеты, но не сами факты.
    lens = ROLE_LENSES.get(role or "", None)
    if lens:
        for e in exposures:
            e["role_multiplier"] = lens["weights"].get(e["factor"], 1.0)

    ctx = {
        "company": {
            "id": uid,
            "okved_code": code,
            "okved": okved_name,
            "section": section,
            "section_name": SECTION_NAMES.get(section or "", None),
            "sector": clean(r.get("sector")),
            "region": region,
            "city": clean(r.get("CITY")),
            "revenue": revenue,
            "revenue_fmt": fmt_rub(revenue) if revenue is not None else "н/д",
            "cl_type": clean(r.get("CL_TYPE")),
            "is_large_business": bool(r.get("is_large_business")),
            "large_basis": clean(r.get("large_basis")),
            "products": products,
            "fts_countries": countries,
            "profile_flags": {
                "has_fts": bool(fts),
                "has_china_fts": any("Китай" in c for c in countries),
                "fts_role_assumed": fts_role_assumed,
                "has_loan": flag(r.get("CL_PRODUCT_LOA_MARK")),
                "has_leasing": flag(r.get("CL_PRODUCT_LEA_MARK")),
                "has_credit": flag(r.get("CL_PRODUCT_LOA_MARK")) or flag(r.get("CL_PRODUCT_LEA_MARK")),
                "has_deposits": flag(r.get("CL_PRODUCT_DEP_MARK")),
                "has_factoring": flag(r.get("FACTORING_MARK")),
                "has_guarantees": flag(r.get("CL_PRODUCT_GAR_MARK")),
                "has_zpp": flag(r.get("CL_PRODUCT_ZPP_MARK")),
                "has_suppliers": bool(suppliers),
                "has_customers": bool(customers),
                "has_group": gsize > 1,
            },
            "workers": workers,
            "stage": stage,
            "group": {
                "id": clean(r.get("GROUP_ID")),
                "size": gsize,
                "revenue": grev,
                "revenue_fmt": fmt_rub(grev) if grev is not None else "н/д",
                "members": member_briefs,
            },
        },
        "features": features,
        "exposures": exposures,
        "counterparties": {
            "graph_source": store.graph_source,
            "suppliers": suppliers,
            "customers": customers,
            "sector_mix": {SECTION_NAMES.get(k, k): v for k, v in sector_mix.most_common()},
        },
        "payments": {
            "incoming": inc, "outgoing": out, "net": inc - out,
            "incoming_fmt": fmt_rub(inc), "outgoing_fmt": fmt_rub(out),
            "unique_payers": int(as_float(r.get("incoming_unique_payers"))),
            "unique_beneficiaries": int(as_float(r.get("outgoing_unique_beneficiaries"))),
        },
        "role": role,
        "role_label": lens["label"] if lens else None,
        "role_focus": lens["focus"] if lens else None,
        "data_quality": quality,
    }
    ctx["summary_text"] = context_to_text(ctx)
    return ctx


def _cp_list(store: DataStore, items: list[tuple]) -> list[dict]:
    out = []
    for cp, amt, share in items[:10]:
        b = store.brief(cp)
        b["section"] = okved_section(b.get("okved_code"))
        b["section_name"] = SECTION_NAMES.get(b["section"] or "", None)
        b["amount"] = amt
        b["share"] = share
        out.append(b)
    return out


def _add_counterparty_channels(eb: _ExposureBuilder, store: DataStore, cps: list[dict], kind: str):
    known = [c for c in cps if c.get("okved_code")]
    if not known:
        return
    n = len(known)
    for c in known:
        share = c.get("share") or (1.0 / max(n, 1))
        scale = 0.45 * min(1.0, 0.4 + share)  # даже небольшой ключевой контрагент значим
        role_ru = "Поставщик" if kind == "supplier" else "Покупатель"
        for factor, (w, p) in sector_sensitivity(c["okved_code"]).items():
            if w < 0.5 or factor not in PROPAGATING:
                continue
            if kind == "supplier":
                pol = -1 if factor in COST_FACTORS else p
                why = "риск передаётся через цены и сроки поставок"
            else:
                pol = p
                why = "влияет на спрос и платёжную дисциплину покупателя"
            share_txt = f", {share:.0%} потока" if c.get("share") else ""
            eb.add(factor, w * scale, pol, f"counterparty_{kind}",
                   f"{role_ru} {c['id']} («{_short(c.get('okved'), 40)}»{share_txt}) чувствителен к фактору "
                   f"«{FACTORS[factor]['short']}» — {why}",
                   ["payments:" + c["id"]])


def context_to_text(ctx: dict, max_exposures: int = 7) -> str:
    """Компактное описание контекста для промпта LLM (без лишних токенов)."""
    c = ctx["company"]
    lines = [
        f"Компания {c['id']}: {c['okved']} (ОКВЭД {c['okved_code']}), регион {c['region'] or 'н/д'}.",
        f"Выручка {c['revenue_fmt']}; группа: {c['group']['size']} юрлиц, выручка группы {c['group']['revenue_fmt']}.",
        f"Продукты Альфа-Банка: {', '.join(c['products']) or 'нет'}. Тип клиента: {c['cl_type']}.",
    ]
    if c["fts_countries"]:
        lines.append(f"ВЭД: страны {', '.join(c['fts_countries'])}.")
    cps = ctx["counterparties"]
    if cps["suppliers"]:
        lines.append("Ключевые поставщики: " + "; ".join(
            f"{s['id']} ({s.get('section_name') or 'н/д'})" for s in cps["suppliers"][:4]))
    if cps["customers"]:
        lines.append("Ключевые покупатели: " + "; ".join(
            f"{s['id']} ({s.get('section_name') or 'н/д'})" for s in cps["customers"][:4]))
    lines.append("Главные экспозиции (модель команды):")
    for e in ctx["exposures"][:max_exposures]:
        top = e["channels"][0]["text"]
        lines.append(f"- {e['label']} (сила {e['weight']:.2f}; {e['direction_text']}): {top}")
    if ctx.get("role_label"):
        lines.append(f"Пользователь: {ctx['role_label']} — фокус: {ctx['role_focus']}.")
    if ctx["data_quality"]:
        lines.append("Ограничения данных: " + "; ".join(ctx["data_quality"]))
    return "\n".join(lines)

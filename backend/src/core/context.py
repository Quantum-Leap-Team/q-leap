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

import json
import logging
import re
import threading
from collections import Counter, OrderedDict, defaultdict
from pathlib import Path
from typing import Any, Optional

from ..repositories.file_store import atomic_write_json
from .data import RUNTIME_DIR, DataStore, as_float, as_list, clean, flag, get_store
from .taxonomy import (
    BASIS_LABELS, load_factor_basis,
    FACTORS, ROLE_LENSES, SECTION_NAMES, okved_division, okved_section, sector_sensitivity,
)

logger = logging.getLogger("qleap.core.context")

# Пользовательские уточнения профиля бизнеса («Уточнить профиль бизнеса»)
OVERRIDES_FILE: Path = RUNTIME_DIR / "company_overrides.json"
MAX_OVERRIDES_CACHE = 500
_OVR_LOCK = threading.Lock()
_OVR_CACHE: Optional[OrderedDict[str, dict]] = None

KEY_COST_TO_FACTOR: dict[str, tuple[str, str]] = {
    "logistics": ("logistics", "Логистика и перевозки"),
    "metals": ("metals", "Сырьё и металлы"),
    "energy_fuel": ("energy_fuel", "Топливо и энергия"),
    "labor": ("labor", "Зарплаты и кадры"),
    "tax_burden": ("tax_burden", "Налоги и сборы"),
    "import_costs": ("import_costs", "Импортное оборудование"),
    "compliance_legal": ("compliance_legal", "Маркировка и комплаенс"),
    "cyber_risk": ("cyber_risk", "Кибербезопасность и ИТ"),
}
ALLOWED_TRADE_MODES = frozenset({"domestic", "import", "export", "both"})
ALLOWED_CURRENCIES = frozenset({"usd_eur", "cny", "other_fx"})


def _load_overrides_map() -> OrderedDict[str, dict]:
    global _OVR_CACHE
    with _OVR_LOCK:
        if _OVR_CACHE is None:
            raw: dict[str, dict] = {}
            if OVERRIDES_FILE.exists():
                try:
                    loaded = json.loads(OVERRIDES_FILE.read_text(encoding="utf-8"))
                    if isinstance(loaded, dict):
                        raw = {str(k): v for k, v in loaded.items() if isinstance(v, dict)}
                except (OSError, ValueError) as exc:
                    logger.warning("Повреждён файл уточнений профиля %s: %s", OVERRIDES_FILE, exc)
            _OVR_CACHE = OrderedDict(list(raw.items())[-MAX_OVERRIDES_CACHE:])
        return _OVR_CACHE


def get_profile_overrides(uid: str) -> dict[str, Any]:
    """Возвращает сохранённые клиентом уточнения профиля компании (пустой dict, если не заданы)."""
    data = _load_overrides_map()
    with _OVR_LOCK:
        hit = data.get(uid)
        if hit is not None:
            data.move_to_end(uid)
            return dict(hit)
    return {}


def save_profile_overrides(uid: str, overrides: dict[str, Any]) -> dict[str, Any]:
    """Сохраняет уточнения профиля компании на диск атомарно."""
    cleaned: dict[str, Any] = {}
    for bkey in ("has_credit", "floating_rate", "has_fts", "has_china_fts", "has_deposits"):
        val = overrides.get(bkey)
        if isinstance(val, bool):
            cleaned[bkey] = val
    tm = overrides.get("trade_mode")
    if isinstance(tm, str) and tm.strip().lower() in ALLOWED_TRADE_MODES:
        cleaned["trade_mode"] = tm.strip().lower()
    raw_cur = overrides.get("currencies")
    if isinstance(raw_cur, list):
        curs = [str(c).strip().lower() for c in raw_cur if str(c).strip().lower() in ALLOWED_CURRENCIES]
        if curs:
            cleaned["currencies"] = sorted(set(curs))
    raw_tc = overrides.get("trade_countries")
    if isinstance(raw_tc, list):
        tcs = [str(c).strip()[:40] for c in raw_tc if str(c).strip()]
        if tcs:
            # Сохраняем порядок, убираем дубли без учёта регистра
            seen_tc: set[str] = set()
            uniq_tc: list[str] = []
            for c in tcs:
                if c.lower() not in seen_tc:
                    seen_tc.add(c.lower())
                    uniq_tc.append(c)
            cleaned["trade_countries"] = uniq_tc[:12]
    pct = overrides.get("import_share_pct")
    if isinstance(pct, (int, float)) and not isinstance(pct, bool):
        cleaned["import_share_pct"] = max(0, min(100, int(round(pct))))
    fx_rev_pct = overrides.get("fx_revenue_share_pct")
    if isinstance(fx_rev_pct, (int, float)) and not isinstance(fx_rev_pct, bool):
        cleaned["fx_revenue_share_pct"] = max(0, min(100, int(round(fx_rev_pct))))
    payment = overrides.get("next_fx_payment")
    if isinstance(payment, dict) and {"amount", "currency", "due", "base_rate"} <= payment.keys():
        cleaned["next_fx_payment"] = {key: payment[key] for key in ("amount", "currency", "due", "base_rate")}
        if isinstance(payment.get("alert_pct"), (int, float)) and 1.5 <= payment["alert_pct"] <= 50:
            cleaned["next_fx_payment"]["alert_pct"] = payment["alert_pct"]
    raw_costs = overrides.get("key_costs")
    if isinstance(raw_costs, list):
        costs = [str(c).strip() for c in raw_costs if str(c).strip() in KEY_COST_TO_FACTOR]
        if costs:
            cleaned["key_costs"] = sorted(set(costs))
    note = str(overrides.get("note") or "").strip()[:300]
    if note:
        cleaned["note"] = note

    data = _load_overrides_map()
    with _OVR_LOCK:
        if cleaned:
            data[uid] = cleaned
            data.move_to_end(uid)
            while len(data) > MAX_OVERRIDES_CACHE:
                data.popitem(last=False)
        else:
            data.pop(uid, None)
        atomic_write_json(OVERRIDES_FILE, dict(data), indent=2)
    return cleaned


def reset_overrides_cache() -> None:
    """Сбросить кеш уточнений (для тестов)."""
    global _OVR_CACHE
    with _OVR_LOCK:
        _OVR_CACHE = None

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
    raw_revenue = clean(r.get("REVENUE_COMPANY"))
    # По пояснению организаторов (вебинар Q&A): REVENUE_COMPANY <= 1000 — техническая заглушка (0 / null)
    revenue_stub = raw_revenue is not None and float(raw_revenue) <= 1000.0
    revenue = None if revenue_stub else raw_revenue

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
    # В огромных конгломератах (>30–300 юрлиц) затухаем вклад далёких сестринских компаний, чтобы не тянуть посторонний шум
    group_exp_scale = 0.30 if gsize <= 15 else (0.15 if gsize <= 50 else 0.06)
    for m in members[:12]:
        b = store.brief(m)
        b["section"] = okved_section(b.get("okved_code"))
        b["section_name"] = SECTION_NAMES.get(b["section"] or "", None)
        member_briefs.append(b)
        if b.get("okved_code") and okved_section(b["okved_code"]) != section:
            for factor, (w, p) in sector_sensitivity(b["okved_code"]).items():
                eb.add(factor, w * group_exp_scale, p, "group",
                       f"Компания группы {m} ({b.get('okved')}) чувствительна к фактору "
                       f"«{FACTORS[factor]['short']}»", ["GROUP_ID", "MAINOKVED_CODE"])

    # ------------------------------------------------------------------ #
    # 8. Пользовательские уточнения профиля («Уточнить профиль бизнеса»)
    # ------------------------------------------------------------------ #
    user_overrides = get_profile_overrides(uid)
    eff_fts = bool(fts)
    eff_china = any("Китай" in c for c in countries)
    eff_credit = flag(r.get("CL_PRODUCT_LOA_MARK")) or flag(r.get("CL_PRODUCT_LEA_MARK"))
    eff_floating = False
    eff_deposits = flag(r.get("CL_PRODUCT_DEP_MARK"))
    eff_countries = list(countries)

    if user_overrides:
        if "has_credit" in user_overrides:
            eff_credit = bool(user_overrides["has_credit"])
            if eff_credit:
                eb.add("key_rate", 0.72, -1, "user_profile",
                       "Клиент подтвердил наличие кредитов / лизинга (в т.ч. в других банках)", ["USER_PROFILE"])
                features.append({"key": "user_credit", "label": "Кредиты и лизинг (уточнено)",
                                 "value": "Подтверждено клиентом", "source": "USER_PROFILE"})
        if user_overrides.get("floating_rate"):
            eff_credit = True
            eff_floating = True
            eb.add("key_rate", 0.85, -1, "user_profile",
                   "Клиент указал наличие кредитов с плавающей ставкой: высокая чувствительность к ключевой ставке ЦБ",
                   ["USER_PROFILE"])
            features.append({"key": "user_floating_rate", "label": "Плавающая ставка (уточнено)",
                             "value": "Есть долг с плавающей ставкой", "source": "USER_PROFILE"})
        tm = user_overrides.get("trade_mode")
        curs = set(user_overrides.get("currencies") or [])
        tcs = list(user_overrides.get("trade_countries") or [])
        for tc in tcs:
            if not any(tc.lower() == c.lower() for c in eff_countries):
                eff_countries.append(tc)

        if tm == "domestic":
            eff_fts = False
            eff_china = False
        elif tm in ("import", "export", "both") or curs or tcs:
            eff_fts = True
        if "has_fts" in user_overrides and tm is None:
            eff_fts = bool(user_overrides["has_fts"])

        if "cny" in curs or any("китай" in c.lower() for c in tcs):
            eff_china = True
            eff_fts = True
            if not any("китай" in c.lower() for c in eff_countries):
                eff_countries.append("Китай")
        elif "has_china_fts" in user_overrides:
            eff_china = bool(user_overrides["has_china_fts"])
            if eff_china:
                eff_fts = True
                if not any("китай" in c.lower() for c in eff_countries):
                    eff_countries.append("Китай")

        import_pct = user_overrides.get("import_share_pct")
        fx_rev_pct = user_overrides.get("fx_revenue_share_pct")
        if eff_fts and (tm in ("import", "export", "both") or curs or tcs or user_overrides.get("has_fts") or user_overrides.get("has_china_fts") or (import_pct or 0) > 0 or (fx_rev_pct or 0) > 0):
            active_pct = fx_rev_pct if (tm == "export" and fx_rev_pct is not None) else import_pct
            scale = 0.55 + 0.35 * min(1.0, (active_pct or 25) / 60.0)
            pct_parts = []
            if import_pct and tm in ("import", "both", None):
                pct_parts.append(f"импорт ~{import_pct}%")
            if fx_rev_pct and tm in ("export", "both"):
                pct_parts.append(f"валютная выручка ~{fx_rev_pct}%")
            pct_txt = f" ({', '.join(pct_parts)})" if pct_parts else ""
            c_txt = f", страны: {', '.join(tcs[:4])}" if tcs else ""
            if tm in ("import", "both", None):
                eb.add("import_costs", round(scale, 2), -1, "user_profile",
                       f"Клиент подтвердил импортные закупки{pct_txt}{c_txt}", ["USER_PROFILE"])
            if tm in ("export", "both"):
                exp_scale = 0.55 + 0.35 * min(1.0, (fx_rev_pct or 25) / 60.0)
                eb.add("export_access", round(exp_scale, 2), +1, "user_profile",
                       f"Клиент подтвердил экспортные поставки{pct_txt}{c_txt}", ["USER_PROFILE"])
            if not curs or "usd_eur" in curs or "other_fx" in curs:
                fx_pol = +1 if tm == "export" else -1
                eb.add("fx_rub", round(scale * 0.85, 2), fx_pol, "user_profile",
                       f"Валютная чувствительность операций (уточнено клиентом{pct_txt})", ["USER_PROFILE"])
            if curs or tcs:
                eb.add("fx_regulation", 0.55, -1, "user_profile",
                       f"Трансграничные расчёты (уточнено клиентом{c_txt})", ["USER_PROFILE"])
            features.append({"key": "user_fts", "label": "География и ВЭД (уточнено)",
                             "value": f"{ {'import': 'Импорт', 'export': 'Экспорт', 'both': 'Импорт и экспорт'}.get(tm or 'import', 'ВЭД') }{pct_txt}{c_txt}",
                             "source": "USER_PROFILE"})
        if eff_china and ("cny" in curs or any("китай" in c.lower() for c in tcs) or user_overrides.get("has_china_fts")):
            fx_cny_pol = +1 if tm == "export" else -1
            eb.add("fx_cny", 0.78, fx_cny_pol, "user_profile",
                   "Клиент указал расчёты в юанях (CNY) / работу с Китаем", ["USER_PROFILE"])
            features.append({"key": "user_china", "label": "Расчёты в юанях (уточнено)",
                             "value": "Подтверждено клиентом (CNY)", "source": "USER_PROFILE"})
        if "has_deposits" in user_overrides:
            eff_deposits = bool(user_overrides["has_deposits"])
            if eff_deposits:
                eb.add("key_rate", 0.45, +1, "user_profile",
                       "Клиент указал наличие свободной ликвидности / депозитов", ["USER_PROFILE"])
        for ck in user_overrides.get("key_costs") or []:
            if ck in KEY_COST_TO_FACTOR:
                fcode, flabel = KEY_COST_TO_FACTOR[ck]
                eb.add(fcode, 0.58, -1, "user_profile",
                       f"Ключевая статья затрат по данным клиента: «{flabel}»", ["USER_PROFILE"])
        if user_overrides.get("key_costs"):
            labels = [KEY_COST_TO_FACTOR[c][1] for c in user_overrides["key_costs"] if c in KEY_COST_TO_FACTOR]
            features.append({"key": "user_costs", "label": "Ключевые статьи затрат (уточнено)",
                             "value": ", ".join(labels), "source": "USER_PROFILE"})
        if user_overrides.get("note"):
            features.append({"key": "user_note", "label": "Уточнение клиента",
                             "value": user_overrides["note"], "source": "USER_PROFILE"})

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

    # Эффективный масштаб в ₽ для оценок «Деньги на кону» / матрицы: если у юрлица заглушка или символическая выручка
    # (< 10 млн ₽) внутри крупного холдинга (>15 млрд ₽ по группе), опираемся на консервативную долю выручки группы.
    rev_num = float(revenue or 0.0)
    grev_num = float(grev or 0.0)
    if rev_num >= 10_000_000:
        eff_rev, eff_rev_basis = rev_num, "company"
    elif grev_num >= 15e9 and gsize > 1:
        eff_rev, eff_rev_basis = round(min(grev_num * 0.05, grev_num / min(gsize, 25)), 0), "group"
    elif rev_num > 0:
        eff_rev, eff_rev_basis = rev_num, "company"
    else:
        eff_rev, eff_rev_basis = 0.0, "none"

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
            "effective_revenue": eff_rev,
            "effective_revenue_basis": eff_rev_basis,
            "cl_type": clean(r.get("CL_TYPE")),
            "is_large_business": bool(r.get("is_large_business")),
            "large_basis": clean(r.get("large_basis")),
            "products": products,
            "fts_countries": eff_countries,
            "user_overrides": {k: v for k, v in user_overrides.items() if k != "next_fx_payment"},
            "has_user_overrides": bool(user_overrides),
            "profile_flags": {
                "has_fts": eff_fts,
                "has_china_fts": eff_china,
                "fts_role_assumed": fts_role_assumed,
                "has_loan": flag(r.get("CL_PRODUCT_LOA_MARK")),
                "has_leasing": flag(r.get("CL_PRODUCT_LEA_MARK")),
                "has_credit": eff_credit,
                "floating_rate": eff_floating,
                "has_deposits": eff_deposits,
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

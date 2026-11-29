"""
Визуальные инструменты стратегической разведки для руководителя (Executive Intelligence Hub):
  1. Круговой Локатор 360° по 5 сферам бизнеса + Визуальная дуэль «Я против конкурентов отрасли»
     и витрина «Деньги на столе» (по базе 85 514 компаний Альфа-Бизнеса).
  2. Живая «Карта связей бизнеса» (интерактивный граф поставщиков, покупателей и группы с рублёвыми
     потоками, скрытым каскадом 2-го уровня Tier-2 и подбором 3 надёжных замен из базы банка).
  3. Интерактивный «Калькулятор удара по прибыли» (What-If стресс-тест денежного потока с живыми
     ползунками, пресетами ЦМИ Альфа-Банка и автоподстановкой шока из любой новости).

Работает строго в детерминированном ядре (`core`) без ожидания LLM (<25 мс).
"""

from __future__ import annotations

import functools
import hashlib
from typing import Optional

from .context import as_float, build_context, clean, flag, fmt_rub
from .data import get_store
from .feed import collapse_living_stories
from .news_service import all_events, get_event
from .periods import in_window, now_utc
from .ranking import rank_events, score_event
from .taxonomy import FACTOR_DOMAINS, FACTORS, SECTION_NAMES, okved_section, sector_sensitivity

DOMAIN_ORDER = [
    ("finance", "Деньги и ставка", 0),
    ("ved_fx", "Валюта и импорт", 72),
    ("regulation_compliance", "Налоги и законы", 144),
    ("demand_market", "Спрос и клиенты", 216),
    ("costs_commodities", "Сырьё и логистика", 288),
]
DOMAIN_INDEX = {code: idx for idx, (code, _, _) in enumerate(DOMAIN_ORDER)}


def _stable_jitter(seed: str, span: float) -> float:
    h = int(hashlib.md5(seed.encode("utf-8")).hexdigest()[:6], 16)
    return ((h / 0xFFFFFF) - 0.5) * 2.0 * span


def _operational_quarterly_base(uid: str, ctx: dict) -> tuple[float, float, str]:
    """Квартальная база притока и оттока компании (или доля масштаба группы, если у юрлица техбаланс)."""
    store = get_store()
    r = store.profiles.loc[uid] if uid in store.profiles.index else {}
    rev = as_float(r.get("REVENUE_COMPANY")) or 0.0
    inc = as_float(r.get("incoming_total_amt")) or 0.0
    out = as_float(r.get("outgoing_total_amt")) or 0.0
    grev = float((ctx["company"].get("group") or {}).get("revenue") or 0.0)
    gsize = max(int((ctx["company"].get("group") or {}).get("size") or 1), 1)
    is_large = bool(r.get("is_large_business")) if hasattr(r, "get") else False

    basis = "company"
    annual_rev = rev
    if annual_rev < 15_000_000 and is_large and grev >= 15e9:
        annual_rev = grev / min(gsize, 14)
        basis = "group_adjusted"
    elif annual_rev <= 0:
        annual_rev = max(inc * 1.15, out * 1.25, 120_000_000.0 if is_large else 36_000_000.0)
        basis = "estimated"

    q_in = max(inc / 4.0, annual_rev / 4.0)
    q_out = out / 4.0 if out >= annual_rev * 0.15 else q_in * 0.82
    q_out = min(max(q_out, q_in * 0.45), q_in * 0.94)
    return q_in, q_out, basis


@functools.lru_cache(maxsize=64)
def _cohort_stats(source: str, section: str, is_large: bool) -> dict:
    """Агрегированные показатели конкурентов отрасли из базы 85 514 компаний."""
    df = get_store().profiles
    pool = df[df["is_large_business"]] if (is_large and "is_large_business" in df.columns) else df
    sec_col = pool["MAINOKVED_CODE"].apply(lambda c: okved_section(clean(c)) or "")
    peers = pool[sec_col == section]
    if len(peers) < 12:
        peers = pool
    n = max(len(peers), 1)

    credit_mask = (peers["CL_PRODUCT_LOA_MARK"].fillna(0).astype(float) > 0) | (
        peers["CL_PRODUCT_LEA_MARK"].fillna(0).astype(float) > 0
    )
    dep_mask = peers["CL_PRODUCT_DEP_MARK"].fillna(0).astype(float) > 0
    gar_mask = peers["CL_PRODUCT_GAR_MARK"].fillna(0).astype(float) > 0
    fts_col = peers["FTS_COUNTRY_NAME"].fillna("").astype(str).str.strip()
    fts_mask = ~fts_col.isin(("", "None", "nan"))
    neg_mask = peers["NEGATIVEMARK"].fillna(0).astype(float) > 0

    revs = peers["REVENUE_COMPANY"].dropna().astype(float)
    revs_sorted = tuple(sorted(revs.tolist()))
    prod_cnt = peers["alpha_products_count"].fillna(1).astype(float)

    return {
        "peer_count": int(len(peers)),
        "credit_share_pct": round(100.0 * float(credit_mask.sum()) / n, 1),
        "deposit_share_pct": round(100.0 * float(dep_mask.sum()) / n, 1),
        "guarantee_share_pct": round(100.0 * float(gar_mask.sum()) / n, 1),
        "fts_share_pct": round(100.0 * float(fts_mask.sum()) / n, 1),
        "neg_mark_share_pct": round(100.0 * float(neg_mask.sum()) / n, 1),
        "avg_products": round(float(prod_cnt.mean()), 1),
        "median_rev": float(revs.median()) if len(revs) else 0.0,
        "revs_sorted": revs_sorted,
    }


def _short_company_title(brief: dict) -> str:
    sec = okved_section(brief.get("okved_code"))
    sec_label = SECTION_NAMES.get(sec or "")
    okved = str(brief.get("okved") or "")
    if okved and len(okved) <= 32:
        return okved
    if sec_label:
        return sec_label
    return (okved[:30].rstrip() + "…") if okved else brief.get("id", "Контрагент")


def _find_rescue_alternatives(
    store,
    exclude_ids: set[str],
    okved_code: Optional[str],
    preferred_region: Optional[str],
    avoid_fts: bool,
    limit: int = 3,
) -> list[dict]:
    """Подбирает 3 устойчивые компании того же профиля без риск-меток из базы 85k."""
    df = store.profiles
    code_str = str(okved_code or "").strip()
    pref4 = code_str[:4] if len(code_str) >= 4 else code_str[:2]
    pref2 = code_str[:2]

    clean_mask = df["NEGATIVEMARK"].fillna(0).astype(float) == 0
    pool = df[clean_mask]
    if pref4:
        sub = pool[pool["MAINOKVED_CODE"].fillna("").str.startswith(pref4)]
        if len(sub) < limit and pref2:
            sub = pool[pool["MAINOKVED_CODE"].fillna("").str.startswith(pref2)]
    else:
        sub = pool

    if avoid_fts and "FTS_COUNTRY_NAME" in sub.columns:
        no_fts = sub[sub["FTS_COUNTRY_NAME"].fillna("").astype(str).str.strip().isin(("", "None", "nan"))]
        if len(no_fts) >= limit:
            sub = no_fts

    sub = sub[~sub.index.isin(exclude_ids)].copy()
    if sub.empty:
        return []

    sub["_same_reg"] = (sub["REGION"].fillna("") == (preferred_region or "")).astype(int)
    sub["_rev"] = sub["REVENUE_COMPANY"].fillna(0.0).astype(float)
    sub = sub.sort_values(["_same_reg", "is_large_business", "_rev"], ascending=False).head(limit)

    out = []
    for uid, row in sub.iterrows():
        rev_val = clean(row.get("REVENUE_COMPANY"))
        prods = row.get("bank_products") or []
        out.append({
            "id": str(uid),
            "title": str(clean(row.get("MAINOKVED_NAME")) or "Поставщик отрасли")[:44],
            "okved_code": clean(row.get("MAINOKVED_CODE")),
            "region": clean(row.get("REGION")) or "РФ",
            "revenue_fmt": fmt_rub(rev_val) if rev_val else (fmt_rub(clean(row.get("group_revenue"))) or "подтверждён оборот"),
            "same_region": bool(row["_same_reg"]),
            "fts_clean": str(row.get("FTS_COUNTRY_NAME") or "").strip() in ("", "None", "nan"),
            "products_count": len(prods) if isinstance(prods, list) else 1,
            "badge": "Клиент банка · без риск-меток",
        })
    return out


# ==============================================================================
# 1. КРУГОВОЙ ЛОКАТОР 360° + ДУЭЛЬ С КОНКУРЕНТАМИ + «ДЕНЬГИ НА СТОЛЕ»
# ==============================================================================
def build_radar_360(
    company_id: str,
    role: str = "ceo",
    period: str = "day",
    demo: bool = True,
    event_id: Optional[str] = None,
) -> dict:
    store = get_store()
    ctx = build_context(company_id, role=role)
    comp = ctx["company"]
    r = store.profiles.loc[company_id] if company_id in store.profiles.index else {}
    is_large = bool(r.get("is_large_business")) if hasattr(r, "get") else True
    sec = okved_section(comp.get("okved_code")) or ""
    cohort = _cohort_stats(store.source, sec, is_large)
    q_in, _, _ = _operational_quarterly_base(company_id, ctx)

    now = now_utc()
    candidates = all_events(include_demo=demo)
    pool = in_window(candidates, period, now)
    ranked = rank_events(ctx, pool, now=now, min_relevance=20)
    if len(ranked) < 4 and period in ("hour", "day"):
        # Дополняем внешнее кольцо горизонта недельными сигналами, чтобы локатор 360° был информативным
        week_pool = in_window(candidates, "week", now)
        seen_ev = {x["event"]["id"] for x in ranked}
        extra = [x for x in rank_events(ctx, week_pool, now=now, min_relevance=25) if x["event"]["id"] not in seen_ev]
        ranked = ranked + extra[:8]

    stories, _ = collapse_living_stories(ranked)
    sector_Buckets = {
        code: {"code": code, "label": label, "start_deg": deg, "risk_count": 0, "opp_count": 0, "max_rel": 0}
        for code, label, deg in DOMAIN_ORDER
    }

    blips = []
    for item in stories[:14]:
        ev = item["event"]
        reasons = [rs for rs in item.get("reasons", []) if rs.get("type") == "factor"]
        top_factor = reasons[0]["factor"] if reasons else (ev.get("factors") or [{}])[0].get("factor", "economic_growth")
        domain = FACTORS.get(top_factor, {}).get("domain", "demand_market")
        if domain not in sector_Buckets:
            domain = "demand_market"

        bucket = sector_Buckets[domain]
        imp = item.get("impact", "watch")
        if imp in ("risk", "mixed"):
            bucket["risk_count"] += 1
        elif imp == "opportunity":
            bucket["opp_count"] += 1
        bucket["max_rel"] = max(bucket["max_rel"], int(item["relevance"]))

        # Ближе к центру = выше значимость/срочность (r_pct от 18% до 86%)
        rel = max(20, min(98, int(item["relevance"])))
        radius_pct = round(88.0 - (rel - 20) * 0.85, 1)
        angle_deg = (bucket["start_deg"] + 36.0 + _stable_jitter(ev["id"], 24.0)) % 360.0
        est_rub = q_in * (0.008 + 0.032 * (rel / 100.0) ** 2)

        blips.append({
            "event_id": ev["id"],
            "title": ev["title"],
            "domain": domain,
            "domain_label": bucket["label"],
            "factor_label": FACTORS.get(top_factor, {}).get("short", "Рынок"),
            "impact": imp,
            "relevance": rel,
            "angle_deg": round(angle_deg, 1),
            "radius_pct": radius_pct,
            "ring": "now" if radius_pct <= 42 else ("soon" if radius_pct <= 68 else "horizon"),
            "est_exposure_fmt": fmt_rub(est_rub),
        })

    # Дуэль «Я против конкурентов отрасли»
    flags = comp.get("profile_flags") or {}
    has_credit = bool(flags.get("has_credit"))
    has_dep = bool(flags.get("has_deposits"))
    has_fts = bool(flags.get("has_fts"))
    has_neg = bool(r.get("NEGATIVEMARK") == 1 or r.get("NEGATIVEMARK") == 1.0) if hasattr(r, "get") else False
    my_prods_cnt = len(comp.get("products") or [])

    rate_score = (78 if not has_credit else 44) + (16 if has_dep else 0)
    peer_rate_score = round(76 - cohort["credit_share_pct"] * 0.32 + cohort["deposit_share_pct"] * 0.14)

    ved_score = 84 if not has_fts else 52
    peer_ved_score = round(84 - cohort["fts_share_pct"] * 0.34)

    trust_score = 92 if not has_neg else 38
    peer_trust_score = round(92 - cohort["neg_mark_share_pct"] * 0.55)

    revs = cohort["revs_sorted"]
    bench_rev = q_in * 4.0
    scale_pct = int(round(100.0 * sum(1 for x in revs if x <= bench_rev) / max(len(revs), 1))) if revs else 58
    scale_score = max(25, min(96, scale_pct))

    bank_arm_score = min(95, 38 + my_prods_cnt * 14)
    peer_arm_score = min(88, round(38 + cohort["avg_products"] * 13))

    axes = [
        {"key": "rate", "label": "Устойчивость к ставке ЦБ", "you": min(96, rate_score), "peers": max(25, min(90, peer_rate_score))},
        {"key": "ved", "label": "Независимость от сбоев импорта", "you": ved_score, "peers": max(30, min(90, peer_ved_score))},
        {"key": "trust", "label": "Индекс чистоты и надёжности", "you": trust_score, "peers": max(40, min(92, peer_trust_score))},
        {"key": "scale", "label": "Масштаб относительно отрасли", "you": scale_score, "peers": 50},
        {"key": "tools", "label": "Финансовая защищённость", "you": bank_arm_score, "peers": peer_arm_score},
    ]

    avg_you = sum(a["you"] for a in axes) / len(axes)
    avg_peers = sum(a["peers"] for a in axes) / len(axes)
    diff = avg_you - avg_peers
    win_pct = int(max(14, min(94, round(52 + diff * 1.35))))

    # Оценка по конкретному событию (если передано event_id, иначе — главное событие периода)
    focus_ev = get_event(event_id) if event_id else (stories[0]["event"] if stories else None)
    ev_duel = None
    if focus_ev:
        sc = score_event(ctx, focus_ev)
        f_codes = {f["factor"] for f in focus_ev.get("factors", [])}
        peer_hit_pct = 55
        reason_line = "Событие затрагивает большинство игроков отрасли сопоставимым образом."
        verdict = "parity"

        if f_codes & {"key_rate", "bond_market"}:
            peer_hit_pct = max(35, int(round(cohort["credit_share_pct"])))
            if not has_credit and has_dep:
                verdict = "advantage"
                reason_line = f"У {peer_hit_pct}% конкурентов в отрасли кредитная нагрузка, а у вас депозитная подушка и нет дорогого долга — шанс перехватить контракты."
            elif has_credit and not has_dep:
                verdict = "vulnerable"
                reason_line = "Кредитная нагрузка делает ваш денежный поток чувствительнее бездолговых конкурентов — стоит зафиксировать ставку."
        elif f_codes & {"fx_cny", "fx_rub", "import_costs", "sanctions", "fx_regulation"}:
            peer_hit_pct = max(28, int(round(cohort["fts_share_pct"] + 18)))
            if not has_fts:
                verdict = "advantage"
                reason_line = f"Прямой удар приходится по импортёрам отрасли ({cohort['fts_share_pct']}% базы ФТС), тогда как ваш прямой контур расчётов внутри РФ."
            else:
                verdict = "vulnerable"
                reason_line = "Ваши внешнеторговые расчёты попадают в зону прямого удорожания — защитите маржу валютной оговоркой или форвардом."
        elif sc.get("impact") == "opportunity":
            verdict = "advantage"
            peer_hit_pct = 68
            reason_line = "Кто первым из отрасли подаст заявку и перестроит условия, заберёт основную выгоду раньше рынка."
        elif win_pct >= 62:
            verdict = "advantage"
            peer_hit_pct = win_pct
            reason_line = f"По запасу финансовой устойчивости вы обходите {win_pct}% компаний вашей отрасли и легче проходите этот шок."

        ev_duel = {
            "event_id": focus_ev["id"],
            "event_title": focus_ev["title"],
            "verdict": verdict,
            "peer_pain_pct": peer_hit_pct,
            "headline": (
                f"Вы в выигрыше против {peer_hit_pct}% конкурентов отрасли"
                if verdict == "advantage"
                else (
                    "Внимание: удар по вам сильнее среднего по отрасли"
                    if verdict == "vulnerable"
                    else f"Общий вызов для {peer_hit_pct}% компаний отрасли"
                )
            ),
            "explanation": reason_line,
        }

    # Витрина «Деньги на столе» (выгоды, субсидии и доходность под профиль компании)
    opportunities_on_table = []
    for item in stories:
        if item.get("impact") == "opportunity" and len(opportunities_on_table) < 2:
            ev = item["event"]
            benefit = q_in * (0.012 + 0.018 * (item["relevance"] / 100.0))
            opportunities_on_table.append({
                "kind": "news_opportunity",
                "event_id": ev["id"],
                "title": ev["title"][:86],
                "potential_fmt": f"+{fmt_rub(benefit)} / кв.",
                "match_pct": min(97, max(78, int(item["relevance"]) + 18)),
                "checks": [
                    f"ОКВЭД «{SECTION_NAMES.get(sec, 'вашей отрасли')}» подходит",
                    f"Регион {comp.get('region') or 'РФ'} активен",
                ],
                "cta": "Открыть разбор выгоды",
            })

    if has_dep or not has_credit:
        yield_est = q_in * 0.18 * 0.045
        opportunities_on_table.append({
            "kind": "treasury_yield",
            "event_id": None,
            "title": "Повышенный доход на свободный остаток и казначейский овернайт при высокой ставке",
            "potential_fmt": f"+{fmt_rub(yield_est)} / кв.",
            "match_pct": 94,
            "checks": ["Подходит по обороту расчётного счёта", "Подключение в интернет-банке за 1 день"],
            "cta": "Запросить ставку у менеджера",
        })
    if has_fts:
        fx_save = q_in * 0.22 * 0.028
        opportunities_on_table.append({
            "kind": "ved_route",
            "event_id": None,
            "title": "Фиксация курса форвардом и ускоренный маршрут расчётов ВЭД без заморозки оборотки",
            "potential_fmt": f"экономия до {fmt_rub(fx_save)}",
            "match_pct": 91,
            "checks": [f"Подтверждён ВЭД ({', '.join(comp.get('fts_countries') or ['импорт'])})", "Защита от скачков курса"],
            "cta": "Рассчитать лимит ВЭД",
        })

    return {
        "company_id": company_id,
        "section_name": SECTION_NAMES.get(sec, comp.get("okved") or "Отрасль"),
        "peer_count": cohort["peer_count"],
        "sectors": [sector_Buckets[c] for c, _, _ in DOMAIN_ORDER],
        "blips": blips,
        "duel": {
            "win_percentile": win_pct,
            "summary_badge": (
                f"Устойчивее {win_pct}% конкурентов отрасли"
                if win_pct >= 55
                else f"Точка роста: потенциал обойти {100 - win_pct}% рынка"
            ),
            "axes": axes,
            "event_duel": ev_duel,
        },
        "money_on_table": opportunities_on_table[:3],
    }


# ==============================================================================
# 2. ЖИВАЯ «КАРТА СВЯЗЕЙ БИЗНЕСА» (ПОСТАВЩИКИ, ПОКУПАТЕЛИ, TIER-2 И ЗАМЕНЫ)
# ==============================================================================
def build_business_network(
    company_id: str,
    role: str = "ceo",
    period: str = "week",
    demo: bool = True,
) -> dict:
    store = get_store()
    ctx = build_context(company_id, role=role)
    comp = ctx["company"]
    q_in, q_out, _ = _operational_quarterly_base(company_id, ctx)

    now = now_utc()
    pool = in_window(all_events(include_demo=demo), period, now)

    raw_sups = list(store.suppliers.get(company_id, []))
    raw_custs = list(store.customers.get(company_id, []))
    scope_note = "direct"

    # Если у конкретного баланса внутри холдинга не раскрыты прямые платежи в сэмпле,
    # подтягиваем ключевых партнёров контура его группы (GROUP_ID), чтобы карта всегда была наглядной
    members = store.group_members(company_id)
    if len(raw_sups) < 2 and len(members) > 1:
        scope_note = "group_enriched"
        seen_s = {x[0] for x in raw_sups} | {company_id}
        for m in members[:25]:
            for tup in store.suppliers.get(m, []):
                if tup[0] not in seen_s:
                    raw_sups.append(tup)
                    seen_s.add(tup[0])
                if len(raw_sups) >= 4:
                    break
            if len(raw_sups) >= 4:
                break

    if len(raw_custs) < 2 and len(members) > 1:
        scope_note = "group_enriched"
        seen_c = {x[0] for x in raw_custs} | {company_id} | {x[0] for x in raw_sups}
        for m in members[:25]:
            for tup in store.customers.get(m, []):
                if tup[0] not in seen_c:
                    raw_custs.append(tup)
                    seen_c.add(tup[0])
                if len(raw_custs) >= 4:
                    break
            if len(raw_custs) >= 4:
                break

    raw_sups = raw_sups[:4]
    raw_custs = raw_custs[:4]

    def _default_shares(n: int) -> list[float]:
        weights = [0.42, 0.27, 0.18, 0.13][:n]
        s = sum(weights) or 1.0
        return [round(w / s * 0.78, 3) for w in weights]

    exclude_ids = {company_id} | {x[0] for x in raw_sups} | {x[0] for x in raw_custs}

    def _enrich_nodes(items: list[tuple], relation: str, base_flow: float) -> list[dict]:
        def_shares = _default_shares(len(items))
        nodes = []
        for idx, (cp_id, amt, share) in enumerate(items):
            if cp_id not in store.profiles.index:
                continue
            row = store.profiles.loc[cp_id]
            brief = store.brief(cp_id)
            eff_share = float(share) if (share is not None and share > 0) else def_shares[idx]
            flow_rub = float(amt) / 4.0 if (amt is not None and amt > base_flow * 0.05) else base_flow * eff_share

            has_neg = bool(row.get("NEGATIVEMARK") == 1 or row.get("NEGATIVEMARK") == 1.0)
            fts_raw = str(clean(row.get("FTS_COUNTRY_NAME")) or "").strip()
            fts_list = [x.strip().title() for x in fts_raw.split(",") if x.strip()] if fts_raw else []

            # Проверка скрытого 2-го уровня (Tier-2): есть ли у нашего поставщика импортёр или токсичный узел
            tier2_chain = None
            hop2_list = store.suppliers.get(cp_id, []) if relation == "supplier" else store.customers.get(cp_id, [])
            for h2_id, _, _ in hop2_list[:5]:
                if h2_id in store.profiles.index and h2_id != company_id:
                    r2 = store.profiles.loc[h2_id]
                    r2_neg = bool(r2.get("NEGATIVEMARK") == 1 or r2.get("NEGATIVEMARK") == 1.0)
                    r2_fts = str(clean(r2.get("FTS_COUNTRY_NAME")) or "").strip()
                    if r2_neg or r2_fts:
                        tier2_chain = {
                            "id": h2_id,
                            "okved": str(clean(r2.get("MAINOKVED_NAME")) or "Узел 2-го уровня")[:38],
                            "fts": r2_fts.title() if r2_fts else None,
                            "negative_mark": r2_neg,
                        }
                        break

            # Проверяем свежие новости по профилю контрагента
            cp_ctx = build_context(cp_id, role="ceo")
            cp_ranked = rank_events(cp_ctx, pool, now=now, min_relevance=32)
            top_risk_ev = next((x for x in cp_ranked if x.get("impact") in ("risk", "mixed")), None)

            status = "healthy"
            reasons = []
            if has_neg:
                status = "critical"
                reasons.append("Зафиксирована негативная риск-метка (комплаенс / платёжная дисциплина)")
            if top_risk_ev and top_risk_ev["relevance"] >= 48:
                status = "critical" if (has_neg or top_risk_ev["relevance"] >= 68) else "warning"
                reasons.append(f"Под ударом свежей новости ({top_risk_ev['relevance']}% значимости)")
            if fts_list and status == "healthy":
                status = "warning"
                reasons.append(f"Внешнеторговый контур ({', '.join(fts_list[:2])}): чувствительность к курсу и расчётам")
            if tier2_chain and status == "healthy":
                status = "warning"
                t2_desc = f"ВЭД ({tier2_chain['fts']})" if tier2_chain["fts"] else "риск-метка"
                reasons.append(f"Скрытый риск 2-го звена ({tier2_chain['id']}: {t2_desc})")

            risk_rub = flow_rub * (0.35 if status == "critical" else (0.15 if status == "warning" else 0.0))
            rescues = (
                _find_rescue_alternatives(
                    store,
                    exclude_ids,
                    brief.get("okved_code"),
                    brief.get("region") or comp.get("region"),
                    avoid_fts=bool(fts_list),
                    limit=3,
                )
                if status in ("critical", "warning") and relation == "supplier"
                else []
            )

            nodes.append({
                "id": cp_id,
                "relation": relation,
                "title": _short_company_title(brief),
                "okved": brief.get("okved") or "Отрасль не указана",
                "okved_code": brief.get("okved_code"),
                "region": brief.get("region") or "РФ",
                "share_pct": round(eff_share * 100.0, 1),
                "flow_rub": round(flow_rub),
                "flow_fmt": fmt_rub(flow_rub),
                "risk_rub": round(risk_rub),
                "risk_fmt": fmt_rub(risk_rub) if risk_rub > 0 else None,
                "status": status,
                "negative_mark": has_neg,
                "fts_countries": fts_list,
                "tier2": tier2_chain,
                "reasons": reasons or ["Стабильный контур расчётов, негативных сигналов за период нет"],
                "hit_event": (
                    {
                        "id": top_risk_ev["event"]["id"],
                        "title": top_risk_ev["event"]["title"],
                        "relevance": top_risk_ev["relevance"],
                    }
                    if top_risk_ev
                    else None
                ),
                "rescue_alternatives": rescues,
            })
        return nodes

    suppliers = _enrich_nodes(raw_sups, "supplier", q_out)
    customers = _enrich_nodes(raw_custs, "customer", q_in)
    all_nodes = suppliers + customers
    total_at_risk = sum(n["risk_rub"] for n in all_nodes)
    critical_cnt = sum(1 for n in all_nodes if n["status"] == "critical")
    warning_cnt = sum(1 for n in all_nodes if n["status"] == "warning")

    return {
        "company_id": company_id,
        "scope": scope_note,
        "center": {
            "id": company_id,
            "title": SECTION_NAMES.get(okved_section(comp.get("okved_code")) or "", comp.get("okved") or company_id),
            "okved": comp.get("okved"),
            "region": comp.get("region") or "РФ",
            "quarterly_in_fmt": fmt_rub(q_in),
            "quarterly_out_fmt": fmt_rub(q_out),
            "group_size": (comp.get("group") or {}).get("size", 1),
        },
        "suppliers": suppliers,
        "customers": customers,
        "summary": {
            "total_nodes": len(all_nodes),
            "critical_count": critical_cnt,
            "warning_count": warning_cnt,
            "cash_flow_at_risk_rub": round(total_at_risk),
            "cash_flow_at_risk_fmt": fmt_rub(total_at_risk) if total_at_risk > 0 else "0 ₽",
            "tier2_alerts_count": sum(1 for n in all_nodes if n.get("tier2")),
        },
    }


# ==============================================================================
# 3. НАГЛЯДНЫЙ «КАЛЬКУЛЯТОР УДАРА ПО ПРИБЫЛИ» (WHAT-IF ПОЛЗУНКИ + СЦЕНАРИИ ЦМИ)
# ==============================================================================
PRESETS = {
    "cmi_base": {
        "key": "cmi_base",
        "label": "Прогноз ЦМИ Альфа-Банка",
        "subtitle": "Умеренно жёсткая ДКП, плавная адаптация курса и логистики",
        "key_rate_bp": 100,
        "fx_pct": 6,
        "logistics_pct": 7,
        "demand_pct": -2,
    },
    "storm": {
        "key": "storm",
        "label": "Жёсткий шторм",
        "subtitle": "Скачок ставки +300 б.п., ослабление рубля на 18% и удорожание перевозок",
        "key_rate_bp": 300,
        "fx_pct": 18,
        "logistics_pct": 16,
        "demand_pct": -9,
    },
    "easing": {
        "key": "easing",
        "label": "Смягчение ЦБ и рост",
        "subtitle": "Снижение ключевой ставки на 250 б.п. и оживление спроса",
        "key_rate_bp": -250,
        "fx_pct": -4,
        "logistics_pct": 2,
        "demand_pct": 8,
    },
}


def derive_preset_from_event(event_id: str) -> Optional[dict]:
    ev = get_event(event_id)
    if not ev:
        return None
    kr, fx, log, dem = 0, 0, 0, 0
    for f in ev.get("factors", []):
        code = f.get("factor")
        d = int(f.get("direction") or 1)
        if code in ("key_rate", "bond_market"):
            kr += 200 * d
        elif code in ("fx_cny", "fx_rub", "sanctions", "fx_regulation"):
            fx += 12 * d
        elif code in ("logistics", "energy_fuel", "tariffs", "import_costs", "metals"):
            log += 10 * d
        elif code in ("consumer_demand", "construction", "economic_growth", "budget"):
            dem += 7 * d
        elif code in ("tax_burden", "labor", "inflation"):
            log += 6 * d
    if kr == 0 and fx == 0 and log == 0 and dem == 0:
        log = 8
    return {
        "key": "from_event",
        "label": "Сценарий из открытой новости",
        "subtitle": ev["title"][:80],
        "key_rate_bp": max(-400, min(600, kr)),
        "fx_pct": max(-15, min(35, fx)),
        "logistics_pct": max(-10, min(35, log)),
        "demand_pct": max(-20, min(20, dem)),
    }


def simulate_profit_impact(
    company_id: str,
    *,
    key_rate_bp: int = 100,
    fx_pct: int = 6,
    logistics_pct: int = 7,
    demand_pct: int = -2,
    event_id: Optional[str] = None,
) -> dict:
    ctx = build_context(company_id, role="cfo")
    comp = ctx["company"]
    flags = comp.get("profile_flags") or {}
    overrides = comp.get("user_overrides") or {}
    q_in, q_out, basis = _operational_quarterly_base(company_id, ctx)
    base_ebitda_q = max(q_in - q_out, q_in * 0.09)

    has_credit = bool(flags.get("has_credit"))
    floating = bool(overrides.get("floating_rate"))
    has_dep = bool(flags.get("has_deposits"))
    has_fts = bool(flags.get("has_fts"))

    # 1. Кредитный канал (квартальное изменение процентных платежей)
    debt_principal = q_in * (0.95 if has_credit else 0.18)
    pass_rate = 0.85 if floating else (0.55 if has_credit else 0.15)
    credit_delta = -debt_principal * (key_rate_bp / 10000.0) * pass_rate / 4.0

    # 2. Депозитный канал (доходность на свободный остаток)
    cash_pool = q_in * (0.34 if has_dep else 0.08)
    deposit_delta = cash_pool * (key_rate_bp / 10000.0) * 0.78 / 4.0

    # 3. Закупочно-валютный и логистический канал
    imp_share = float(overrides.get("import_share_pct") or (38.0 if has_fts else 14.0)) / 100.0
    fx_cost_delta = -q_out * imp_share * (fx_pct / 100.0) * 0.65
    log_sens = sector_sensitivity(comp.get("okved_code")).get("logistics", (0.35, -1))[0]
    log_cost_delta = -q_out * (0.18 + 0.25 * log_sens) * (logistics_pct / 100.0)
    procurement_delta = fx_cost_delta + log_cost_delta

    # 4. Спрос и выручка (маржинальный вклад)
    exporter = overrides.get("trade_mode") == "export"
    fx_rev_boost = q_in * 0.30 * (fx_pct / 100.0) if exporter else 0.0
    demand_delta = q_in * 0.28 * (demand_pct / 100.0) + fx_rev_boost

    net_delta = credit_delta + deposit_delta + procurement_delta + demand_delta
    stressed_cf = base_ebitda_q + net_delta
    cushion_pct = round(100.0 * stressed_cf / max(base_ebitda_q, 1.0))

    if stressed_cf < 0:
        status = "cash_gap"
        status_label = "Риск кассового разрыва — требуется защита ликвидности"
    elif net_delta < -base_ebitda_q * 0.25:
        status = "tight"
        status_label = "Заметное сжатие прибыли — рекомендуем хеджировать издержки"
    elif net_delta > base_ebitda_q * 0.08:
        status = "gain"
        status_label = "Плюс к денежному потоку — можно усилить доходность и долю рынка"
    else:
        status = "safe"
        status_label = "Запас прочности достаточен — бизнес держит удар"

    # Подбор конкретного действия и продукта Альфа-Бизнеса под главный фактор потерь/выгоды
    worst = min(
        [
            ("fx", fx_cost_delta, "Валютный форвард / фиксация курса расчётов ВЭД", "Казначей: рассчитать лимит форварда под ближайшие контракты"),
            ("credit", credit_delta, "Процентный своп (IRS) / реструктуризация графика выборки", "CFO: проверить долю долга с плавающей ставкой и условия фиксации"),
            ("logistics", log_cost_delta, "Оборотное финансирование / факторинг под запас сырья", "Директор по закупкам: зафиксировать объём и цены у резервных поставщиков"),
            ("demand", demand_delta, "Банковская гарантия под госзаказ и крупные тендеры", "Коммерческий директор: пересмотреть отсрочки и фокус на устойчивых заказчиков"),
        ],
        key=lambda x: x[1],
    )
    if net_delta >= 0 and deposit_delta >= abs(worst[1]):
        rec_product = "Казначейский депозит / овернайт с повышенной ставкой в Альфа-Бизнесе"
        rec_task = "Казначей: разместить свободный остаток под текущую ставку рынка"
    else:
        rec_product = worst[2]
        rec_task = worst[3]

    ev_preset = derive_preset_from_event(event_id) if event_id else None

    return {
        "company_id": company_id,
        "basis": basis,
        "inputs": {
            "key_rate_bp": key_rate_bp,
            "fx_pct": fx_pct,
            "logistics_pct": logistics_pct,
            "demand_pct": demand_pct,
        },
        "baseline": {
            "quarterly_revenue_rub": round(q_in),
            "quarterly_revenue_fmt": fmt_rub(q_in),
            "quarterly_costs_rub": round(q_out),
            "quarterly_costs_fmt": fmt_rub(q_out),
            "base_surplus_rub": round(base_ebitda_q),
            "base_surplus_fmt": fmt_rub(base_ebitda_q),
        },
        "channels": [
            {"key": "demand", "label": "Выручка и спрос клиентов", "delta_rub": round(demand_delta), "delta_fmt": fmt_rub(abs(demand_delta)), "sign": 1 if demand_delta >= 0 else -1},
            {"key": "procurement", "label": "Импорт, сырьё и логистика", "delta_rub": round(procurement_delta), "delta_fmt": fmt_rub(abs(procurement_delta)), "sign": 1 if procurement_delta >= 0 else -1},
            {"key": "credit", "label": "Проценты по кредитам и лизингу", "delta_rub": round(credit_delta), "delta_fmt": fmt_rub(abs(credit_delta)), "sign": 1 if credit_delta >= 0 else -1},
            {"key": "deposit", "label": "Доход по депозитам и остаткам", "delta_rub": round(deposit_delta), "delta_fmt": fmt_rub(abs(deposit_delta)), "sign": 1 if deposit_delta >= 0 else -1},
        ],
        "result": {
            "net_quarterly_delta_rub": round(net_delta),
            "net_quarterly_delta_fmt": ("+" if net_delta >= 0 else "−") + fmt_rub(abs(net_delta)),
            "stressed_surplus_rub": round(stressed_cf),
            "stressed_surplus_fmt": ("−" if stressed_cf < 0 else "") + fmt_rub(abs(stressed_cf)),
            "safety_cushion_pct": max(-100, min(200, cushion_pct)),
            "status": status,
            "status_label": status_label,
            "recommended_product": rec_product,
            "recommended_task": rec_task,
        },
        "presets": list(PRESETS.values()) + ([ev_preset] if ev_preset else []),
    }

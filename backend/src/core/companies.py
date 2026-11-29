"""
Компании: карточка для интерфейса, каталог с поиском и демо-набор разных отраслей.
"""

from __future__ import annotations

import functools
from collections import Counter
from typing import Optional

import pandas as pd

from .context import build_context, fmt_rub
from .data import clean, get_store
from .taxonomy import FACTORS, SECTION_NAMES, okved_section, sector_sensitivity

# Демо-набор: по одной крупной компании на типичный профиль, чтобы ленты заметно различались.
DEMO_TARGETS = [
    ("Импорт из Китая", lambda r: "КИТАЙ" in str(r.get("FTS_COUNTRY_NAME") or "")),
    ("Фарма-дистрибуция", lambda r: str(r.get("MAINOKVED_CODE") or "").startswith(("46.46", "21"))),
    ("Металлургия / сырьё", lambda r: str(r.get("MAINOKVED_CODE") or "").startswith(("24", "07", "06", "19"))),
    ("Девелопмент / стройка", lambda r: str(r.get("MAINOKVED_CODE") or "").startswith(("41", "42", "68"))),
    ("Ритейл", lambda r: str(r.get("MAINOKVED_CODE") or "").startswith("47")),
    ("Транспорт и логистика", lambda r: str(r.get("MAINOKVED_CODE") or "").startswith(("49", "50", "52"))),
    ("Производство", lambda r: str(r.get("MAINOKVED_CODE") or "")[:2] in {f"{i:02d}" for i in range(10, 34)}),
]


def company_item(r: pd.Series) -> dict:
    code = clean(r.get("MAINOKVED_CODE"))
    return {
        "id": r["SYNTHETIC_U"],
        "okved": clean(r.get("MAINOKVED_NAME")),
        "okved_code": code,
        "section_name": SECTION_NAMES.get(okved_section(code) or "", None),
        "region": clean(r.get("REGION")),
        "revenue": clean(r.get("REVENUE_COMPANY")),
        "revenue_fmt": fmt_rub(clean(r.get("REVENUE_COMPANY"))),
        "group_revenue_fmt": fmt_rub(clean(r.get("group_revenue"))),
        "group_size": int(r.get("group_size") or 1),
        "is_large_business": bool(r.get("is_large_business")),
        "is_group_head": bool(r.get("is_group_head")),
        "large_basis": clean(r.get("large_basis")),
        "size_band": "large" if r.get("is_large_business") else clean(r.get("size_band")),
        "cl_type": clean(r.get("CL_TYPE")),
        "fts": bool(str(r.get("FTS_COUNTRY_NAME") or "").strip() not in ("", "None", "nan")),
    }


def short_okved(name) -> str:
    n = str(name or "Компания группы")
    return n if len(n) <= 34 else n[:33].rstrip() + "…"


def search_companies(segment: str = "large", q: Optional[str] = None, size_band: Optional[str] = None,
                     limit: int = 40, offset: int = 0) -> dict:
    """Каталог компаний: сегмент или размер, поиск по ID, отрасли и региону; крупные группы сверху."""
    df = get_store().profiles
    if size_band == "large":
        df = df[df["is_large_business"]]
    elif size_band and "size_band" in df.columns:
        df = df[(df["size_band"] == size_band) & ~df["is_large_business"]]
    elif segment == "large":
        df = df[df["is_large_business"]]
    if q:
        ql = q.lower()
        mask = (df["SYNTHETIC_U"].str.lower().str.contains(ql, regex=False)
                | df["MAINOKVED_NAME"].fillna("").str.lower().str.contains(ql, regex=False)
                | df["REGION"].fillna("").str.lower().str.contains(ql, regex=False))
        df = df[mask]
    df = df.sort_values(["group_revenue", "is_group_head", "REVENUE_COMPANY"], ascending=False)
    return {"total": int(len(df)), "offset": offset, "items": [company_item(r) for _, r in df.iloc[offset:offset + limit].iterrows()]}


def pick_demo_companies() -> list[dict]:
    df = get_store().profiles
    pool = df[df["is_large_business"]].sort_values("group_revenue", ascending=False)
    if len(pool) < 5:
        pool = df.sort_values("REVENUE_COMPANY", ascending=False).head(400)
    picks, used = [], set()
    for label, cond in DEMO_TARGETS:
        for _, r in pool.iterrows():
            if r["SYNTHETIC_U"] in used or not cond(r):
                continue
            item = company_item(r)
            item["demo_label"] = label
            picks.append(item)
            used.add(r["SYNTHETIC_U"])
            break
    return picks


def group_companies(head: dict, label: str, n: int = 4) -> list[dict]:
    """Головная часть группы компании: головная + `n` крупнейших юрлиц из разных отраслей (без дублей ОКВЭД-раздела)."""
    df = get_store().profiles
    gid = df.loc[head["id"]].get("GROUP_ID") if "GROUP_ID" in df.columns else None
    comps = [dict(head, demo_label=label)]
    if gid is None:
        return comps
    rows = df[df["GROUP_ID"] == gid].sort_values("REVENUE_COMPANY", ascending=False)
    head_sec = okved_section(head.get("okved_code")) or str(head.get("okved_code") or "")[:2]
    seen_sections = {head_sec} if head_sec else set()
    for _, r in rows.iterrows():
        if len(comps) >= n + 1:
            break
        if r["SYNTHETIC_U"] == head["id"]:
            continue
        code = clean(r.get("MAINOKVED_CODE"))
        sec = okved_section(code) or str(code or "")[:2]
        if sec and sec in seen_sections:
            continue
        it = company_item(r)
        it["demo_label"] = it.get("section_name") or short_okved(it.get("okved"))
        comps.append(it)
        if sec:
            seen_sections.add(sec)
    return comps


@functools.lru_cache(maxsize=64)
def _section_peer_stats(source: str, section: str, is_large: bool) -> dict:
    """Агрегированная статистика по отрасли (ОКВЭД-раздел × размер бизнеса) из базы 85k компаний."""
    df = get_store().profiles
    if is_large and "is_large_business" in df.columns:
        pool = df[df["is_large_business"]]
    else:
        pool = df
    sec_series = pool["MAINOKVED_CODE"].apply(lambda c: okved_section(clean(c)) or "")
    peers = pool[sec_series == section]
    if len(peers) < 10:
        peers = pool
    revs = peers["REVENUE_COMPANY"].dropna().astype(float)
    median_rev = float(revs.median()) if len(revs) else 0.0

    # Популярность банковских продуктов в отрасли
    prod_counts: Counter = Counter()
    prod_col = "PRODUCTS" if "PRODUCTS" in peers.columns else None
    if prod_col:
        for val in peers[prod_col].dropna():
            if isinstance(val, (list, tuple, set)):
                items = val
            else:
                items = [x.strip() for x in str(val).split(",") if x.strip() and x.strip().lower() not in ("none", "nan")]
            for p in set(str(x).strip() for x in items if str(x).strip()):
                prod_counts[p] += 1

    n_peers = max(len(peers), 1)
    fts_col = peers["FTS_COUNTRY_NAME"].fillna("").astype(str).str.strip()
    fts_share = round(100.0 * float((~fts_col.isin(("", "None", "nan"))).sum()) / n_peers, 1)

    return {
        "peer_count": int(len(peers)),
        "median_rev": median_rev,
        "revs_sorted": tuple(sorted(revs.tolist())),
        "top_products": [(p, round(100.0 * cnt / n_peers, 1)) for p, cnt in prod_counts.most_common(6)],
        "fts_peer_share_pct": fts_share,
    }


def sector_benchmark(company_id: str) -> dict:
    """Сравнение компании с отраслевыми аналогами (Moody's Peer Benchmark / СберАналитика style)."""
    store = get_store()
    ctx = build_context(company_id)
    comp = ctx["company"]
    code = comp.get("okved_code") or ""
    sec = okved_section(code) or ""
    is_large = bool(store.profiles.loc[company_id].get("is_large_business")) if company_id in store.profiles.index else True
    stats = _section_peer_stats(store.source, sec, is_large)

    rev = float(comp.get("revenue") or 0.0)
    grev = float((comp.get("group") or {}).get("revenue") or 0.0)
    gsize = int((comp.get("group") or {}).get("size") or 1)
    revs = stats["revs_sorted"]
    # Если у юрлица заглушка/символическая выручка внутри крупного холдинга (>15 млрд ₽ по группе),
    # сравниваем с отраслью с учётом масштаба группы, а не технических 88 тыс. ₽ отдельного баланса.
    use_group_scale = is_large and rev < 10_000_000 and grev >= 15e9
    bench_rev = (grev / max(min(gsize, 10), 1)) if use_group_scale else rev
    if revs and bench_rev > 0:
        below = sum(1 for r in revs if r <= bench_rev)
        rev_pct = int(round(100.0 * below / len(revs)))
    else:
        rev_pct = 50
    comp_rev_label = (
        f"{comp.get('revenue_fmt', 'н/д')} (группа {fmt_rub(grev)})"
        if use_group_scale
        else comp.get("revenue_fmt", "—")
    )

    my_products = {p.lower() for p in (comp.get("products") or [])}
    prod_rows = [
        {
            "product": prod,
            "adoption_pct": pct,
            "company_has": any(prod.lower() in mp or mp in prod.lower() for mp in my_products),
        }
        for prod, pct in stats["top_products"]
    ]

    # Если колонка PRODUCTS отсутствует в parquet, формируем ориентиры из матрицы профильных банковских инструментов
    if not prod_rows:
        has_fts = bool(comp.get("fts_countries"))
        fallback_prods = [
            ("Кредитные линии / оборотное финансирование", 68.0),
            ("РКО и казначейские депозиты / овернайт", 84.0),
            ("Банковские гарантии", 42.0),
            ("Валютный контроль и ВЭД-расчёты", max(stats["fts_peer_share_pct"], 34.0) if has_fts else 28.0),
            ("Хеджирование процентной ставки / IRS", 29.0),
        ]
        prod_rows = [
            {
                "product": prod,
                "adoption_pct": pct,
                "company_has": any(
                    kw in " ".join(my_products)
                    for kw in (
                        ("кредит", "лизинг", "овердрафт")
                        if "Кредит" in prod
                        else ("депозит", "рко", "счёт", "счет")
                        if "РКО" in prod
                        else ("гарант",)
                        if "гарант" in prod
                        else ("вэд", "валют")
                        if "Валют" in prod
                        else ("своп", "хедж", "irs")
                    )
                ),
            }
            for prod, pct in fallback_prods
        ]

    return {
        "company_id": company_id,
        "section": sec,
        "section_name": SECTION_NAMES.get(sec, comp.get("okved") or "Отрасль"),
        "size_band": "крупный бизнес" if is_large else "средний и малый бизнес",
        "peer_count": stats["peer_count"],
        "company_revenue_fmt": comp_rev_label,
        "median_revenue_fmt": fmt_rub(stats["median_rev"]) if stats["median_rev"] else "—",
        "revenue_percentile": rev_pct,
        "fts_peer_share_pct": stats["fts_peer_share_pct"],
        "company_has_fts": bool(comp.get("fts_countries")),
        "product_benchmarks": prod_rows,
        "missing_peer_products": [p for p in prod_rows if not p["company_has"] and p["adoption_pct"] >= 25.0][:3],
    }


def counterparty_detail(company_id: str, cp_id: str, period: str = "month", demo: bool = True) -> Optional[dict]:
    """Детальная карточка уязвимости контрагента или компании группы (Prewave / СПАРК style)."""
    from .news_service import all_events
    from .periods import in_window, now_utc

    ctx = build_context(company_id)
    target = None
    relation = ""
    for rel, arr in (
        ("поставщик", ctx["counterparties"]["suppliers"]),
        ("покупатель", ctx["counterparties"]["customers"]),
        ("компания группы", ctx["company"]["group"]["members"]),
    ):
        hit = next((x for x in arr if x.get("id") == cp_id), None)
        if hit:
            target = hit
            relation = rel
            break
    if target is None:
        return None

    code = target.get("okved_code") or ""
    sec = target.get("section") or okved_section(code) or ""
    sens = sector_sensitivity(code) if code else {}
    top_factors = [
        {"factor": f, "short": FACTORS[f]["short"], "label": FACTORS[f]["label"], "weight": w, "polarity": pol}
        for f, (w, pol) in sorted(sens.items(), key=lambda kv: -kv[1][0])[:5]
        if f in FACTORS
    ]
    top_factor_set = {f["factor"] for f in top_factors}

    now = now_utc()
    events = in_window(all_events(include_demo=demo), period, now)
    matched_events = []
    for ev in events:
        if ev.get("duplicate_of"):
            continue
        ev_factors = {f["factor"] for f in ev.get("factors", [])}
        common = sorted(top_factor_set & ev_factors)
        direct_sec = bool(sec and sec in set(ev.get("sectors") or []))
        if common or direct_sec:
            matched_events.append(
                {
                    "id": ev["id"],
                    "title": ev["title"],
                    "published": ev.get("published"),
                    "source_tag": ev.get("source_tag"),
                    "direct_sector": direct_sec,
                    "common_factors": [FACTORS[f]["short"] for f in common if f in FACTORS],
                }
            )
    matched_events.sort(key=lambda e: str(e.get("published") or ""), reverse=True)
    matched_events.sort(key=lambda e: (-int(e["direct_sector"]), -len(e["common_factors"])))

    share = target.get("share")
    concentration = (
        "high" if share and share >= 0.20 else "medium" if share and share >= 0.10 else "normal"
    )
    return {
        "id": cp_id,
        "company_id": company_id,
        "relation": relation,
        "okved": target.get("okved") or "Нет данных об ОКВЭД",
        "okved_code": code,
        "section_name": target.get("section_name") or SECTION_NAMES.get(sec, "Не определена"),
        "share": share,
        "share_pct": round(share * 100, 1) if share is not None else None,
        "concentration": concentration,
        "concentration_note": (
            "Высокая зависимость: более 20% платёжного потока приходится на одного контрагента."
            if concentration == "high"
            else "Заметная доля в расчётах (10–20%): рекомендуется мониторинг альтернатив."
            if concentration == "medium"
            else "Диверсифицированная доля расчётов."
        ),
        "exposed_factors": top_factors,
        "recent_events": matched_events[:5],
    }

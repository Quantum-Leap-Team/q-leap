"""
Компании: карточка для интерфейса, каталог с поиском и демо-набор разных отраслей.
"""

from __future__ import annotations

from typing import Optional

import pandas as pd

from .context import fmt_rub
from .data import clean, get_store
from .taxonomy import SECTION_NAMES, okved_section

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
    """Головная часть группы компании: `n` крупнейших юрлиц, головная — с подписью демо-набора."""
    df = get_store().profiles
    gid = df.loc[head["id"]].get("GROUP_ID") if "GROUP_ID" in df.columns else None
    rows = df[df["GROUP_ID"] == gid].sort_values("REVENUE_COMPANY", ascending=False).head(n) if gid is not None else df.loc[[head["id"]]]
    comps = []
    for _, r in rows.iterrows():
        it = company_item(r)
        it["demo_label"] = label if it["id"] == head["id"] else short_okved(it.get("okved"))
        comps.append(it)
    if head["id"] not in {c["id"] for c in comps}:
        comps.insert(0, head)
    return comps

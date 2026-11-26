"""
Слой данных: единая точка загрузки профилей компаний и графа связей.

Почему отдельный модуль:
  * раньше parquet (5 МБ) перечитывался на каждый запрос — теперь загружается
    один раз и кешируется в памяти процесса;
  * исправлена семантика «крупного бизнеса»: по условиям кейса это выручка
    свыше 15 млрд ₽ (у компании или у её группы компаний);
  * граф контрагентов строится из сырых платежей (если CSV доступен) или из
    top-контрагентов enriched-профиля; петли «компания → сама себе» убраны.

Модуль зависит только от pandas/numpy — его можно тестировать без
FastAPI/FAISS/LLM.
"""

from __future__ import annotations

import logging
import os
from collections import defaultdict
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Any, Optional

import numpy as np
import pandas as pd

logger = logging.getLogger("qleap.core.data")

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent.parent
DATA_DIR = PROJECT_ROOT / "data"
# Изменяемые данные рантайма (инсайты, аудит, обратная связь) — отдельно от исходных.
RUNTIME_DIR = Path(os.environ.get("QLEAP_RUNTIME_DIR") or (DATA_DIR / "runtime"))
PROFILES_PARQUET = DATA_DIR / "enriched" / "company_profiles.parquet"
PROFILES_JSON = DATA_DIR / "enriched" / "company_profiles.json"  # выборка 1000 строк

# Возможные места сырых CSV кейса (необязательны: без них граф строится по top-3).
RAW_DIRS = [PROJECT_ROOT / "upload", DATA_DIR / "raw"]
PAYMENTS_CSV_NAME = "df_Uid_payment_hack.csv"

# Порог крупного бизнеса по условиям кейса (стр. 4): выручка свыше 15 млрд ₽.
LARGE_BUSINESS_REVENUE = 15_000_000_000

# Продуктовые флаги кейса. FTS_FLAG сюда НЕ входит: это признак наличия
# компании в базе ФТС (внешнеэкономическая деятельность), а не продукт банка.
PRODUCT_FLAGS = {
    "CL_PRODUCT_RKO_MARK": "РКО",
    "CL_PRODUCT_GAR_MARK": "Банковские гарантии",
    "CL_PRODUCT_LOA_MARK": "Кредитование",
    "CL_PRODUCT_LEA_MARK": "Лизинг",
    "CL_PRODUCT_DEP_MARK": "Депозиты",
    "CL_PRODUCT_ZPP_MARK": "Зарплатный проект",
    "FACTORING_MARK": "Факторинг",
}

LIST_COLUMNS = (
    "alpha_products",
    "person_cities_top",
    "person_regions_top",
    "top_outgoing_counterparties",
    "top_incoming_counterparties",
)


# --------------------------------------------------------------------------- #
# Утилиты нормализации
# --------------------------------------------------------------------------- #

def as_list(v: Any) -> list:
    """ndarray / list / None / NaN → list."""
    if v is None:
        return []
    if isinstance(v, np.ndarray):
        return [x for x in v.tolist() if x is not None]
    if isinstance(v, (list, tuple)):
        return [x for x in v if x is not None]
    try:
        if pd.isna(v):
            return []
    except (TypeError, ValueError):
        pass
    return [v]


def as_float(v: Any, default: float = 0.0) -> float:
    try:
        if v is None or (isinstance(v, float) and np.isnan(v)):
            return default
        return float(v)
    except (TypeError, ValueError):
        return default


def flag(v: Any) -> bool:
    return as_float(v, 0.0) >= 1.0


def clean(v: Any) -> Any:
    """Делает значение JSON-сериализуемым (numpy → python, NaN → None)."""
    if isinstance(v, np.ndarray):
        return [clean(x) for x in v.tolist()]
    if isinstance(v, (list, tuple)):
        return [clean(x) for x in v]
    if isinstance(v, dict):
        return {k: clean(x) for k, x in v.items()}
    if isinstance(v, (np.integer,)):
        return int(v)
    if isinstance(v, (np.floating,)):
        v = float(v)
    if isinstance(v, float) and np.isnan(v):
        return None
    return v


# --------------------------------------------------------------------------- #
# Загрузка профилей
# --------------------------------------------------------------------------- #

def _read_profiles() -> tuple[pd.DataFrame, str]:
    override = os.environ.get("QLEAP_PROFILES_PATH")
    if override:
        p = Path(override)
        df = pd.read_json(p) if p.suffix == ".json" else pd.read_parquet(p)
        return df, str(p)
    if PROFILES_PARQUET.exists():
        try:
            return pd.read_parquet(PROFILES_PARQUET), str(PROFILES_PARQUET)
        except Exception as exc:  # нет pyarrow — падаем на JSON-выборку
            logger.warning("parquet недоступен (%s); использую JSON-выборку", exc)
    if PROFILES_JSON.exists():
        return pd.read_json(PROFILES_JSON), str(PROFILES_JSON)
    raise FileNotFoundError(
        "Нет профилей компаний. Запустите archive/scripts/build_company_profiles.py"
    )


@dataclass
class DataStore:
    profiles: pd.DataFrame
    source: str
    # Граф платежей: u -> [(counterparty, amount|None, share|None)]
    suppliers: dict[str, list[tuple]] = field(default_factory=dict)
    customers: dict[str, list[tuple]] = field(default_factory=dict)
    graph_source: str = "top3"
    groups: dict[str, list[str]] = field(default_factory=dict)

    # ------------------------------------------------------------------ #
    def has(self, uid: str) -> bool:
        return uid in self.profiles.index

    def row(self, uid: str) -> pd.Series:
        if uid not in self.profiles.index:
            raise KeyError(f"Компания {uid} не найдена")
        return self.profiles.loc[uid]

    def brief(self, uid: str) -> dict:
        """Короткая карточка контрагента/участника группы."""
        if uid not in self.profiles.index:
            return {"id": uid, "known": False}
        r = self.profiles.loc[uid]
        return {
            "id": uid,
            "known": True,
            "okved": clean(r.get("MAINOKVED_NAME")),
            "okved_code": clean(r.get("MAINOKVED_CODE")),
            "sector": clean(r.get("sector")),
            "region": clean(r.get("REGION")),
            "revenue": clean(r.get("REVENUE_COMPANY")),
            "cl_type": clean(r.get("CL_TYPE")),
        }

    def group_members(self, uid: str) -> list[str]:
        gid = self.profiles.loc[uid].get("GROUP_ID") if uid in self.profiles.index else None
        if not gid or (isinstance(gid, float) and np.isnan(gid)):
            return [uid]
        return self.groups.get(gid, [uid])


def _enrich(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    for col in LIST_COLUMNS:
        if col in df.columns:
            df[col] = df[col].apply(as_list)
    if "REVENUE_COMPANY" in df.columns:
        df["REVENUE_COMPANY"] = pd.to_numeric(df["REVENUE_COMPANY"], errors="coerce")
        # 1000 — техническая заглушка (c Q&A сессии), считаем как null
        df.loc[df["REVENUE_COMPANY"] == 1000, "REVENUE_COMPANY"] = np.nan
    if "MAINOKVED_CODE" in df.columns:
        df["MAINOKVED_CODE"] = df["MAINOKVED_CODE"].astype(str).replace({"nan": None, "None": None})

    # Группа компаний: суммарная выручка и численность группы.
    if "GROUP_ID" in df.columns:
        g = df.groupby("GROUP_ID")["REVENUE_COMPANY"]
        df["group_revenue"] = df["GROUP_ID"].map(g.sum(min_count=1))
        df["group_size"] = df["GROUP_ID"].map(df.groupby("GROUP_ID").size())
    else:
        df["group_revenue"] = df["REVENUE_COMPANY"]
        df["group_size"] = 1

    rev = df["REVENUE_COMPANY"].fillna(0)
    grev = df["group_revenue"].fillna(0)
    # Крупный бизнес (Q&A): выручка компании от 15 млрд ₽ либо суммарная выручка её группы
    # от 15 млрд ₽ — в сегмент входят все юрлица такой группы, а не только головная компания.
    if "GROUP_ID" in df.columns:
        gmax = df.groupby("GROUP_ID")["REVENUE_COMPANY"].transform("max").fillna(0)
        is_head = (rev > 0) & (rev >= gmax)
    else:
        is_head = rev > 0
    df["is_group_head"] = is_head
    by_company = rev >= LARGE_BUSINESS_REVENUE
    by_group = grev >= LARGE_BUSINESS_REVENUE
    df["is_large_business"] = by_company | by_group
    df["large_basis"] = np.where(by_company, "company", np.where(by_group, "group", None))

    # Список продуктов банка заново (без FTS_FLAG).
    def _products(r) -> list[str]:
        return [label for col, label in PRODUCT_FLAGS.items() if col in r.index and flag(r[col])]

    df["bank_products"] = df.apply(_products, axis=1)
    return df


def _find_payments_csv() -> Optional[Path]:
    for d in RAW_DIRS:
        p = d / PAYMENTS_CSV_NAME
        if p.exists():
            return p
    return None


def _build_graph_from_raw(path: Path, keep: int = 15) -> tuple[dict, dict]:
    df = pd.read_csv(path, sep=";", low_memory=False,
                     dtype={"BENEFICIARY": "string", "PAYER": "string"})
    for col in ("PAY_AMT", "PAY_CNT"):
        if df[col].dtype == object:
            df[col] = pd.to_numeric(
                df[col].astype(str).str.replace(",", ".", regex=False), errors="coerce")
    df = df.dropna(subset=["PAYER", "BENEFICIARY"])
    df = df[df["PAYER"] != df["BENEFICIARY"]]
    agg = df.groupby(["PAYER", "BENEFICIARY"], as_index=False)["PAY_AMT"].sum()

    suppliers: dict[str, list[tuple]] = {}
    customers: dict[str, list[tuple]] = {}
    out_tot = agg.groupby("PAYER")["PAY_AMT"].transform("sum")
    in_tot = agg.groupby("BENEFICIARY")["PAY_AMT"].transform("sum")
    agg["share_out"] = agg["PAY_AMT"] / out_tot.replace(0, np.nan)
    agg["share_in"] = agg["PAY_AMT"] / in_tot.replace(0, np.nan)

    # Компания платит поставщикам (PAYER → BENEFICIARY).
    top_out = agg.sort_values("PAY_AMT", ascending=False).groupby("PAYER").head(keep)
    for payer, grp in top_out.groupby("PAYER"):
        suppliers[payer] = [(b, float(a), float(s) if pd.notna(s) else None)
                            for b, a, s in zip(grp["BENEFICIARY"], grp["PAY_AMT"], grp["share_out"])]
    top_in = agg.sort_values("PAY_AMT", ascending=False).groupby("BENEFICIARY").head(keep)
    for ben, grp in top_in.groupby("BENEFICIARY"):
        customers[ben] = [(p, float(a), float(s) if pd.notna(s) else None)
                          for p, a, s in zip(grp["PAYER"], grp["PAY_AMT"], grp["share_in"])]
    return suppliers, customers


def _build_graph_from_profiles(df: pd.DataFrame) -> tuple[dict, dict]:
    suppliers: dict[str, list[tuple]] = {}
    customers: dict[str, list[tuple]] = {}
    for uid, outs, ins in zip(df.index, df.get("top_outgoing_counterparties", []),
                              df.get("top_incoming_counterparties", [])):
        s = [(c, None, None) for c in as_list(outs) if c != uid]
        c_ = [(c, None, None) for c in as_list(ins) if c != uid]
        if s:
            suppliers[uid] = s
        if c_:
            customers[uid] = c_
    return suppliers, customers


@lru_cache(maxsize=1)
def get_store() -> DataStore:
    df, source = _read_profiles()
    df = _enrich(df)
    df = df.drop_duplicates("SYNTHETIC_U").set_index("SYNTHETIC_U", drop=False)

    raw = _find_payments_csv()
    graph_source = "top3"
    suppliers, customers = {}, {}
    if raw is not None:
        try:
            suppliers, customers = _build_graph_from_raw(raw)
            graph_source = f"raw:{raw.name}"
        except Exception as exc:
            logger.warning("Не удалось прочитать %s: %s", raw, exc)
    if not suppliers:
        suppliers, customers = _build_graph_from_profiles(df)

    groups: dict[str, list[str]] = defaultdict(list)
    if "GROUP_ID" in df.columns:
        for uid, gid in zip(df.index, df["GROUP_ID"]):
            if isinstance(gid, str) and gid:
                groups[gid].append(uid)

    store = DataStore(profiles=df, source=source, suppliers=suppliers,
                      customers=customers, graph_source=graph_source,
                      groups=dict(groups))
    logger.info(
        "Профили: %s (%s); граф: %s; крупный бизнес (>15 млрд, с учётом группы): %s",
        f"{len(df):,}",
        source,
        graph_source,
        f"{int(df['is_large_business'].sum()):,}",
    )
    return store

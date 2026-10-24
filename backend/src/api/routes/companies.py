"""Роутер: список и детали компаний из enriched-профиля."""

from __future__ import annotations

from pathlib import Path
from typing import Optional

import pandas as pd
from fastapi import APIRouter, HTTPException, Query

router = APIRouter()

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent.parent.parent
ENRICHED_PARQUET = PROJECT_ROOT / "data" / "enriched" / "company_profiles.parquet"

# Кеш датафрейма в памяти — переиспользуем между запросами.
_df_cache: pd.DataFrame | None = None


def _load_df() -> pd.DataFrame:
    global _df_cache
    if _df_cache is None:
        if not ENRICHED_PARQUET.exists():
            raise RuntimeError(
                f"Enriched-профили не собраны. Запустите "
                f"python scripts/build_company_profiles.py"
            )
        _df_cache = pd.read_parquet(ENRICHED_PARQUET)
    return _df_cache


def _row_to_dict(row: pd.Series) -> dict:
    """Преобразует строку в JSON-сериализуемый dict."""
    out = {}
    for k, v in row.items():
        # Сначала нормализуем numpy-типы.
        if hasattr(v, "tolist"):
            # ndarray → list
            v = v.tolist()
        if hasattr(v, "item") and not isinstance(v, (list, dict, str, bytes)):
            # numpy scalar → python scalar
            try:
                v = v.item()
            except Exception:
                pass
        # Проверяем NaN через pd.isna, но только для скаляров.
        if isinstance(v, (list, dict, bytes)):
            out[k] = v
        else:
            try:
                if pd.isna(v):
                    out[k] = None
                else:
                    out[k] = v
            except (TypeError, ValueError):
                # pd.isna падает на массивах/строках — если дошли сюда,
                # значит v уже нормализован выше и можно брать как есть.
                out[k] = v
    return out


@router.get("")
@router.get("/")
def list_companies(
    cl_type: Optional[str] = Query(None, description="CLIENT | PROSPECT | CLOSE_CLIENT"),
    size_band: Optional[str] = Query(None, description="micro | small | medium | large"),
    sector: Optional[str] = Query(None, description="Подстрока в секторе"),
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0),
):
    """Список компаний с фильтрами. По умолчанию — крупные и средние."""
    df = _load_df().copy()

    # По умолчанию показываем только средние и крупные (релевантно для кейса).
    if size_band:
        df = df[df["size_band"] == size_band]
    else:
        df = df[df["size_band"].isin(["medium", "large"])]

    if cl_type:
        df = df[df["CL_TYPE"] == cl_type]
    if sector:
        df = df[df["sector"].fillna("").str.contains(sector, case=False, na=False)]

    total = len(df)
    df = df.iloc[offset : offset + limit]

    return {
        "total": int(total),
        "limit": limit,
        "offset": offset,
        "items": [
            {
                "synthetic_u": r["SYNTHETIC_U"],
                "cl_type": r.get("CL_TYPE"),
                "sector": r.get("sector"),
                "size_band": r.get("size_band"),
                "okved_name": r.get("MAINOKVED_NAME"),
                "region": r.get("REGION"),
                "city": r.get("CITY"),
                "revenue": float(r["REVENUE_COMPANY"]) if pd.notna(r.get("REVENUE_COMPANY")) else None,
                "alpha_products_count": int(r.get("alpha_products_count", 0) or 0),
            }
            for _, r in df.iterrows()
        ],
    }


@router.get("/{synthetic_u}")
def get_company(synthetic_u: str):
    """Детальный enriched-профиль одной компании."""
    df = _load_df()
    matches = df[df["SYNTHETIC_U"] == synthetic_u]
    if matches.empty:
        raise HTTPException(404, f"Компания {synthetic_u} не найдена")
    row = matches.iloc[0]
    return _row_to_dict(row)

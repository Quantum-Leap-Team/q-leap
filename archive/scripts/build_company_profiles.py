"""
Построение enriched-профиля компании из 3 источников:

  df_Uid_data_hack.csv         — справочник юрлиц (24 колонки)
  df_Fid_Uid_link_hack.csv     — связи физлицо → юрлицо (с городом/регионом физлица)
  df_Uid_payment_hack.csv      — платежи между юрлицами (плательщик → получатель)

На выходе:
  data/enriched/company_profiles.parquet   — основная таблица профилей (1 строка = SYNTHETIC_U)
  data/enriched/company_profiles.json      — то же, в JSON (для тестов/просмотра)
  archive/data/payment_stats.parquet      — агрегаты платежей по каждой компании
  data/enriched/_meta.json                 — метаданные сборки

Enriched-профиль содержит:
  - Все исходные поля из df_Uid_data_hack.csv
  - Категоризация отрасли (sector) на основе MAINOKVED_CODE
  - Категоризация размера компании (size_band) на основе REVENUE_COMPANY и числа сотрудников
  - Флаги продуктов Альфа-Банка, склеенные в список (alpha_products)
  - Количество связанных физлиц и их города/регионы
  - Агрегаты платежей: входящие/исходящие объём, число транзакций, топ-контрагенты
  - Деривированные рисковые метрики (NEGATIVEMARK, FTS_FLAG, FACTORING)

Запуск:
  python archive/scripts/build_company_profiles.py
"""

from __future__ import annotations

import json
import sys
import time
from collections import Counter
from pathlib import Path

import pandas as pd

# --------------------------------------------------------------------------- #
# Конфигурация
# --------------------------------------------------------------------------- #

PROJECT_ROOT = Path(__file__).resolve().parents[2]
UPLOAD_DIR = PROJECT_ROOT / "upload"
OUT_DIR = PROJECT_ROOT / "data" / "enriched"
DB_PATH = PROJECT_ROOT / "data" / "alpha_hack.db"

USERS_CSV = UPLOAD_DIR / "df_Uid_data_hack.csv"
LINKS_CSV = UPLOAD_DIR / "df_Fid_Uid_link_hack.csv"
PAYMENTS_CSV = UPLOAD_DIR / "df_Uid_payment_hack.csv"


# --------------------------------------------------------------------------- #
# Справочники для категоризации
# --------------------------------------------------------------------------- #

# Классификация ОКВЭД по секторам на основе числового кода раздела.
# Основано на ОК 029-2014 (КДЕС Ред. 2). В данных MAINOKVED_CODE — дробное
# число (например 46.51 = оптовая торговля компьютерами). Целая часть —
# это 2-значный код раздела (от 01 до 99), который мы маппим на букву-раздел.
# Источник: ОКВЭД2, разделы A–U.
OKVED_RANGE_TO_SECTOR = [
    (1, 3,    "A. Сельское, лесное хозяйство, рыболовство"),
    (5, 9,    "B. Добыча полезных ископаемых"),
    (10, 33,  "C. Обрабатывающие производства"),
    (35, 35,  "D. Электроэнергика"),
    (36, 39,  "E. Водоснабжение, водоотведение"),
    (41, 43,  "F. Строительство"),
    (45, 47,  "G. Торговля оптовая и розничная"),
    (49, 53,  "H. Транспортировка и хранение"),
    (55, 56,  "I. Гостиницы и общепит"),
    (58, 63,  "J. Информация и связь"),
    (64, 66,  "K. Финансовая и страховая"),
    (68, 68,  "L. Операции с недвижимостью"),
    (69, 75,  "M. Профессиональная, научная и техническая"),
    (77, 82,  "N. Административная деятельность"),
    (84, 84,  "O. Государственное управление"),
    (85, 85,  "P. Образование"),
    (86, 88,  "Q. Здравоохранение"),
    (90, 93,  "R. Культура, спорт, досуг"),
    (94, 96,  "S. Прочие услуги"),
    (97, 98,  "T. Деятельность домашних хозяйств"),
    (99, 99,  "U. Экстерриториальные организации"),
]

# Зонтики Альфа-Банка для крупного бизнеса — публичный сайт alfabank.ru.
# Это не каталог продуктов, а категории, под которые можно рекомендовать продукт.
ALFA_PRODUCT_CATALOG = {
    "CL_PRODUCT_RKO_MARK": "РКО (расчётно-кассовое обслуживание)",
    "CL_PRODUCT_GAR_MARK": "Банковские гарантии",
    "CL_PRODUCT_LOA_MARK": "Кредитование",
    "CL_PRODUCT_LEA_MARK": "Лизинг",
    "CL_PRODUCT_DEP_MARK": "Депозиты",
    "CL_PRODUCT_ZPP_MARK": "Зарплатный проект",
    "FACTORING_MARK":     "Факторинг",
    # FTS_FLAG — признак наличия компании в базе ФТС (ВЭД), а не продукт банка;
    # учитывается как экспозиция в backend/src/core/context.py.
}


def okved_to_sector(code) -> str | None:
    """Возвращает сектор по числовому ОКВЭД-коду (например 46.51 → G. Торговля)."""
    if pd.isna(code):
        return None
    try:
        v = float(code)
    except (TypeError, ValueError):
        return None
    int_code = int(v)  # целая часть = 2-значный код раздела (1..99)
    for lo, hi, label in OKVED_RANGE_TO_SECTOR:
        if lo <= int_code <= hi:
            return label
    return None


def revenue_to_size_band(rev) -> str:
    """Категория размера компании по выручке (млн руб.)."""
    if pd.isna(rev):
        return "unknown"
    try:
        v = float(rev)
    except (TypeError, ValueError):
        return "unknown"
    # В данных REVENUE_COMPANY — выручка в рублях (судя по значениям 100k–100M).
    # Пороги в млн руб.:
    if v < 50_000_000:        # < 50 млн
        return "micro"
    if v < 800_000_000:       # 50–800 млн
        return "small"
    if v < 2_000_000_000:     # 800 млн – 2 млрд
        return "medium"
    return "large"            # > 2 млрд


# --------------------------------------------------------------------------- #
# Основные функции
# --------------------------------------------------------------------------- #

def load_users() -> pd.DataFrame:
    print(f"[1/4] Загрузка пользователей из {USERS_CSV.name}...")
    df = pd.read_csv(USERS_CSV, sep=";", low_memory=False)
    print(f"      → {len(df):,} строк, {df.shape[1]} колонок")
    return df


def load_links() -> pd.DataFrame:
    print(f"[2/4] Загрузка связей физлицо-юрлицо из {LINKS_CSV.name}...")
    df = pd.read_csv(LINKS_CSV, sep=";", low_memory=False)
    print(f"      → {len(df):,} связей")
    return df


def load_payments() -> pd.DataFrame:
    print(f"[3/4] Загрузка платежей из {PAYMENTS_CSV.name}...")
    # Платежей 1.4M — загружаем с типизацией, чтобы было быстрее.
    df = pd.read_csv(
        PAYMENTS_CSV,
        sep=";",
        low_memory=False,
        dtype={"BENEFICIARY": "string", "PAYER": "string"},
    )
    # PAY_AMT и PAY_CNT могут прийти как строки с запятой — нормализуем.
    for col in ("PAY_AMT", "PAY_CNT"):
        if col in df.columns and df[col].dtype == object:
            df[col] = (
                df[col].astype(str)
                .str.replace(",", ".", regex=False)
                .str.replace(r"[^\d.\-]", "", regex=True)
                .pipe(pd.to_numeric, errors="coerce")
            )
    print(f"      → {len(df):,} транзакций")
    return df


def enrich_alpha_products(users: pd.DataFrame) -> pd.DataFrame:
    """Собирает список продуктов Альфа-Банка, уже подключённых у компании."""
    print("[4/4] Категоризация продуктов и размеров...")

    def _row_products(row) -> list[str]:
        out = []
        for col, label in ALFA_PRODUCT_CATALOG.items():
            if col in row.index:
                v = row[col]
                if pd.notna(v) and (v == 1 or v == 1.0 or str(v).strip() in ("1", "1.0", "True", "true")):
                    out.append(label)
        return out

    users = users.copy()
    users["alpha_products"] = users.apply(_row_products, axis=1)
    users["alpha_products_count"] = users["alpha_products"].apply(len)
    return users


def build_links_agg(links: pd.DataFrame) -> pd.DataFrame:
    """Агрегирует связи физлиц по каждой компании (SYNTHETIC_U).

    Возвращает датафрейм с колонками:
      SYNTHETIC_U, persons_count, person_cities_top, person_regions_top
    """
    if links.empty:
        return pd.DataFrame(columns=["SYNTHETIC_U", "persons_count",
                                     "person_cities_top", "person_regions_top"])

    agg = (
        links.groupby("SYNTHETIC_U")
        .agg(
            persons_count=("SYNTHETIC_F", "nunique"),
            person_cities_top=("CITY_NAME", lambda s: _topn(s.dropna().tolist(), 3)),
            person_regions_top=("RC_NAME", lambda s: _topn(s.dropna().tolist(), 3)),
        )
        .reset_index()
    )
    return agg


def _topn(items: list, n: int = 3) -> list[str]:
    """Возвращает топ-N наиболее частых значений в формате ['значение (count)', ...]."""
    if not items:
        return []
    cnt = Counter(items)
    return [f"{v} ({c})" for v, c in cnt.most_common(n)]


def build_payments_agg(payments: pd.DataFrame) -> pd.DataFrame:
    """Агрегирует платежи по каждой компании.

    Компания выступает и как плательщик (PAYER), и как получатель (BENEFICIARY).
    Считаем входящие/исходящие потоки, уникальных контрагентов и топ-3 контрагента
    с каждой стороны.
    """
    if payments.empty:
        return pd.DataFrame()

    # Исходящие: компания — плательщик.
    out_df = (
        payments.dropna(subset=["PAYER"])
        .groupby("PAYER")
        .agg(
            outgoing_total_amt=("PAY_AMT", "sum"),
            outgoing_txn_count=("PAY_CNT", "sum"),
            outgoing_unique_beneficiaries=("BENEFICIARY", "nunique"),
        )
        .reset_index()
        .rename(columns={"PAYER": "SYNTHETIC_U"})
    )

    # Входящие: компания — получатель.
    in_df = (
        payments.dropna(subset=["BENEFICIARY"])
        .groupby("BENEFICIARY")
        .agg(
            incoming_total_amt=("PAY_AMT", "sum"),
            incoming_txn_count=("PAY_CNT", "sum"),
            incoming_unique_payers=("PAYER", "nunique"),
        )
        .reset_index()
        .rename(columns={"BENEFICIARY": "SYNTHETIC_U"})
    )

    merged = pd.merge(out_df, in_df, on="SYNTHETIC_U", how="outer")

    # Топ-3 контрагента по исходящим и входящим потокам.
    top_out = (
        payments.dropna(subset=["PAYER", "BENEFICIARY"])
        .groupby(["PAYER", "BENEFICIARY"])["PAY_AMT"].sum()
        .reset_index()
        .sort_values("PAY_AMT", ascending=False)
        .groupby("PAYER").head(3)
        .groupby("PAYER")["BENEFICIARY"]
        .apply(list)
        .reset_index()
        .rename(columns={"PAYER": "SYNTHETIC_U",
                          "BENEFICIARY": "top_outgoing_counterparties"})
    )

    top_in = (
        payments.dropna(subset=["PAYER", "BENEFICIARY"])
        .groupby(["BENEFICIARY", "PAYER"])["PAY_AMT"].sum()
        .reset_index()
        .sort_values("PAY_AMT", ascending=False)
        .groupby("BENEFICIARY").head(3)
        .groupby("BENEFICIARY")["PAYER"]
        .apply(list)
        .reset_index()
        .rename(columns={"BENEFICIARY": "SYNTHETIC_U",
                          "PAYER": "top_incoming_counterparties"})
    )

    merged = pd.merge(merged, top_out, on="SYNTHETIC_U", how="left")
    merged = pd.merge(merged, top_in, on="SYNTHETIC_U", how="left")

    # Чистая денежная позиция.
    merged["net_cash_flow"] = (
        merged["incoming_total_amt"].fillna(0)
        - merged["outgoing_total_amt"].fillna(0)
    )

    return merged


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    t0 = time.time()

    users = load_users()
    links = load_links()
    payments = load_payments()

    # 1. Категоризация продуктов и размеров.
    users = enrich_alpha_products(users)
    users["sector"] = users["MAINOKVED_CODE"].apply(okved_to_sector)
    users["size_band"] = users["REVENUE_COMPANY"].apply(revenue_to_size_band)

    # 2. Агрегаты связей физлиц.
    links_agg = build_links_agg(links)
    print(f"      → связей физлиц: {len(links_agg):,} уникальных юрлиц")

    # 3. Агрегаты платежей.
    payments_agg = build_payments_agg(payments)
    print(f"      → агрегаты платежей: {len(payments_agg):,} уникальных юрлиц")

    # 4. Сливаем всё в единый enriched-профиль.
    print("[merge] Объединение источников в единый профиль...")
    profile = pd.merge(users, links_agg, on="SYNTHETIC_U", how="left")
    profile = pd.merge(profile, payments_agg, on="SYNTHETIC_U", how="left")

    # Заполняем нули для тех, у кого нет связей/платежей.
    for col in ["persons_count", "outgoing_total_amt", "outgoing_txn_count",
                "incoming_total_amt", "incoming_txn_count",
                "alpha_products_count"]:
        if col in profile.columns:
            profile[col] = profile[col].fillna(0)

    # Сохраняем.
    parquet_path = OUT_DIR / "company_profiles.parquet"
    payments_parquet_path = PROJECT_ROOT / "archive" / "data" / "payment_stats.parquet"  # продукт его не читает
    json_path = OUT_DIR / "company_profiles.json"
    meta_path = OUT_DIR / "_meta.json"

    print(f"[save] {parquet_path.name}  ({len(profile):,} строк)")
    profile.to_parquet(parquet_path, index=False)

    print(f"[save] {payments_parquet_path.name}")
    payments_agg.to_parquet(payments_parquet_path, index=False)

    # JSON сохраняем только первые 1000 строк для ручного просмотра — файл
    # получается большой, для RAG-поиска всё равно используется parquet.
    sample = profile.head(1000)
    sample.to_json(json_path, orient="records", force_ascii=False, indent=2)
    print(f"[save] {json_path.name}  (первые 1000 строк для ручного просмотра)")

    meta = {
        "build_time_sec": round(time.time() - t0, 1),
        "total_companies": int(len(profile)),
        "by_cl_type": profile["CL_TYPE"].value_counts().to_dict(),
        "by_size_band": profile["size_band"].value_counts().to_dict(),
        "by_sector_top10": profile["sector"].value_counts().head(10).to_dict(),
        "with_links_count": int((profile["persons_count"] > 0).sum()),
        "with_payments_count": int((profile["outgoing_total_amt"] > 0).sum()
                                    | (profile["incoming_total_amt"] > 0).sum()),
        "alpha_products_distribution": {
            col: int((profile[col] == 1).sum())
            for col in ALFA_PRODUCT_CATALOG.keys()
            if col in profile.columns
        },
        "outputs": {
            "profiles_parquet": str(parquet_path),
            "profiles_json_sample": str(json_path),
            "payments_parquet": str(payments_parquet_path),
        },
    }
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2,
                                     default=str), encoding="utf-8")
    print(f"[save] {meta_path.name}")
    print(f"\n[OK] Готово за {meta['build_time_sec']} сек.")
    print(f"     Компаний: {meta['total_companies']:,}")
    print(f"     С связями физлиц: {meta['with_links_count']:,}")
    print(f"     С платежами: {meta['with_payments_count']:,}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

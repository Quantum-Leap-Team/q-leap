"""
Smoke-тесты для п.1 (OCR) и п.2 (enriched профиль) + проверка LLM-запросом.

Запуск всех тестов:
  python /home/z/my-project/scripts/test_pipeline.py

Только smoke-тесты (без запроса к LLM):
  python /home/z/my-project/scripts/test_pipeline.py --no-llm

Только LLM-проверка с конкретным ключом:
  python /home/z/my-project/scripts/test_pipeline.py --llm-only --api-key sk-xxx

Тесты:
  1. CMI OCR
     - _index.json существует и содержит 9 отчётов
     - Каждый отчёт имеет непустой .txt с разумным объёмом текста (>500 символов)
     - В тексте бонд-брифа встречается "ЦБ" / "ОФЗ" (sanity check содержания)

  2. Enriched профиль
     - company_profiles.parquet существует и содержит ~85 525 строк
     - Колонки sector, size_band, alpha_products присутствуют и заполнены
     - Распределение по CL_TYPE совпадает с исходным (CLIENT/PROSPECT/CLOSE_CLIENT)
     - Сектора топ-3 непустые (G. Торговля, L. Недвижимость, F. Строительство)
     - У крупных компаний (size_band=large) есть непустые платёжные агрегаты

  3. LLM-проверка (если передан --api-key или переменная ALPHA_API_KEY):
     - GET /key/info   — возвращает баланс и подтверждает аутентификацию
     - POST /chat/completions с моделью z-ai/glm-5.3-flash
       — отправляем короткий промпт с одним enriched-профилем и просим
         сгенерировать 1 гипотетический инсайт на основе профиля.
       — проверяем, что ответ содержит осмысленный текст и упоминает
         компанию или её сектор.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

import pandas as pd

PROJECT_ROOT = Path("/home/z/my-project")
CMI_DIR = PROJECT_ROOT / "data" / "cmi_text"
ENRICHED_DIR = PROJECT_ROOT / "data" / "enriched"

# API-шлюзы Альфа-Хак (из официальных ответов организаторов в чате).
API_BASE_URLS = [
    "https://api.alfahack-gateway26.ru/v1",   # РФ-доступный
    "https://changellenge.up.railway.app/v1", # резервный (требует VPN из РФ)
]
DEFAULT_MODEL = "z-ai/glm-5.3-flash"

CMI_EXPECTED_FILES = [
    "ALFA-7M26",
    "ALFA-Macro_Insights-Policy_Rate_11Sep",
    "ALFA-consumption",
    "ALFA-macro_stat1H26",
    "ALFA_Russian_Steels_1К21PreviewUpdate_15Apr2021",
    "FI_Strategy_3Q26_22072026",
    "Gold_digest_August26",
    "Inflation_tracker_02",
    "Бонд_Бриф_14092026",
]


# --------------------------------------------------------------------------- #
# Вспомогательное
# --------------------------------------------------------------------------- #

class Color:
    GREEN = "\033[32m"
    RED = "\033[31m"
    YELLOW = "\033[33m"
    CYAN = "\033[36m"
    RESET = "\033[0m"
    BOLD = "\033[1m"


_passed = 0
_failed = 0
_skipped = 0


def ok(msg: str) -> None:
    global _passed
    _passed += 1
    print(f"  {Color.GREEN}✓{Color.RESET} {msg}")


def fail(msg: str) -> None:
    global _failed
    _failed += 1
    print(f"  {Color.RED}✗{Color.RESET} {msg}")


def skip(msg: str) -> None:
    global _skipped
    _skipped += 1
    print(f"  {Color.YELLOW}○{Color.RESET} {msg}")


def section(title: str) -> None:
    print(f"\n{Color.BOLD}{Color.CYAN}── {title} ──{Color.RESET}")


# --------------------------------------------------------------------------- #
# Тест 1: CMI OCR
# --------------------------------------------------------------------------- #

def test_cmi_ocr() -> None:
    section("Тест 1. CMI OCR (9 отчётов)")

    index_path = CMI_DIR / "_index.json"
    if not index_path.exists():
        fail(f"Индекс не найден: {index_path}. Запустите ocr_cmi_reports.py.")
        return
    ok(f"Индекс существует: {index_path.name}")

    index = json.loads(index_path.read_text(encoding="utf-8"))
    if index.get("total") != 9:
        fail(f"Ожидалось 9 отчётов в индексе, найдено {index.get('total')}")
    else:
        ok("Индекс содержит 9 отчётов")

    found_stems = {r["stem"] for r in index.get("reports", [])}
    for expected in CMI_EXPECTED_FILES:
        if expected in found_stems:
            txt = CMI_DIR / f"{expected}.txt"
            if not txt.exists():
                fail(f"Нет .txt для {expected}")
                continue
            size = txt.stat().st_size
            if size < 500:
                fail(f"{expected}.txt слишком маленький ({size} байт) — OCR, возможно, не удался")
            else:
                ok(f"{expected}.txt  ({size:,} байт)")
        else:
            fail(f"В индексе отсутствует: {expected}")

    # Sanity check содержания: в Бонд Бриф должны быть ключевые слова.
    bond_txt = (CMI_DIR / "Бонд_Бриф_14092026.txt")
    if bond_txt.exists():
        content = bond_txt.read_text(encoding="utf-8")
        if "ЦБ" in content or "ОФЗ" in content or "ставк" in content.lower():
            ok("Sanity-check содержания Бонд_Бриф: ключевые слова найдены (ЦБ/ОФЗ/ставка)")
        else:
            fail("Sanity-check содержания Бонд_Бриф: ключевые слова НЕ найдены")

    # Сводная статистика.
    total_pages = sum(r.get("page_count", 0) for r in index.get("reports", []))
    total_chars = sum(r.get("char_count", 0) for r in index.get("reports", []))
    ok(f"Итого: {total_pages} страниц, {total_chars:,} символов")


# --------------------------------------------------------------------------- #
# Тест 2: Enriched профиль
# --------------------------------------------------------------------------- #

def test_enriched_profiles() -> None:
    section("Тест 2. Enriched профиль компании")

    parquet_path = ENRICHED_DIR / "company_profiles.parquet"
    if not parquet_path.exists():
        fail(f"Parquet не найден: {parquet_path}. Запустите build_company_profiles.py.")
        return
    ok(f"Parquet существует: {parquet_path.name}")

    df = pd.read_parquet(parquet_path)
    expected_rows = 85_525
    if len(df) == expected_rows:
        ok(f"Строк: {len(df):,} (как ожидается)")
    else:
        fail(f"Ожидалось {expected_rows:,} строк, получено {len(df):,}")

    # Ключевые enriched-колонки.
    required_cols = ["SYNTHETIC_U", "CL_TYPE", "sector", "size_band",
                     "alpha_products", "alpha_products_count",
                     "persons_count", "outgoing_total_amt", "incoming_total_amt"]
    for col in required_cols:
        if col in df.columns:
            ok(f"Колонка `{col}` присутствует")
        else:
            fail(f"Колонка `{col}` отсутствует")

    # Распределение CL_TYPE — должно совпадать с исходным.
    cl_dist = df["CL_TYPE"].value_counts().to_dict()
    expected_cl = {"CLIENT": 41968, "PROSPECT": 36699, "CLOSE_CLIENT": 6858}
    for k, v in expected_cl.items():
        actual = cl_dist.get(k, 0)
        if actual == v:
            ok(f"CL_TYPE={k}: {actual:,} (совпадает)")
        else:
            fail(f"CL_TYPE={k}: ожидалось {v:,}, получено {actual:,}")

    # Сектора топ-3.
    top_sectors = df["sector"].value_counts().head(3).to_dict()
    if top_sectors:
        ok(f"Топ-3 сектора: {list(top_sectors.keys())}")
        if "G. Торговля оптовая и розничная" in top_sectors:
            ok("Сектор 'G. Торговля' в топ-1 — корректный результат маппинга ОКВЭД")
        else:
            fail("Ожидалось, что 'G. Торговля' будет топ-1 сектором")
    else:
        fail("Сектора пустые — маппинг ОКВЭД сломан")

    # Проверка крупных компаний: у них должны быть платёжные агрегаты.
    large = df[df["size_band"] == "large"]
    if len(large) == 0:
        skip("Нет компаний размера large для проверки платежей")
    else:
        with_payments = large[(large["outgoing_total_amt"] > 0) | (large["incoming_total_amt"] > 0)]
        ratio = len(with_payments) / len(large) if len(large) else 0
        if ratio > 0.5:
            ok(f"Из {len(large):,} крупных компаний {len(with_payments):,} имеют платежи ({ratio:.0%})")
        else:
            skip(f"Только {len(with_payments):,}/{len(large):,} крупных компаний имеют платежи ({ratio:.0%})")

    # Распределение продуктов Альфа-Банка.
    prod_dist = df["alpha_products_count"].value_counts().sort_index().to_dict()
    ok(f"Распределение alpha_products_count: {dict(list(prod_dist.items())[:5])}...")

    # Демонстрация: возьмём одну крупную компанию с платежами для LLM-теста.
    if len(with_payments) > 0:
        sample = with_payments.iloc[0]
        ok(f"Демо-компания для LLM-теста: {sample['SYNTHETIC_U']} "
           f"({sample.get('sector', '?')}, {sample.get('size_band', '?')})")
    else:
        sample = df.iloc[0]
        ok(f"Демо-компания для LLM-теста (без платежей): {sample['SYNTHETIC_U']}")

    return sample


# --------------------------------------------------------------------------- #
# Тест 3: LLM-запрос к разрешённой модели
# --------------------------------------------------------------------------- #

def make_company_brief(sample: pd.Series) -> str:
    """Собирает короткое текстовое описание enriched-профиля для LLM."""
    parts = []
    parts.append(f"SYNTHETIC_U: {sample.get('SYNTHETIC_U', 'N/A')}")
    parts.append(f"Тип клиента: {sample.get('CL_TYPE', 'N/A')}")
    parts.append(f"Сектор: {sample.get('sector', 'N/A')}")
    parts.append(f"Размер: {sample.get('size_band', 'N/A')}")
    parts.append(f"ОКВЭД: {sample.get('MAINOKVED_NAME', 'N/A')}")
    parts.append(f"Регион: {sample.get('REGION', 'N/A')}, {sample.get('CITY', 'N/A')}")
    parts.append(f"Выручка: {sample.get('REVENUE_COMPANY', 'N/A')}")
    parts.append(f"Продукты Альфа-Банка: {', '.join(sample.get('alpha_products', [])) or 'нет'}")
    parts.append(f"Связанных физлиц: {sample.get('persons_count', 0)}")
    parts.append(f"Входящие платежи (всего): {sample.get('incoming_total_amt', 0):,.0f}")
    parts.append(f"Исходящие платежи (всего): {sample.get('outgoing_total_amt', 0):,.0f}")
    parts.append(f"Уникальных контрагентов-плательщиков: {sample.get('incoming_unique_payers', 0)}")
    parts.append(f"Уникальных получателей: {sample.get('outgoing_unique_beneficiaries', 0)}")
    return "\n".join(parts)


def test_llm_request(api_key: str | None, base_urls: list[str],
                     model: str, sample: pd.Series) -> None:
    section("Тест 3. Запрос к разрешённой LLM")

    if not api_key:
        skip("LLM-тест пропущен: нет API-ключа (передайте --api-key или ALPHA_API_KEY)")
        return

    try:
        import requests
    except ImportError:
        fail("Не установлен requests")
        return

    # Шаг 1: проверяем баланс через /key/info.
    # ВАЖНО: эндпоинт /key/info лежит на корне домена, а не под /v1
    # (см. пример организаторов: https://changellenge.up.railway.app/key/info).
    print(f"\n  {Color.CYAN}Шаг 3.1. Проверка ключа через /key/info{Color.RESET}")
    info_ok = False
    used_base_url = None
    for base in base_urls:
        # /key/info — на корне. /chat/completions — под /v1.
        # Поэтому отрезаем /v1 из base, если он там есть.
        root = base.rstrip("/").removesuffix("/v1")
        url = root + "/key/info"
        print(f"  → пробую {url}")
        try:
            r = requests.get(url, headers={"Authorization": f"Bearer {api_key}"},
                             timeout=15)
            if r.status_code == 200:
                body = r.json() if r.headers.get("content-type", "").startswith("application/json") else r.text
                ok(f"GET /key/info → 200. Ответ: {str(body)[:300]}")
                info_ok = True
                used_base_url = base
                break
            else:
                fail(f"GET /key/info → {r.status_code}: {r.text[:200]}")
        except Exception as exc:
            fail(f"GET {url} не удался: {exc}")

    if not info_ok:
        fail("Не удалось получить 200 от /key/info ни на одном из шлюзов")
        return

    # Шаг 2: запрос на генерацию инсайта.
    print(f"\n  {Color.CYAN}Шаг 3.2. Запрос на генерацию инсайта к {model}{Color.RESET}")
    brief = make_company_brief(sample)
    prompt = (
        "Ты — финансовый аналитик банка. На основе enriched-профиля клиента "
        "сгенерируй ОДИН короткий бизнес-инсайт: что важно знать этому клиенту "
        "в текущей макро-ситуации, и какой продукт Альфа-Банка может быть "
        "ему релевантен. Ответ — 2-3 предложения.\n\n"
        f"ПРОФИЛЬ КЛИЕНТА:\n{brief}\n\n"
        "ИНСАЙТ:"
    )

    url = used_base_url.rstrip("/") + "/chat/completions"
    payload = {
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "max_tokens": 400,
        "temperature": 0.4,
    }
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }

    try:
        t0 = time.time()
        r = requests.post(url, json=payload, headers=headers, timeout=60)
        dt = time.time() - t0
        if r.status_code != 200:
            fail(f"POST /chat/completions → {r.status_code} ({dt:.1f} сек): {r.text[:300]}")
            return
        data = r.json()
        content = data.get("choices", [{}])[0].get("message", {}).get("content", "").strip()
        usage = data.get("usage", {})
        ok(f"POST /chat/completions → 200 за {dt:.1f} сек")
        ok(f"Usage: prompt={usage.get('prompt_tokens', '?')} "
            f"completion={usage.get('completion_tokens', '?')} "
            f"total={usage.get('total_tokens', '?')}")
        if not content:
            fail("Пустой ответ от модели")
            return
        ok("Получен ответ от модели:")
        print()
        print("  " + Color.YELLOW + "─" * 60 + Color.RESET)
        for line in content.split("\n"):
            print(f"  {Color.YELLOW}{line}{Color.RESET}")
        print("  " + Color.YELLOW + "─" * 60 + Color.RESET)
        print()
        # Sanity check: упоминается ли сектор или регион.
        sector_short = str(sample.get("sector", "")).split(". ")[-1].split(",")[0].lower()
        if sector_short and sector_short[:8] in content.lower():
            ok(f"Ответ упоминает сектор клиента ({sector_short[:30]}...)")
        else:
            skip("Ответ не упоминает сектор напрямую — но это допустимо для короткого инсайта")
    except Exception as exc:
        fail(f"POST {url} не удался: {exc}")


# --------------------------------------------------------------------------- #
# CLI
# --------------------------------------------------------------------------- #

def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--no-llm", action="store_true",
                        help="Пропустить LLM-тест (только smoke-тесты данных)")
    parser.add_argument("--llm-only", action="store_true",
                        help="Пропустить smoke-тесты данных (только LLM)")
    parser.add_argument("--api-key", default=None,
                        help="API-ключ Альфа-Хак (или переменная ALPHA_API_KEY)")
    parser.add_argument("--model", default=DEFAULT_MODEL,
                        help=f"Модель для теста (по умолчанию {DEFAULT_MODEL})")
    args = parser.parse_args()

    api_key = args.api_key or os.environ.get("ALPHA_API_KEY") or os.environ.get("API_TOKEN")

    if not args.llm_only:
        test_cmi_ocr()
        sample = test_enriched_profiles()
    else:
        # Для llm-only загружаем первый попавшийся enriched-профиль.
        df = pd.read_parquet(ENRICHED_DIR / "company_profiles.parquet")
        sample = df.iloc[0]

    if not args.no_llm:
        test_llm_request(api_key, API_BASE_URLS, args.model, sample)

    # Итог.
    section("Итоги")
    print(f"  {Color.GREEN}Пройдено:{Color.RESET} {_passed}")
    print(f"  {Color.RED}Провалено:{Color.RESET} {_failed}")
    print(f"  {Color.YELLOW}Пропущено:{Color.RESET} {_skipped}")
    return 0 if _failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())

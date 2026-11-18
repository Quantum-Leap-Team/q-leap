"""
OCR 9 PDF-отчётов ЦМИ (Приложение 2 кейса Альфа-Хак).

Все 9 файлов — сканы без текстового слоя (производитель macOS Quartz PDFContext).
Скрипт:
  1. Рендерит каждую страницу в PNG через PyMuPDF (200 DPI)
  2. Прогоняет Tesseract (rus+eng) через pytesseract
  3. Сохраняет:
     - data/cmi_text/<stem>.txt        — чистый текст
     - archive/data/cmi_ocr/<stem>.json — метаданные + текст по страницам (служебное)
     - data/cmi_text/_index.json      — сводный индекс всех отчётов

Запуск:
  python archive/scripts/ocr_cmi_reports.py
  python archive/scripts/ocr_cmi_reports.py --dpi 300 --only Бонд_Бриф
"""

from __future__ import annotations

import argparse
import io
import json
import re
import sys
import time
from pathlib import Path

import fitz  # PyMuPDF
import pytesseract
from PIL import Image

# --------------------------------------------------------------------------- #
# Конфигурация
# --------------------------------------------------------------------------- #

PROJECT_ROOT = Path(__file__).resolve().parents[2]
UPLOAD_DIR = PROJECT_ROOT / "upload"
OUTPUT_DIR = PROJECT_ROOT / "data" / "cmi_text"
OCR_META_DIR = PROJECT_ROOT / "archive" / "data" / "cmi_ocr"  # служебные данные OCR по каждому отчёту
TESSDATA_DIR = PROJECT_ROOT / "tessdata"

# 9 аналитических PDF ЦМИ (Приложение 2).
# Корпусный кейс-документ "Альфа Хак_Новостная аналитика.pdf" сюда НЕ входит —
# у него есть текстовый слой, он обрабатывается отдельно.
CMI_PDFS = [
    "ALFA-7M26.pdf",
    "ALFA-Macro_Insights-Policy_Rate_11Sep.pdf",
    "ALFA-consumption.pdf",
    "ALFA-macro_stat1H26.pdf",
    "ALFA_Russian_Steels_1К21PreviewUpdate_15Apr2021.pdf",
    "FI_Strategy_3Q26_22072026.pdf",
    "Gold_digest_August26.pdf",
    "Inflation_tracker_02.pdf",
    "Бонд_Бриф_14092026.pdf",
]

# Тематические теги для последующего RAG-поиска по отчётам.
# Присваиваются вручную на основе названия файла — потом уточняются.
TOPIC_TAGS = {
    "ALFA-7M26.pdf": ["macro", "stats", "7M2026"],
    "ALFA-Macro_Insights-Policy_Rate_11Sep.pdf": ["macro", "policy_rate", "key_rate"],
    "ALFA-consumption.pdf": ["macro", "consumption", "retail"],
    "ALFA-macro_stat1H26.pdf": ["macro", "stats", "1H2026"],
    "ALFA_Russian_Steels_1К21PreviewUpdate_15Apr2021.pdf": ["sector", "metals", "steels"],
    "FI_Strategy_3Q26_22072026.pdf": ["strategy", "rates", "bonds", "fx"],
    "Gold_digest_August26.pdf": ["commodities", "gold"],
    "Inflation_tracker_02.pdf": ["macro", "inflation", "cpi"],
    "Бонд_Бриф_14092026.pdf": ["bonds", "fixed_income"],
}

OCR_LANG = "rus+eng"


# --------------------------------------------------------------------------- #
# Утилиты
# --------------------------------------------------------------------------- #

def clean_ocr_text(raw: str) -> str:
    """Базовая чистка OCR-мусора: лишние пробелы, дефисы переноса, пустые строки."""
    if not raw:
        return ""
    # Склеиваем слова, перенесённые на новую строку через дефис.
    text = re.sub(r"-\n(\w)", r"\1", raw)
    # Убираем висячие пробелы в конце строк.
    text = re.sub(r"[ \t]+\n", "\n", text)
    # Схлопываем 3+ перевода строки в 2.
    text = re.sub(r"\n{3,}", "\n\n", text)
    # Удаляем непечатные символы кроме табуляции и перевода строки.
    text = re.sub(r"[^\S\t\n]", " ", text)
    text = re.sub(r" {2,}", " ", text)
    return text.strip()


def render_page_to_pixmap(page: fitz.Page, dpi: int) -> Image.Image:
    """Рендерит страницу PDF в PIL.Image через PyMuPDF."""
    pix = page.get_pixmap(dpi=dpi, alpha=False)
    return Image.open(io.BytesIO(pix.tobytes("png")))


def ocr_pdf(pdf_path: Path, dpi: int, lang: str) -> dict:
    """Полный OCR одного PDF-файла. Возвращает dict с метаданными и текстом по страницам."""
    doc = fitz.open(pdf_path)
    pages_text: list[dict] = []
    t0 = time.time()

    for page_num in range(doc.page_count):
        page = doc[page_num]
        # Сначала проверяем, нет ли уже текстового слоя — вдруг часть страниц
        # не отсканирована. Если есть, берём его (быстрее и точнее).
        existing_text = page.get_text().strip()
        if existing_text and len(existing_text) > 100:
            pages_text.append({
                "page": page_num + 1,
                "source": "text_layer",
                "text": clean_ocr_text(existing_text),
            })
            continue

        # Иначе рендерим и OCR-им.
        img = render_page_to_pixmap(page, dpi=dpi)
        raw = pytesseract.image_to_string(img, lang=lang)
        pages_text.append({
            "page": page_num + 1,
            "source": "ocr",
            "text": clean_ocr_text(raw),
        })

    full_text = "\n\n".join(p["text"] for p in pages_text if p["text"])

    result = {
        "file": pdf_path.name,
        "stem": pdf_path.stem,
        "path": str(pdf_path),
        "page_count": doc.page_count,
        "topic_tags": TOPIC_TAGS.get(pdf_path.name, []),
        "ocr_dpi": dpi,
        "ocr_lang": lang,
        "processing_time_sec": round(time.time() - t0, 1),
        "metadata": dict(doc.metadata) if doc.metadata else {},
        "pages": pages_text,
        "full_text": full_text,
        "char_count": len(full_text),
    }
    doc.close()
    return result


# --------------------------------------------------------------------------- #
# CLI
# --------------------------------------------------------------------------- #

def main() -> int:
    parser = argparse.ArgumentParser(description="OCR 9 PDF-отчётов ЦМИ.")
    parser.add_argument("--dpi", type=int, default=200,
                        help="DPI рендеринга (200 — быстро/качество, 300 — точнее).")
    parser.add_argument("--only", type=str, default=None,
                        help="Фильтр по подстроке в имени файла (для отладки).")
    parser.add_argument("--rewrite", action="store_true",
                        help="Перезаписать уже обработанные файлы.")
    args = parser.parse_args()

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    # Tesseract должен видеть русский языковой пакет.
    import os
    if TESSDATA_DIR.exists():
        os.environ["TESSDATA_PREFIX"] = str(TESSDATA_DIR)

    targets = [p for p in CMI_PDFS if (args.only is None or args.only in p)]
    if not targets:
        print(f"[ERROR] Ни один PDF не подходит под фильтр --only={args.only!r}")
        return 1

    index_entries = []
    for name in targets:
        pdf_path = UPLOAD_DIR / name
        if not pdf_path.exists():
            print(f"[WARN] Файл не найден, пропускаю: {pdf_path}")
            continue

        out_txt = OUTPUT_DIR / f"{pdf_path.stem}.txt"
        out_json = OCR_META_DIR / f"{pdf_path.stem}.json"
        if out_txt.exists() and out_json.exists() and not args.rewrite:
            print(f"[SKIP] {name} (уже обработан, используйте --rewrite для перезапуска)")
            # Перечитаем индексную запись из кеша.
            try:
                cached = json.loads(out_json.read_text(encoding="utf-8"))
                index_entries.append({
                    "file": cached["file"],
                    "stem": cached["stem"],
                    "page_count": cached["page_count"],
                    "char_count": cached["char_count"],
                    "topic_tags": cached["topic_tags"],
                    "txt_path": str(out_txt),
                    "json_path": str(out_json),
                })
            except Exception:
                pass
            continue

        print(f"[OCR] {name}  ({pdf_path.stat().st_size / 1e6:.1f} MB)...")
        try:
            result = ocr_pdf(pdf_path, dpi=args.dpi, lang=OCR_LANG)
        except Exception as exc:
            print(f"[ERROR] OCR не удался для {name}: {exc}")
            continue

        out_txt.write_text(result["full_text"], encoding="utf-8")
        out_json.write_text(
            json.dumps(result, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        print(f"   → {result['page_count']} стр., "
              f"{result['char_count']:,} симв., "
              f"{result['processing_time_sec']} сек.")

        index_entries.append({
            "file": result["file"],
            "stem": result["stem"],
            "page_count": result["page_count"],
            "char_count": result["char_count"],
            "topic_tags": result["topic_tags"],
            "txt_path": str(out_txt),
            "json_path": str(out_json),
        })

    index_path = OUTPUT_DIR / "_index.json"
    index_path.write_text(
        json.dumps(
            {"reports": index_entries, "total": len(index_entries)},
            ensure_ascii=False, indent=2,
        ),
        encoding="utf-8",
    )
    print(f"\n[OK] Готово. Индекс: {index_path}")
    print(f"     Всего отчётов: {len(index_entries)}")
    if index_entries:
        total_chars = sum(e["char_count"] for e in index_entries)
        total_pages = sum(e["page_count"] for e in index_entries)
        print(f"     Всего страниц: {total_pages}")
        print(f"     Всего символов: {total_chars:,}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

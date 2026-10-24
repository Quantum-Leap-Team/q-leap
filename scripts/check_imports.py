"""Проверка, что все импорты в коде покрываются requirements.txt.

Симулирует окружение Docker-образа: проверяет, что каждая библиотека,
которую импортирует наш код, есть в requirements.txt и устанавливается.
"""
from __future__ import annotations

import importlib
import re
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent

# Все модули, которые импортирует наш код.
EXPECTED_IMPORTS = {
    # backend/src/api
    "fastapi": "fastapi",
    "uvicorn": "uvicorn",
    "pydantic": "pydantic",
    # backend/src/rag
    "sentence_transformers": "sentence-transformers",
    "faiss": "faiss-cpu",
    "numpy": "numpy",
    "pandas": "pandas",
    "pyarrow": "pyarrow",
    # backend/src/agent
    "langgraph": "langgraph",
    "langchain_core": "langchain-core",
    # backend/src/news
    "feedparser": "feedparser",
    "bs4": "beautifulsoup4",
    "requests": "requests",
    # backend/src/api + dotenv
    "dotenv": "python-dotenv",
    # OCR (используется в scripts/)
    "fitz": "PyMuPDF",
    "pytesseract": "pytesseract",
    "PIL": "Pillow",
    # ML backend
    "transformers": "transformers",
    "torch": "torch",
}

# Стандартная библиотека — не нужна в requirements.
STDLIB = {"pathlib", "typing", "os", "sys", "json", "time", "re",
          "collections", "dataclasses", "functools", "argparse",
          "hashlib", "io", "copy", "datetime", "pathlib",
          "__future__", "importlib", "random", "abc", "enum",
          "contextlib", "warnings", "logging", "asyncio",
          "concurrent", "multiprocessing", "threading", "queue"}


def main() -> int:
    print("=== Проверка импортов ===\n")

    # 1. Проверяем что все библиотеки из EXPECTED_IMPORTS реально импортируются.
    failures = []
    for module_name, pip_name in sorted(EXPECTED_IMPORTS.items()):
        try:
            m = importlib.import_module(module_name)
            v = getattr(m, "__version__", "?")
            print(f"  ✓ {module_name:<25} ({pip_name:<25}) v{v}")
        except ImportError as e:
            print(f"  ✗ {module_name:<25} ({pip_name:<25}) — {e}")
            failures.append((module_name, pip_name))

    # 2. Проверяем что requirements.txt содержит все pip_name.
    print("\n=== Проверка requirements.txt ===\n")
    req_path = PROJECT_ROOT / "backend" / "requirements.txt"
    req_content = req_path.read_text()
    req_packages = set()
    for line in req_content.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        # Берём имя пакета до первого == или >=.
        m = re.match(r"^([a-zA-Z0-9_\-\.\+]+)", line)
        if m:
            req_packages.add(m.group(1).lower())

    missing_in_req = []
    for module_name, pip_name in EXPECTED_IMPORTS.items():
        if pip_name.lower() not in req_packages:
            print(f"  ✗ {pip_name:<25} ОТСУТСТВУЕТ в requirements.txt")
            missing_in_req.append(pip_name)
        else:
            print(f"  ✓ {pip_name:<25} есть в requirements.txt")

    # 3. Сканируем все .py файлы в backend/ и scripts/ на неизвестные импорты.
    print("\n=== Скан всех .py файлов на неизвестные импорты ===\n")
    unknown_imports = set()
    for py_file in list((PROJECT_ROOT / "backend").rglob("*.py")) + \
                    list((PROJECT_ROOT / "scripts").rglob("*.py")):
        try:
            content = py_file.read_text(encoding="utf-8")
        except Exception:
            continue
        # Простая регулярка для import x и from x import y.
        for m in re.finditer(r"^\s*(?:from\s+([a-zA-Z0-9_\.]+)|import\s+([a-zA-Z0-9_\.]+))",
                             content, re.MULTILINE):
            pkg = (m.group(1) or m.group(2)).split(".")[0]
            if pkg in STDLIB or pkg in EXPECTED_IMPORTS:
                continue
            # Пропускаем внутренние модули проекта.
            if pkg in ("backend", "scripts"):
                continue
            unknown_imports.add(pkg)

    if unknown_imports:
        # Фильтруем пустые строки (могут возникать из-за regex).
        unknown_imports = {u for u in unknown_imports if u}
        if unknown_imports:
            print("  Неизвестные импорты (возможно, нужно добавить в requirements.txt):")
            for pkg in sorted(unknown_imports):
                print(f"    ? {pkg}")
        else:
            print("  Все импорты покрываются requirements.txt.")
    else:
        print("  Все импорты покрываются requirements.txt.")

    # Итог.
    print("\n=== ИТОГ ===")
    if failures:
        print(f"  {len(failures)} ImportError — нужно установить: " + ", ".join(p for _, p in failures))
    if missing_in_req:
        print(f"  {len(missing_in_req)} пакетов отсутствует в requirements.txt")
    if unknown_imports:
        print(f"  {len(unknown_imports)} неизвестных импортов — проверьте вручную")
    if not failures and not missing_in_req and not unknown_imports:
        print("  ✓ ВСЁ OK — Docker-образ соберётся без сюрпризов.")
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())

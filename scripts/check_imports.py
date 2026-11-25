"""
Проверка, что каждая внешняя библиотека, которую импортирует код сервиса, указана в backend/requirements.txt.

    python scripts/check_imports.py

Стандартная библиотека определяется по sys.stdlib_module_names, свои модули — по пакету backend.
Имя пакета на PyPI может отличаться от имени модуля (import fitz → PyMuPDF) — такие пары в PACKAGE.
Код выхода 1, если найден импорт без записи в requirements.txt.
"""

from __future__ import annotations

import ast
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REQUIREMENTS = ROOT / "backend" / "requirements.txt"
SOURCES = [ROOT / "backend" / "src", ROOT / "scripts", ROOT / "tests", ROOT / "archive" / "scripts"]
LOCAL = {"backend", "helpers", "scripts"}

# модуль → пакет на PyPI, когда имена различаются
PACKAGE = {"fitz": "pymupdf", "PIL": "pillow", "bs4": "beautifulsoup4", "dotenv": "python-dotenv",
           "sklearn": "scikit-learn", "yaml": "pyyaml", "sentence_transformers": "sentence-transformers",
           "sqlalchemy": "SQLAlchemy"}


def required() -> set[str]:
    names = set()
    for line in REQUIREMENTS.read_text(encoding="utf-8").splitlines():
        m = re.match(r"^([A-Za-z0-9_.-]+)", line.strip())
        if m and not line.lstrip().startswith(("#", "-")):
            names.add(m.group(1).lower().replace("_", "-"))
    return names


def imported() -> dict[str, set[str]]:
    """Внешние модули верхнего уровня → файлы, где они импортируются."""
    out: dict[str, set[str]] = {}
    for base in SOURCES:
        for path in base.rglob("*.py"):
            for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
                if isinstance(node, ast.Import):
                    mods = [a.name for a in node.names]
                elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                    mods = [node.module]
                else:
                    continue
                for mod in mods:
                    top = mod.split(".")[0]
                    if top not in sys.stdlib_module_names and top not in LOCAL and top != "__future__":
                        out.setdefault(top, set()).add(str(path.relative_to(ROOT)))
    return out


def main() -> int:
    req = required()
    missing = {m: files for m, files in sorted(imported().items())
               if PACKAGE.get(m, m).lower().replace("_", "-") not in req}
    for mod, files in missing.items():
        print(f"✗ {mod} (пакет {PACKAGE.get(mod, mod)}) нет в requirements.txt — импорт в {', '.join(sorted(files)[:3])}")
    print("Все внешние импорты указаны в requirements.txt" if not missing else f"Не хватает пакетов: {len(missing)}")
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main())

"""Целостность проекта: скрипты и тесты импортируют из backend только то, что там есть."""

import ast
import importlib
import unittest
from pathlib import Path

import helpers

helpers.setup_env()

ROOT = Path(__file__).resolve().parent.parent


class ProjectImportsTests(unittest.TestCase):
    def test_scripts_and_tests_import_existing_names(self):
        broken = []
        for path in [p for d in ("scripts", "tests", "archive/scripts") for p in sorted((ROOT / d).glob("*.py"))]:
            for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
                if not (isinstance(node, ast.ImportFrom) and node.module and node.module.startswith("backend")):
                    continue
                module = importlib.import_module(node.module)
                for alias in node.names:
                    if hasattr(module, alias.name):
                        continue
                    try:
                        importlib.import_module(f"{node.module}.{alias.name}")
                    except ImportError:
                        broken.append(f"{path.name}: {node.module}.{alias.name}")
        self.assertEqual(broken, [])

    def test_alembic_ini_is_ascii(self):
        """Alembic читает alembic.ini в кодировке системы: в контейнере с ASCII-локалью кириллица роняет старт."""
        (ROOT / "backend" / "alembic.ini").read_bytes().decode("ascii")

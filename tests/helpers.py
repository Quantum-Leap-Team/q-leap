"""
Общая подготовка тестов: без LLM и сети, временная папка для состояния. Каждый тестовый модуль
вызывает setup_env() до импорта кода сервиса.
Запуск: python -m unittest discover tests  или  python -m pytest tests
"""

import os
import tempfile



def setup_env() -> None:
    """Офлайн-режим (без LLM) и временная папка для разборов, действий и журналов."""
    os.environ.setdefault("QLEAP_RUNTIME_DIR", tempfile.mkdtemp(prefix="qleap_rt_"))
    os.environ["QLEAP_OFFLINE"] = "1"


setup_env()


def pick_company(prefixes):
    """Крупнейшая по выручке компания с основным ОКВЭД из списка префиксов."""
    from backend.src.core.data import get_store
    df = get_store().profiles
    m = df[df["MAINOKVED_CODE"].astype(str).str.startswith(prefixes)]
    m = m.sort_values("REVENUE_COMPANY", ascending=False)
    return m.index[0] if len(m) else None

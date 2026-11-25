"""
Централизованная конфигурация приложения (Single Source of Truth).

Все переменные окружения собраны в одном типизированном объекте Settings.
Поддерживает динамическое перечитывание через get_settings() для тестов и переопределений.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent


def _env_float(name: str, default: float) -> float:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        return float(raw)
    except ValueError:
        return default


def _env_int(name: str, default: int) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError:
        return default


@dataclass(frozen=True)
class Settings:
    # Paths
    project_root: Path = PROJECT_ROOT
    data_dir: Path = field(default_factory=lambda: PROJECT_ROOT / "data")
    runtime_dir: Path = field(
        default_factory=lambda: Path(
            os.environ.get("QLEAP_RUNTIME_DIR") or (PROJECT_ROOT / "data" / "runtime")
        )
    )
    llm_cache_dir: Path = field(default_factory=lambda: PROJECT_ROOT / "data" / "llm_cache")

    # API & Runtime
    log_level: str = field(default_factory=lambda: os.environ.get("QLEAP_LOG_LEVEL", "INFO").upper())
    thread_pool: int = field(default_factory=lambda: _env_int("QLEAP_THREAD_POOL", 40))
    shutdown_timeout_sec: float = field(default_factory=lambda: _env_float("QLEAP_SHUTDOWN_TIMEOUT_SEC", 10.0))
    ready_db_timeout_sec: float = field(default_factory=lambda: _env_float("QLEAP_READY_DB_TIMEOUT_SEC", 3.0))
    cors_origins: tuple[str, ...] = field(
        default_factory=lambda: tuple(
            o.strip() for o in os.environ.get("CORS_ORIGINS", "http://localhost:8000").split(",") if o.strip()
        )
    )

    # LLM & Agent
    model_main: str = field(
        default_factory=lambda: os.environ.get("QLEAP_MODEL_MAIN")
        or os.environ.get("ALPHA_MODEL")
        or "z-ai/glm-5.3-flash"
    )
    model_fast: str = field(
        default_factory=lambda: os.environ.get("QLEAP_MODEL_FAST") or "google/gemma-4-26b-a4b-it"
    )
    daily_budget_rub: float = field(default_factory=lambda: _env_float("QLEAP_DAILY_BUDGET_RUB", 450.0))
    insight_budget_sec: float = field(default_factory=lambda: _env_float("QLEAP_INSIGHT_BUDGET_SEC", 40.0))
    llm_timeout_sec: float = field(default_factory=lambda: _env_float("QLEAP_LLM_TIMEOUT_SEC", 60.0))
    llm_max_retries: int = field(default_factory=lambda: _env_int("QLEAP_LLM_MAX_RETRIES", 2))
    reasoning_effort: str = field(default_factory=lambda: os.environ.get("QLEAP_REASONING_EFFORT", "low").strip())
    offline_mode: bool = field(default_factory=lambda: os.environ.get("QLEAP_OFFLINE") == "1")
    plan_with_llm: bool = field(default_factory=lambda: os.environ.get("QLEAP_PLAN_WITH_LLM", "0") == "1")
    article_llm: bool = field(default_factory=lambda: os.environ.get("QLEAP_ARTICLE_LLM", "0") == "1")
    brief_min_relevance: int = field(default_factory=lambda: _env_int("QLEAP_BRIEF_MIN_REL", 30))

    # News & Feed
    feed_days: int = field(default_factory=lambda: _env_int("QLEAP_FEED_DAYS", 30))
    feed_max: int = field(default_factory=lambda: _env_int("QLEAP_FEED_MAX", 600))
    rss_refresh_min: float = field(default_factory=lambda: _env_float("QLEAP_RSS_REFRESH_MIN", 30.0))

    # Auth
    demo_tools: bool = field(default_factory=lambda: os.environ.get("QLEAP_DEMO_TOOLS") == "1")
    demo_password: str = field(default_factory=lambda: os.environ.get("QLEAP_DEMO_PASSWORD", "alfa2026"))


def get_settings() -> Settings:
    """Возвращает актуальный снимок конфигурации из переменных окружения."""
    return Settings()

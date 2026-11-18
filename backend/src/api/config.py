from __future__ import annotations

import logging
import os
from dataclasses import dataclass
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent.parent


@dataclass(frozen=True)
class Settings:
    static_dir: Path
    thread_pool: int
    shutdown_timeout: float
    ready_db_timeout: float
    cors_origins: tuple[str, ...]
    log_level: str


def load_settings() -> Settings:
    env = os.environ
    return Settings(
        static_dir=PROJECT_ROOT / "frontend",
        thread_pool=int(env.get("QLEAP_THREAD_POOL", "40")),
        shutdown_timeout=float(env.get("QLEAP_SHUTDOWN_TIMEOUT_SEC", "10")),
        ready_db_timeout=float(env.get("QLEAP_READY_DB_TIMEOUT_SEC", "3")),
        cors_origins=tuple(o for o in env.get("CORS_ORIGINS", "http://localhost:8000").split(",") if o),
        log_level=env.get("QLEAP_LOG_LEVEL", "INFO").upper(),
    )


def configure_logging(cfg: Settings) -> None:
    logging.basicConfig(level=cfg.log_level, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


settings = load_settings()

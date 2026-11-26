"""
Потокобезопасное атомарное JSON-хранилище с ограниченным LRU-кешем в памяти.

Решает три системные проблемы:
  1. Атомарная запись (temp file -> os.replace) исключает чтение полузаписанного JSON
     при конкурентном доступе из фоновых потоков (insight_service, period_brief, llm_client).
  2. Ограниченный LRU-кеш (OrderedDict) предотвращает неограниченный рост памяти процесса.
  3. Структурированное логирование ошибок вместо молчаливого `except Exception: pass`.
"""

from __future__ import annotations

import json
import logging
import os
import re
import tempfile
import threading
from collections import OrderedDict
from pathlib import Path
from collections.abc import Iterator
from typing import Any, Callable, Optional

logger = logging.getLogger("qleap.repositories.file_store")


def atomic_write_json(path: Path, payload: Any, *, indent: Optional[int] = None) -> None:
    """Атомарно записывает JSON на диск через временный файл в той же директории."""
    path.parent.mkdir(parents=True, exist_ok=True)
    serialized = json.dumps(payload, ensure_ascii=False, default=str, indent=indent)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(serialized)
            fh.flush()
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


class AtomicJsonStore:
    """Репозиторий JSON-документов на диске с потокобезопасным LRU-кешем и валидацией id."""

    def __init__(
        self,
        directory_provider: Callable[[], Path],
        id_pattern: str,
        glob_pattern: str,
        *,
        max_cache_items: int = 512,
        indent: Optional[int] = None,
    ):
        self._dir_provider = directory_provider
        self._id_re = re.compile(id_pattern)
        self._glob_pattern = glob_pattern
        self._max_cache_items = max_cache_items
        self._indent = indent
        self._lock = threading.RLock()
        self._cache: OrderedDict[str, dict] = OrderedDict()

    @property
    def directory(self) -> Path:
        return self._dir_provider()

    def is_valid_id(self, doc_id: str) -> bool:
        return bool(doc_id and self._id_re.fullmatch(doc_id))

    def _put_cache(self, doc_id: str, data: dict) -> None:
        self._cache[doc_id] = data
        self._cache.move_to_end(doc_id)
        while len(self._cache) > self._max_cache_items:
            self._cache.popitem(last=False)

    def save(self, doc_id: str, data: dict) -> None:
        with self._lock:
            self._put_cache(doc_id, data)
            try:
                atomic_write_json(self.directory / f"{doc_id}.json", data, indent=self._indent)
            except Exception:
                logger.warning("Не удалось сохранить документ %s в %s", doc_id, self.directory, exc_info=True)

    def get(self, doc_id: str) -> Optional[dict]:
        with self._lock:
            if doc_id in self._cache:
                self._cache.move_to_end(doc_id)
                return self._cache[doc_id]
        if not self.is_valid_id(doc_id):
            return None
        path = self.directory / f"{doc_id}.json"
        if not path.exists():
            return None
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            logger.warning("Повреждённый JSON-документ %s пропущен", path, exc_info=True)
            return None
        with self._lock:
            self._put_cache(doc_id, data)
        return data

    def iter_recent(self, limit: Optional[int] = None, *, sort_by_mtime_desc: bool = False) -> Iterator[dict]:
        if not self.directory.exists():
            return
        paths = list(self.directory.glob(self._glob_pattern))
        if sort_by_mtime_desc:
            paths.sort(key=lambda path: path.stat().st_mtime, reverse=True)
            selected = paths[:limit] if limit else paths
        else:
            paths.sort()
            selected = paths[-limit:] if limit else paths
        for path in selected:
            doc = self.get(path.stem)
            if doc is not None:
                yield doc

    def list_recent(self, limit: Optional[int] = None, *, sort_by_mtime_desc: bool = False) -> list[dict]:
        return list(self.iter_recent(limit=limit, sort_by_mtime_desc=sort_by_mtime_desc))

    def clear_cache(self) -> None:
        with self._lock:
            self._cache.clear()

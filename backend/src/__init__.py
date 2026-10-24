"""
Пакет backend.src. При импорте автоматически подхватывает переменные из .env
в корне проекта, если они не заданы в окружении (в Docker их задаёт env_file).
Так ключ LLM и EMBED_MODEL работают и при локальном запуске uvicorn/скриптов.
"""

from pathlib import Path as _Path

_ENV = _Path(__file__).resolve().parent.parent.parent / ".env"
if _ENV.exists():
    try:
        from dotenv import load_dotenv as _load

        _load(_ENV, override=False)
    except ImportError:  # python-dotenv не установлен — читаем простым парсером
        import os as _os

        for _line in _ENV.read_text(encoding="utf-8").splitlines():
            _line = _line.strip()
            if not _line or _line.startswith("#") or "=" not in _line:
                continue
            _k, _v = _line.split("=", 1)
            _os.environ.setdefault(_k.strip(), _v.strip().strip('"').strip("'"))


# macOS: PyTorch, FAISS и токенизаторы конфликтуют из-за нескольких копий OpenMP
# (segmentation fault при кодировании). Безопасные значения по умолчанию.
import os as _os
import sys as _sys

if _sys.platform == "darwin":
    _os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")
    _os.environ.setdefault("OMP_NUM_THREADS", "1")
    _os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

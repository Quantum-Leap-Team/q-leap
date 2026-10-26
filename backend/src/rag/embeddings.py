"""
Локальная embedding-модель для RAG.

По умолчанию paraphrase-multilingual-MiniLM-L12-v2 (light, 384d): помещается на сервер с 2–4 ГБ памяти.
Для локальной разработки можно переключить на более лёгкую модель
через переменную окружения EMBED_MODEL:

  EMBED_MODEL=light   → paraphrase-multilingual-MiniLM-L12-v2 (470 MB, 384d, по умолчанию)
  EMBED_MODEL=mini    → cointegrated/rubert-tiny2 (110 MB, 312d)
  EMBED_MODEL=full    → BAAI/bge-m3 (2.3 GB, 1024d; нужно ≥4 ГБ памяти)

Векторы новостей и отчётов кешируются отдельно для каждой модели (core/semantic.py, core/research.py),
поэтому при смене модели они пересчитываются автоматически.
"""

from __future__ import annotations

import os
import threading
import time
from functools import lru_cache
from typing import Sequence

os.environ.setdefault("HF_HUB_DOWNLOAD_TIMEOUT", "60")
os.environ.setdefault("TRANSFORMERS_OFFLINE", "0")

_embedder = None
_embedder_lock = threading.Lock()

# Конфиг моделей: (model_name, embed_dim).
# Размерность модели (для справки и проверки векторов).
MODEL_PROFILES = {
    "full": ("BAAI/bge-m3", 1024),
    "light": ("paraphrase-multilingual-MiniLM-L12-v2", 384),
    "mini": ("cointegrated/rubert-tiny2", 312),
}


def _get_profile():
    """Возвращает (model_name, embed_dim) по EMBED_MODEL env."""
    profile = os.environ.get("EMBED_MODEL", "light").lower()
    if profile not in MODEL_PROFILES:
        print(f"[embeddings] Неизвестный EMBED_MODEL={profile!r}, использую 'light'")
        profile = "light"
    return MODEL_PROFILES[profile]


MODEL_NAME, EMBED_DIM = _get_profile()


@lru_cache(maxsize=1)
def get_embedder():
    """Возвращает singleton embedding-модель.

    Только один поток грузит модель, остальные ждут.
    Без этого при параллельных запросах модель грузится несколько раз одновременно.
    """
    global _embedder
    if _embedder is not None:
        return _embedder
    with _embedder_lock:
        if _embedder is not None:  # double-check после ожидания lock
            return _embedder
        from sentence_transformers import SentenceTransformer

        print(f"[embeddings] Загрузка модели {MODEL_NAME}...")
        t0 = time.time()
        model = SentenceTransformer(MODEL_NAME, device="cpu")
        print(
            f"[embeddings] Модель загружена за {time.time()-t0:.1f} сек. "
            f"dim={model.get_embedding_dimension()}"
        )
        _embedder = model
        return _embedder


def embed_texts(
    texts: Sequence[str], batch_size: int = 16, show_progress: bool = True
) -> "list[list[float]]":
    """Эмбеддинги списка текстов."""
    if not texts:
        return []
    model = get_embedder()
    embs = model.encode(
        list(texts),
        batch_size=batch_size,
        normalize_embeddings=True,
        show_progress_bar=show_progress,
        convert_to_numpy=True,
    )
    return embs.tolist()


def embed_query(text: str) -> "list[float]":
    """Эмбеддинг одного текста."""
    return embed_texts([text], show_progress=False)[0]

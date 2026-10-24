"""
Векторное хранилище на FAISS для двух источников:
  1. CMI-тексты (160 KB OCR-результатов 9 отчётов Альфа-Банка)
  2. Enriched-профили компаний (85 525 компаний)

Структура:
  data/vector_index/
    ├─ chunks.jsonl        — все чанки с метаданными (source, type, ref_id, ...)
    ├─ faiss.index         — индекс FAISS IndexFlatIP (1024-мерный, cosine)
    └─ meta.json           — метаданные сборки

Чанкование:
  - CMI-текст — рекурсивный сплит по ~1000 символов с overlap 200
  - Профиль компании — один чанк на компанию с кратким человекочитаемым
    описанием (sector, size, products, payment summary)

Запуск:
  python -m backend.src.rag.vector_store build      # построить индекс
  python -m backend.src.rag.vector_store search "ставка ЦБ ОФЗ"
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from .embeddings import EMBED_DIM, MODEL_NAME, embed_texts


def _faiss():
    """Ленивый импорт FAISS. На macOS FAISS и PyTorch приносят каждый свою копию OpenMP;
    если FAISS загрузить первым, кодирование эмбеддингов падает с segmentation fault.
    Поэтому FAISS подключается только после того, как модель эмбеддингов уже работает."""
    import faiss
    return faiss

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent.parent
CMI_DIR = PROJECT_ROOT / "data" / "cmi_text"
ENRICHED_PARQUET = PROJECT_ROOT / "data" / "enriched" / "company_profiles.parquet"
INDEX_DIR = PROJECT_ROOT / "data" / "vector_index"

CHUNKS_PATH = INDEX_DIR / "chunks.jsonl"
FAISS_PATH = INDEX_DIR / "faiss.index"
META_PATH = INDEX_DIR / "meta.json"

# Параметры чанкования CMI-текста.
CHUNK_SIZE = 1000  # символов
CHUNK_OVERLAP = 200  # символов


# --------------------------------------------------------------------------- #
# Чанкование
# --------------------------------------------------------------------------- #


def chunk_text(
    text: str, size: int = CHUNK_SIZE, overlap: int = CHUNK_OVERLAP
) -> list[str]:
    """Простой слайдинговый сплиттер по символам с overlap.

    Не используем токенизатор — для нашего объёма (160 KB) это излишне.
    На длинных русских текстах работает приемлемо.
    """
    if not text or len(text) < size // 2:
        return [text] if text else []
    chunks = []
    step = size - overlap
    for i in range(0, len(text), step):
        chunk = text[i : i + size].strip()
        if chunk:
            chunks.append(chunk)
        if i + size >= len(text):
            break
    return chunks


def build_cmi_chunks() -> list[dict]:
    """Чанкует все 9 OCR-отчётов ЦМИ. Возвращает список {text, source, ...}."""
    chunks: list[dict] = []
    index_path = CMI_DIR / "_index.json"
    if not index_path.exists():
        print(f"[WARN] CMI-индекс не найден: {index_path}")
        return chunks

    idx = json.loads(index_path.read_text(encoding="utf-8"))
    for report in idx["reports"]:
        # ВАЖНО: используем CMI_DIR (относительно PROJECT_ROOT),
        # а не report["txt_path"] (он мог остаться с другой машины).
        txt_path = CMI_DIR / f"{report['stem']}.txt"
        if not txt_path.exists():
            print(f"[WARN] Не найден файл: {txt_path}")
            continue
        text = txt_path.read_text(encoding="utf-8")
        for i, chunk in enumerate(chunk_text(text)):
            chunks.append(
                {
                    "id": f"cmi::{report['stem']}::{i:03d}",
                    "type": "cmi_report",
                    "source_file": report["file"],
                    "stem": report["stem"],
                    "topic_tags": report.get("topic_tags", []),
                    "chunk_index": i,
                    "text": chunk,
                }
            )
    return chunks


def build_company_profile_chunks(
    parquet_path: Path = ENRICHED_PARQUET, max_companies: int | None = None
) -> list[dict]:
    """Превращает enriched-профиль в человекочитаемые чанки для RAG.

    Один чанк = одна компания. Содержит краткое описание, по которому
    retrieval сможет найти релевантные компании под новость.
    """
    if not parquet_path.exists():
        print(f"[WARN] Enriched-профили не найдены: {parquet_path}")
        return []

    df = pd.read_parquet(parquet_path)
    if max_companies is not None:
        df = df.head(max_companies)

    # Берём только крупные и средние — для микро-компаний нам нечего
    # рекомендовать в новостной аналитике для крупного бизнеса.
    df = df[df["size_band"].isin(["medium", "large"])].copy()
    print(f"[profiles] Берём {len(df):,} средних и крупных компаний")

    chunks: list[dict] = []
    for _, row in df.iterrows():
        text = _profile_to_text(row)
        chunks.append(
            {
                "id": f"profile::{row['SYNTHETIC_U']}",
                "type": "company_profile",
                "synthetic_u": row["SYNTHETIC_U"],
                "sector": row.get("sector"),
                "size_band": row.get("size_band"),
                "cl_type": row.get("CL_TYPE"),
                "region": row.get("REGION"),
                "text": text,
            }
        )
    return chunks


def _profile_to_text(row: pd.Series) -> str:
    """Превращает строку enriched-профиля в короткое описание для RAG."""
    parts = [f"Компания {row['SYNTHETIC_U']}."]
    if pd.notna(row.get("MAINOKVED_NAME")):
        parts.append(f"Вид деятельности: {row['MAINOKVED_NAME']}.")
    if pd.notna(row.get("sector")):
        parts.append(f"Сектор экономики: {row['sector']}.")
    if pd.notna(row.get("size_band")):
        parts.append(f"Размер: {row['size_band']}.")
    if pd.notna(row.get("REGION")):
        parts.append(f"Регион: {row['REGION']}.")
    if pd.notna(row.get("REVENUE_COMPANY")):
        try:
            rev = float(row["REVENUE_COMPANY"])
            parts.append(f"Выручка: {rev:,.0f} руб.")
        except (TypeError, ValueError):
            pass
    products = row.get("alpha_products", [])
    if isinstance(products, (list, np.ndarray)) and len(products) > 0:
        parts.append("Продукты Альфа-Банка: " + ", ".join(products) + ".")
    # Платежи
    inc = row.get("incoming_total_amt", 0) or 0
    out = row.get("outgoing_total_amt", 0) or 0
    if inc or out:
        parts.append(f"Платежи: входящие {inc:,.0f} руб., исходящие {out:,.0f} руб.")
    nPersons = int(row.get("persons_count", 0) or 0)
    if nPersons:
        parts.append(f"Связанных физлиц: {nPersons}.")
    return " ".join(parts)


# --------------------------------------------------------------------------- #
# Сборка индекса
# --------------------------------------------------------------------------- #


def build_index(
    max_companies: int | None = None,
    skip_cmi: bool = False,
    skip_profiles: bool = False,
) -> dict:
    """Полная сборка: чанки → embeddings → FAISS → disk."""
    INDEX_DIR.mkdir(parents=True, exist_ok=True)

    print("\n[1/4] Сборка чанков...")
    chunks: list[dict] = []
    if not skip_cmi:
        cmi_chunks = build_cmi_chunks()
        print(f"  CMI-чанков:    {len(cmi_chunks):>5}")
        chunks.extend(cmi_chunks)
    if not skip_profiles:
        prof_chunks = build_company_profile_chunks(max_companies=max_companies)
        print(f"  Профилей:      {len(prof_chunks):>5}")
        chunks.extend(prof_chunks)
    print(f"  ИТОГО чанков:  {len(chunks):>5}")

    if not chunks:
        print("[ERROR] Нет чанков для индексации")
        return {}

    # Сохраняем чанки.
    with CHUNKS_PATH.open("w", encoding="utf-8") as f:
        for c in chunks:
            f.write(json.dumps(c, ensure_ascii=False) + "\n")
    print(f"\n[2/4] Чанки сохранены: {CHUNKS_PATH}")

    # Эмбеддинг.
    print(f"\n[3/4] Эмбеддинг {len(chunks):,} чанков (CPU, batch=32)...")
    t0 = time.time()
    texts = [c["text"] for c in chunks]
    vectors = embed_texts(texts, batch_size=32, show_progress=True)
    print(f"      Готово за {time.time()-t0:.1f} сек.")

    # FAISS-индекс.
    print(f"\n[4/4] Сборка FAISS-индекса...")
    arr = np.array(vectors, dtype=np.float32)
    if arr.shape[1] != EMBED_DIM:
        print(f"[ERROR] Размерность {arr.shape[1]} != {EMBED_DIM}")
        return {}
    faiss = _faiss()
    index = faiss.IndexFlatIP(
        EMBED_DIM
    )  # inner product = cosine, т.к. L2-нормализованы
    index.add(arr)
    print(f"  Индекс: {index.ntotal} векторов")
    faiss.write_index(index, str(FAISS_PATH))
    print(f"  Сохранён: {FAISS_PATH}")

    # Метаданные.
    meta = {
        "build_time_sec": round(time.time() - t0, 1),
        "total_chunks": len(chunks),
        "embedding_dim": EMBED_DIM,
        "embedding_model": MODEL_NAME,
        "by_type": {},
        "chunks_path": str(CHUNKS_PATH),
        "faiss_path": str(FAISS_PATH),
    }
    for c in chunks:
        meta["by_type"][c["type"]] = meta["by_type"].get(c["type"], 0) + 1
    META_PATH.write_text(
        json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"\n[OK] Индекс собран. meta: {META_PATH}")
    print(f"     Типы чанков: {meta['by_type']}")
    return meta


# --------------------------------------------------------------------------- #
# Поиск
# --------------------------------------------------------------------------- #


class VectorStore:
    """Лениво загружаемый FAISS-индекс + чанки для поиска."""

    def __init__(self):
        self._index = None
        self._chunks: list[dict] | None = None
        self._meta: dict | None = None

    def _ensure_loaded(self):
        if self._index is None:
            if not FAISS_PATH.exists():
                raise FileNotFoundError(
                    f"FAISS-индекс не собран. Запустите: "
                    f"python -m backend.src.rag.vector_store build"
                )
            embed_texts(["прогрев"], show_progress=False)  # сначала PyTorch, потом FAISS (см. _faiss)
            self._index = _faiss().read_index(str(FAISS_PATH))
            if self._index.d != EMBED_DIM:
                raise RuntimeError(
                    f"FAISS-индекс собран под размерность {self._index.d}, а текущая модель "
                    f"{MODEL_NAME} даёт {EMBED_DIM}. Пересоберите индекс: "
                    f"python -m backend.src.rag.vector_store build --max-companies 120"
                )
            self._chunks = []
            with CHUNKS_PATH.open(encoding="utf-8") as f:
                for line in f:
                    self._chunks.append(json.loads(line))
            self._meta = json.loads(META_PATH.read_text(encoding="utf-8"))
            print(
                f"[VectorStore] Загружен индекс: {self._index.ntotal} векторов, "
                f"{len(self._chunks)} чанков"
            )

    def search(
        self, query: str, k: int = 5, filter_type: str | None = None
    ) -> list[dict]:
        """Cosine-поиск top-k чанков. Опциональный фильтр по типу."""
        self._ensure_loaded()
        qv = np.array(embed_texts([query], show_progress=False), dtype=np.float32)
        # Если фильтр активен — берём больше, потом фильтруем.
        k_search = k * 5 if filter_type else k
        scores, indices = self._index.search(qv, k_search)
        results = []
        for score, idx in zip(scores[0], indices[0]):
            if idx < 0 or idx >= len(self._chunks):
                continue
            chunk = self._chunks[idx]
            if filter_type and chunk.get("type") != filter_type:
                continue
            r = dict(chunk)
            r["score"] = float(score)
            results.append(r)
            if len(results) >= k:
                break
        return results


# --------------------------------------------------------------------------- #
# CLI
# --------------------------------------------------------------------------- #


def main() -> int:
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)
    p_build = sub.add_parser("build", help="Собрать индекс")
    p_build.add_argument(
        "--max-companies", type=int, default=None, help="Лимит профилей (для отладки)"
    )
    p_build.add_argument("--skip-cmi", action="store_true")
    p_build.add_argument("--skip-profiles", action="store_true")
    p_search = sub.add_parser("search", help="Тестовый поиск")
    p_search.add_argument("query")
    p_search.add_argument("--k", type=int, default=5)
    p_search.add_argument(
        "--type", default=None, choices=["cmi_report", "company_profile"]
    )
    args = parser.parse_args()

    if args.cmd == "build":
        build_index(
            max_companies=args.max_companies,
            skip_cmi=args.skip_cmi,
            skip_profiles=args.skip_profiles,
        )
    elif args.cmd == "search":
        store = VectorStore()
        results = store.search(args.query, k=args.k, filter_type=args.type)
        print(f"\n=== Top-{args.k} для запроса: «{args.query}» ===\n")
        for i, r in enumerate(results, 1):
            print(f"[{i}] score={r['score']:.3f}  type={r['type']}  id={r['id']}")
            text = r["text"]
            if len(text) > 200:
                text = text[:200] + "..."
            print(f"    {text}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())

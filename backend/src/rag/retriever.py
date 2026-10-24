"""
Гибридный retrieval-слой над VectorStore.

Для данного enriched-профиля компании + опционального внешнего события (новости)
возвращает:
  1. Релевантные чанки CMI (аналитика Альфа-Банка)
  2. Подтверждение/опровержение: пересекается ли новость с CMI
  3. Топ-N похожих компаний (для benchmark'а инсайта)

Этот модуль — фасад над vector_store.VectorStore, знающий бизнес-логику
новостной аналитики. Сам LLM он не вызывает — это работа agent-слоя.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

import pandas as pd

from .vector_store import EMBED_DIM, VectorStore

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent.parent
ENRICHED_PARQUET = PROJECT_ROOT / "data" / "enriched" / "company_profiles.parquet"


@dataclass
class RetrievalResult:
    """Результат retrieval-этапа для одной компании + (опц.) события."""

    company_id: str
    company_brief: str  # человекочитаемое описание профиля
    company_sector: Optional[str] = None
    company_size: Optional[str] = None
    company_products: list[str] = field(default_factory=list)

    # Релевантные CMI-чанки.
    cmi_chunks: list[dict] = field(default_factory=list)  # top-k по схожести с профилем
    cmi_chunks_for_event: list[dict] = field(
        default_factory=list
    )  # top-k по схожести с событием

    # Связанные компании (для бенчмарка).
    similar_companies: list[dict] = field(default_factory=list)

    # Опц. событие/новость.
    event_text: Optional[str] = None

    def to_prompt_context(self) -> str:
        """Собирает строку для подачи в LLM-промпт генерации инсайта."""
        parts = ["=== ПРОФИЛЬ КЛИЕНТА ===", self.company_brief, ""]

        if self.event_text:
            parts.extend(["=== ВНЕШНЕЕ СОБЫТИЕ ===", self.event_text, ""])

        if self.cmi_chunks_for_event:
            parts.append("=== РЕЛЕВАНТНАЯ АНАЛИТИКА АЛЬФА-БАНКА (по событию) ===")
            for i, c in enumerate(self.cmi_chunks_for_event[:3], 1):
                parts.append(
                    f"[{i}] {c.get('source_file', 'CMI')} "
                    f"(score={c['score']:.2f}, темы={c.get('topic_tags', [])})"
                )
                text = c["text"][:600]
                parts.append(text)
                parts.append("")
        elif self.cmi_chunks:
            parts.append("=== РЕЛЕВАНТНАЯ АНАЛИТИКА АЛЬФА-БАНКА (по профилю) ===")
            for i, c in enumerate(self.cmi_chunks[:3], 1):
                parts.append(
                    f"[{i}] {c.get('source_file', 'CMI')} " f"(score={c['score']:.2f})"
                )
                parts.append(c["text"][:600])
                parts.append("")

        if self.company_products:
            parts.append("=== ТЕКУЩИЕ ПРОДУКТЫ АЛЬФА-БАНКА У КЛИЕНТА ===")
            parts.append(", ".join(self.company_products))
            parts.append("")

        return "\n".join(parts).strip()


def _load_company_record(synthetic_u: str) -> Optional[pd.Series]:
    """Загружает enriched-запись о компании по SYNTHETIC_U."""
    if not ENRICHED_PARQUET.exists():
        return None
    df = pd.read_parquet(ENRICHED_PARQUET)
    matches = df[df["SYNTHETIC_U"] == synthetic_u]
    if matches.empty:
        return None
    return matches.iloc[0]


def _profile_brief(row: pd.Series) -> str:
    """Короткое описание профиля для retrieval и LLM-промптов."""
    from .vector_store import _profile_to_text

    return _profile_to_text(row)


class Retriever:
    """Гибридный retrieval-менеджер. Singleton VectorStore под капотом."""

    def __init__(self):
        self.store = VectorStore()
        # Ленивая инициализация — индекс загрузится при первом поиске.
        self._enriched_df: Optional[pd.DataFrame] = None

    @property
    def enriched_df(self) -> pd.DataFrame:
        if self._enriched_df is None:
            self._enriched_df = pd.read_parquet(ENRICHED_PARQUET)
        return self._enriched_df

    def retrieve_for_company(
        self,
        synthetic_u: str,
        event_text: Optional[str] = None,
        k_cmi: int = 5,
        k_similar: int = 3,
    ) -> RetrievalResult:
        """Полный retrieval-шаг для компании + (опц.) внешнего события.

        Шаги:
          1. Загружаем enriched-профиль из parquet
          2. Строим brief-описание
          3. Ищем CMI-чанки, релевантные профилю (для контекста отрасли)
          4. Если есть событие — ищем CMI-чанки, релевантные событию
             (для проверки позиции банка по этой теме)
          5. Ищем топ-N похожих компаний (бенчмарк для LLM)
        """
        row = _load_company_record(synthetic_u)
        if row is None:
            raise ValueError(f"Компания {synthetic_u} не найдена в enriched-профилях")

        brief = _profile_brief(row)
        # pandas/numpy могут вернуть ndarray для alpha_products — нормализуем.
        raw_products = row.get("alpha_products", [])
        if raw_products is None:
            products_list: list[str] = []
        else:
            try:
                # ndarray или list
                products_list = list(raw_products)
            except TypeError:
                products_list = []
        result = RetrievalResult(
            company_id=synthetic_u,
            company_brief=brief,
            company_sector=row.get("sector") if pd.notna(row.get("sector")) else None,
            company_size=(
                row.get("size_band") if pd.notna(row.get("size_band")) else None
            ),
            company_products=products_list,
            event_text=event_text,
        )

        # 1. CMI по профилю — даёт общий контекст отрасли компании.
        # Запрос = brief компании (вид деятельности, сектор, размер).
        result.cmi_chunks = self.store.search(brief, k=k_cmi, filter_type="cmi_report")

        # 2. CMI по событию — для проверки позиции банка.
        if event_text:
            result.cmi_chunks_for_event = self.store.search(
                event_text, k=k_cmi, filter_type="cmi_report"
            )

        # 3. Похожие компании — для бенчмарка.
        result.similar_companies = self.store.search(
            brief,
            k=k_similar + 1,  # +1 потому что сама компания тоже попадёт
            filter_type="company_profile",
        )
        # Фильтруем саму компанию из результата.
        result.similar_companies = [
            c for c in result.similar_companies if c.get("synthetic_u") != synthetic_u
        ][:k_similar]

        return result


# --------------------------------------------------------------------------- #
# CLI
# --------------------------------------------------------------------------- #

if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("--company", default="U_92", help="SYNTHETIC_U компании")
    parser.add_argument("--event", default=None, help="Текст внешнего события/новости")
    parser.add_argument("--k", type=int, default=3)
    args = parser.parse_args()

    r = Retriever()
    result = r.retrieve_for_company(args.company, event_text=args.event, k_cmi=args.k)

    print("\n" + "=" * 70)
    print("РЕЗУЛЬТАТ RETRIEVAL")
    print("=" * 70)
    print(f"Компания:       {result.company_id}")
    print(f"Сектор:         {result.company_sector}")
    print(f"Размер:         {result.company_size}")
    print(f"Продукты:       {', '.join(result.company_products) or 'нет'}")
    print(f"CMI по профилю: {len(result.cmi_chunks)} чанков")
    if args.event:
        print(f"CMI по событию: {len(result.cmi_chunks_for_event)} чанков")
    print(f"Похожие:        {len(result.similar_companies)} компаний")
    print()
    print("--- КОНТЕКСТ ДЛЯ LLM ---")
    print(result.to_prompt_context())

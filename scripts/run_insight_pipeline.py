"""
End-to-end тест: для случайной компании + случайной новости из RSS
запускает весь пайплайн и печатает результат.

Запуск:
  python /home/z/my-project/scripts/run_insight_pipeline.py
  python /home/z/my-project/scripts/run_insight_pipeline.py --company U_92 --event "..."
  python /home/z/my-project/scripts/run_insight_pipeline.py --api-key sk-xxx
"""

from __future__ import annotations

import argparse
import json
import random
import sys
from pathlib import Path

# Поддержка запуска как из корня проекта, так и из scripts/.
PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from backend.src.agent.graph import run_pipeline, print_result
from backend.src.news.rss_parser import load_cached_news


def pick_random_company() -> str:
    """Берёт случайную крупную компанию из enriched-профиля."""
    import pandas as pd
    df = pd.read_parquet(PROJECT_ROOT / "data" / "enriched" / "company_profiles.parquet")
    large = df[df["size_band"] == "large"]
    if large.empty:
        return df.iloc[0]["SYNTHETIC_U"]
    return large.sample(1).iloc[0]["SYNTHETIC_U"]


def pick_random_news() -> str:
    """Берёт случайную новость из кеша RSS. Если кеш пуст — возвращает шаблон."""
    items = load_cached_news()
    if not items:
        return "ЦБ РФ сохранил ключевую ставку на уровне 14%"
    item = random.choice(items)
    text = item["title"]
    if item.get("summary"):
        text += ". " + item["summary"][:300]
    return text


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--company", default=None,
                        help="SYNTHETIC_U. Если не указан — случайная крупная компания.")
    parser.add_argument("--event", default=None,
                        help="Текст события. Если не указан — случайная новость из RSS.")
    parser.add_argument("--api-key", default=None)
    parser.add_argument("--model", default="z-ai/glm-5.3-flash")
    parser.add_argument("--no-cache", action="store_true")
    parser.add_argument("--save-json", default=None,
                        help="Куда сохранить state")
    parser.add_argument("--seed", type=int, default=None,
                        help="Seed для воспроизводимости random")
    args = parser.parse_args()

    if args.seed is not None:
        random.seed(args.seed)

    company = args.company or pick_random_company()
    event = args.event or pick_random_news()

    state = run_pipeline(
        company_id=company,
        event_text=event,
        api_key=args.api_key,
        model=args.model,
        use_cache=not args.no_cache,
    )
    print_result(state)

    if args.save_json:
        from copy import copy
        out = copy(state)
        if out.get("retrieval") is not None:
            from dataclasses import asdict
            out["retrieval"] = asdict(out["retrieval"])
        Path(args.save_json).write_text(
            json.dumps(out, ensure_ascii=False, indent=2, default=str),
            encoding="utf-8",
        )
        print(f"\nСохранено в: {args.save_json}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

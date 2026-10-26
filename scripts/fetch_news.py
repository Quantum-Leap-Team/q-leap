"""
Скачать свежие новости вручную (в работе сервиса это делает фоновое обновление раз в 30 минут).

    python scripts/fetch_news.py                  # все включённые RSS и рыночные события
    python scripts/fetch_news.py --sources cbr_press rbc_business --show 5
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend.src.news.market_events import fetch_market_events  # noqa: E402
from backend.src.news.rss_parser import fetch_all_feeds, load_cached_news  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--sources", nargs="+", default=None, help="Подмножество источников (cbr_press, rbc_business, ...)")
    parser.add_argument("--show", type=int, default=10, help="Показать первые N новостей из кеша")
    parser.add_argument("--no-market", action="store_true", help="Без рыночных событий (курсы, нефть, ОФЗ)")
    args = parser.parse_args()

    fetch_all_feeds(sources=args.sources)
    if not args.no_market:
        for e in fetch_market_events():
            print(f"- {e['title']}")
    items = load_cached_news()
    print(f"\nВ кеше: {len(items)} новостей")
    for it in items[: args.show]:
        print(f"\n[{it['source_tag']}] {it.get('published', '?')}\n  {it['title']}")
        if it.get("link"):
            print(f"  {it['link']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

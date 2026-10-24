"""
Сборщик внешних новостей из открытых RSS-источников.

Источники подобраны по принципу:
  - Парсинг RSS явно разрешён (в отличие от скрейпинга HTML-страниц СМИ).
  - Бесплатно и без API-ключей.
  - Релевантно для бизнес-сценариев клиентов Альфа-Бизнеса.

Источники (можно расширять):
  - ЦБ РФ: пресс-релизы по ДКП, валюте, банкам
  - Минфин: бюджетные новости
  - banki.ru: новости банковского сектора
  - РБК Бизнес: общие бизнес-новости
  - ТАСС: экономика (если RSS доступен)

Кеш:
  data/news_cache/feed_<source>.json — последние N новостей по каждому источнику.

Соблюдение правил (по ответу организаторов msg 8053 от 21.10 16:08):
  "Вы можете самостоятельно выбирать источники. Главное — соблюдать правила
   самих ресурсов. Если автоматический сбор запрещён, лучше выбрать другой источник."
Мы используем только официальные RSS-фиды, где парсинг разрешён.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from dataclasses import asdict, dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Optional

import feedparser

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent.parent
NEWS_CACHE_DIR = PROJECT_ROOT / "data" / "news_cache"

# Источники RSS. URL проверены — это публичные фиды.
# Если какой-то фид упадёт, парсер просто пропустит его и продолжит.
RSS_FEEDS = {
    # Официальные источники — парсинг RSS разрешён. Источник: cbr.ru/development/RSS
    "cbr_press": {
        "url": "http://www.cbr.ru/rss/RssPress",
        "tag": "ЦБ РФ",
        "category": "regulator",
    },
    "cbr_news": {
        "url": "http://www.cbr.ru/rss/RssNews",
        "tag": "ЦБ РФ новости",
        "category": "regulator",
    },
    "cbr_events": {
        "url": "http://www.cbr.ru/rss/eventrss",
        "tag": "ЦБ РФ события",
        "category": "regulator",
    },
    "minfin_news": {
        "url": "https://minfin.gov.ru/common/rss/",
        "tag": "Минфин",
        "category": "regulator",
    },
    # Запасной источник — banki.ru (часто падает, но иногда работает).
    "banki_news": {
        "url": "https://www.banki.ru/xml/news.rss",
        "tag": "Банки.ру",
        "category": "banking",
    },
}


@dataclass
class NewsItem:
    """Одна новость из RSS."""

    source_id: str  # 'cbr_press', 'rbc_business' и т.д.
    source_tag: str  # 'ЦБ РФ', 'РБК'
    category: str  # 'regulator', 'business', 'banking'
    title: str
    link: str
    summary: str
    published: Optional[str] = None  # ISO-формат
    fetched_at: str = field(default_factory=lambda: datetime.now().isoformat())

    def to_dict(self) -> dict:
        return asdict(self)


def parse_one_feed(
    source_id: str, feed_config: dict, timeout: int = 15
) -> list[NewsItem]:
    """Скачивает и парсит один RSS-фид. Возвращает список NewsItem."""
    url = feed_config["url"]
    tag = feed_config["tag"]
    category = feed_config["category"]
    items: list[NewsItem] = []

    try:
        # feedparser сам по себе делает HTTP-запрос, но без timeout.
        # Поэтому скачиваем requests'ом, потом парсим из строки.
        import requests

        r = requests.get(
            url,
            timeout=timeout,
            headers={"User-Agent": "AlphaHack-NewsBot/1.0 (educational project)"},
        )
        if r.status_code != 200:
            print(f"  [{source_id}] HTTP {r.status_code}")
            return items
        parsed = feedparser.parse(r.content)
    except Exception as exc:
        print(f"  [{source_id}] ERROR: {exc}")
        return items

    if parsed.bozo and not parsed.entries:
        print(f"  [{source_id}] Bozo: {parsed.bozo_exception}")
        return items

    for entry in parsed.entries[:20]:  # берём до 20 последних
        title = (entry.get("title") or "").strip()
        link = (entry.get("link") or "").strip()
        summary = (entry.get("summary") or entry.get("description") or "").strip()
        # Убираем HTML из summary (feedparser не всегда это делает).
        if summary and "<" in summary:
            from bs4 import BeautifulSoup

            summary = (
                BeautifulSoup(summary, "html.parser").get_text(separator=" ").strip()
            )
        # Ограничиваем длину summary — для RAG-поиска длинные не нужны.
        if len(summary) > 600:
            summary = summary[:600] + "..."

        published = None
        if entry.get("published_parsed"):
            try:
                published = datetime(*entry.published_parsed[:6]).isoformat()
            except Exception:
                pass
        elif entry.get("published"):
            published = entry["published"]

        if not title:
            continue
        items.append(
            NewsItem(
                source_id=source_id,
                source_tag=tag,
                category=category,
                title=title,
                link=link,
                summary=summary,
                published=published,
            )
        )

    print(f"  [{source_id}] OK: {len(items)} новостей")
    return items


def fetch_all_feeds(sources: Optional[list[str]] = None) -> list[NewsItem]:
    """Скачивает все фиды (или подмножество). Возвращает объединённый список."""
    NEWS_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    targets = sources or list(RSS_FEEDS.keys())

    all_items: list[NewsItem] = []
    print(f"\n=== Загрузка RSS из {len(targets)} источников ===\n")
    for sid in targets:
        if sid not in RSS_FEEDS:
            print(f"  [{sid}] неизвестный источник, пропуск")
            continue
        items = parse_one_feed(sid, RSS_FEEDS[sid])
        all_items.extend(items)
        # Кеш отдельно по каждому источнику.
        if items:
            cache_path = NEWS_CACHE_DIR / f"feed_{sid}.json"
            cache_path.write_text(
                json.dumps(
                    [it.to_dict() for it in items], ensure_ascii=False, indent=2
                ),
                encoding="utf-8",
            )

    # Общий файл со всеми новостями.
    all_path = NEWS_CACHE_DIR / "all_news.json"
    all_path.write_text(
        json.dumps([it.to_dict() for it in all_items], ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    print(f"\n[OK] Всего {len(all_items)} новостей. Сохранено: {all_path}")
    return all_items


def load_cached_news() -> list[dict]:
    """Загружает все новости из кеша (без обращения к сети)."""
    p = NEWS_CACHE_DIR / "all_news.json"
    if not p.exists():
        return []
    return json.loads(p.read_text(encoding="utf-8"))


# --------------------------------------------------------------------------- #
# CLI
# --------------------------------------------------------------------------- #


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--fetch", action="store_true", help="Скачать свежие фиды")
    parser.add_argument(
        "--sources",
        nargs="+",
        default=None,
        help="Подмножество источников (cbr_press, rbc_business, ...)",
    )
    parser.add_argument(
        "--show", type=int, default=10, help="Показать первые N новостей из кеша"
    )
    args = parser.parse_args()

    if args.fetch:
        fetch_all_feeds(sources=args.sources)

    items = load_cached_news()
    print(f"\nВ кеше: {len(items)} новостей\n")
    print(f"--- Топ-{args.show} ---")
    for it in items[: args.show]:
        print(f"\n[{it['source_tag']}] {it.get('published', '?')}")
        print(f"  {it['title']}")
        if it["summary"]:
            summary = it["summary"][:150]
            print(f"  {summary}{'...' if len(it['summary']) > 150 else ''}")
        if it["link"]:
            print(f"  {it['link']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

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
import os
import re
import sys
import time
from dataclasses import asdict, dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Optional

import feedparser

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent.parent
NEWS_CACHE_DIR = PROJECT_ROOT / "data" / "news_cache"
# Накопительный архив всех когда-либо скачанных новостей (для разметки и оценки фильтра шума).
NEWS_ARCHIVE = PROJECT_ROOT / "data" / "news_archive" / "news_archive.jsonl"


def append_to_archive(items: list) -> int:
    """Дописывает новые новости в архив без дублей (по ссылке или заголовку)."""
    NEWS_ARCHIVE.parent.mkdir(parents=True, exist_ok=True)
    seen = set()
    if NEWS_ARCHIVE.exists():
        for line in NEWS_ARCHIVE.read_text(encoding="utf-8").splitlines():
            try:
                x = json.loads(line)
                seen.add(x.get("link") or x.get("title"))
            except json.JSONDecodeError:
                continue
    added = 0
    with NEWS_ARCHIVE.open("a", encoding="utf-8") as f:
        for it in items:
            d = it.to_dict() if hasattr(it, "to_dict") else dict(it)
            key = d.get("link") or d.get("title")
            if key in seen:
                continue
            seen.add(key)
            f.write(json.dumps(d, ensure_ascii=False) + "\n")
            added += 1
    return added

# Источники RSS. URL проверены — это публичные фиды.
# Если какой-то фид упадёт, парсер просто пропустит его и продолжит.
RSS_FEEDS = {
    # ---- Регуляторы и органы власти (публичная официальная информация) ----
    "cbr_press": {"timeout": 30, "url": "http://www.cbr.ru/rss/RssPress", "tag": "ЦБ РФ", "category": "regulator",
                  "home": "https://www.cbr.ru"},
    "cbr_events": {"timeout": 30, "url": "http://www.cbr.ru/rss/eventrss", "tag": "ЦБ РФ", "category": "regulator",
                   "home": "https://www.cbr.ru"},
    "cbr_news": {"timeout": 30, "url": "http://www.cbr.ru/rss/RssNews", "tag": "ЦБ РФ", "category": "regulator",
                 "home": "https://www.cbr.ru"},
    "government": {"url": "http://government.ru/all/rss/", "alt": ["http://government.ru/news/rss/"],
                   "tag": "Правительство РФ", "category": "regulator", "home": "http://government.ru"},
    "regulation": {"enabled": False, "url": "https://regulation.gov.ru/rss", "alt": ["https://regulation.gov.ru/projects/rss"],
                   "tag": "Проекты НПА (regulation.gov.ru)", "category": "regulator",
                   "home": "https://regulation.gov.ru"},
    "minfin_news": {"enabled": False, "url": "https://minfin.gov.ru/common/rss/", "alt": ["https://minfin.gov.ru/ru/press-center/?rss=Y"],
                    "tag": "Минфин", "category": "regulator", "home": "https://minfin.gov.ru"},
    "economy": {"enabled": False, "url": "https://www.economy.gov.ru/material/news/rss/", "tag": "Минэкономразвития",
                "category": "regulator", "home": "https://www.economy.gov.ru"},
    "minpromtorg": {"enabled": False, "url": "https://minpromtorg.gov.ru/press-centre/news/rss/", "tag": "Минпромторг",
                    "category": "regulator", "home": "https://minpromtorg.gov.ru"},
    "mcx": {"enabled": False, "url": "https://mcx.gov.ru/press-service/news/rss/", "tag": "Минсельхоз", "category": "regulator",
            "home": "https://mcx.gov.ru"},
    "fas": {"enabled": False, "url": "https://fas.gov.ru/news.rss", "tag": "ФАС", "category": "regulator", "home": "https://fas.gov.ru"},
    "rosstat": {"enabled": False, "url": "https://rosstat.gov.ru/folder/313/rss", "tag": "Росстат", "category": "statistics",
                "home": "https://rosstat.gov.ru"},
    # ---- Деловые СМИ: официальные RSS-экспорты ----
    "interfax": {"url": "https://www.interfax.ru/rss.asp", "tag": "Интерфакс", "category": "business",
                 "home": "https://www.interfax.ru"},
    "rbc_news": {"url": "https://rssexport.rbc.ru/rbcnews/news/30/full.rss", "tag": "РБК", "category": "business",
                 "home": "https://www.rbc.ru"},
    "kommersant_economy": {"url": "https://www.kommersant.ru/RSS/section-economics.xml",
                           "alt": ["https://www.kommersant.ru/RSS/news.xml"], "tag": "Коммерсантъ",
                           "category": "business", "home": "https://www.kommersant.ru"},
    "tass": {"url": "https://tass.ru/rss/v2.xml", "tag": "ТАСС", "category": "business", "home": "https://tass.ru"},
    "ria_economy": {"enabled": False, "url": "https://ria.ru/export/rss2/economy/index.xml", "tag": "РИА Новости",
                    "category": "business", "home": "https://ria.ru"},
    "prime": {"url": "https://1prime.ru/export/rss2/index.xml", "tag": "ПРАЙМ", "category": "business",
              "home": "https://1prime.ru"},
    "vedomosti": {"url": "https://www.vedomosti.ru/rss/rubric/economics", "alt": ["https://www.vedomosti.ru/rss/news"],
                  "tag": "Ведомости", "category": "business", "home": "https://www.vedomosti.ru"},
}

# enabled=False — источник не ответил при проверке 24.10.2026 (403/503/таймаут/SSL; часть госсайтов
# недоступна из-за пределов РФ или требует сертификат НУЦ Минцифры). scripts/check_sources.py
# проверяет и их; включить обратно — QLEAP_ENABLED_FEEDS=economy,rosstat,...
DISABLED_FEEDS = set(filter(None, os.environ.get("QLEAP_DISABLED_FEEDS", "").split(",")))
ENABLED_FEEDS = set(filter(None, os.environ.get("QLEAP_ENABLED_FEEDS", "").split(",")))

# Рубрики, не относящиеся к экономике и бизнесу (по адресу статьи) — отсекаем до классификации.
NON_BUSINESS_URL = re.compile(
    r"/(?:sport|proisshestviya|incidents|kultura|culture|obschestvo|society|lifestyle|style|auto/news|"
    r"nauka|science|showbiz|health|travel|realty/news/\d+/podborka)(?:/|$)", re.I)


def feed_enabled(sid: str) -> bool:
    cfg = RSS_FEEDS.get(sid, {})
    if sid in DISABLED_FEEDS:
        return False
    return cfg.get("enabled", True) or sid in ENABLED_FEEDS
UA = "Mozilla/5.0 (compatible; QLeapNewsBot/1.0; +hackathon prototype)"
# Честный User-Agent бота + обычные заголовки; блокировки сайтов не обходим.
HEADERS = {"User-Agent": UA, "Accept": "application/rss+xml, application/xml, text/xml, text/html;q=0.8, */*;q=0.5",
           "Accept-Language": "ru-RU,ru;q=0.9,en;q=0.5"}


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
    tag = feed_config["tag"]
    category = feed_config["category"]
    items: list[NewsItem] = []

    # feedparser сам делает HTTP-запрос без таймаута, поэтому скачиваем requests'ом.
    import requests

    parsed = None
    for url in [feed_config["url"]] + list(feed_config.get("alt", [])):
        try:
            r = requests.get(url, timeout=feed_config.get("timeout", timeout), headers=HEADERS)
            if r.status_code != 200:
                print(f"  [{source_id}] HTTP {r.status_code}: {url}")
                continue
            candidate = feedparser.parse(r.content)
            if candidate.entries:
                parsed = candidate
                break
            print(f"  [{source_id}] пустой фид: {url}")
        except Exception as exc:
            print(f"  [{source_id}] ERROR {url}: {exc}")
    if parsed is None:
        return items

    if parsed.bozo and not parsed.entries:
        print(f"  [{source_id}] Bozo: {parsed.bozo_exception}")
        return items

    for entry in parsed.entries[:30]:  # берём до 30 последних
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
        if len(summary) > 400:
            summary = summary[:400] + "..."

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
        if link and NON_BUSINESS_URL.search(link):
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
    targets = sources or [k for k in RSS_FEEDS if feed_enabled(k)]

    all_items: list[NewsItem] = []
    print(f"\n=== Загрузка RSS из {len(targets)} источников ===\n")
    from concurrent.futures import ThreadPoolExecutor
    known = [sid for sid in targets if sid in RSS_FEEDS]
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(lambda sid: (sid, parse_one_feed(sid, RSS_FEEDS[sid])), known))
    for sid, items in results:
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

    # Общий файл со всеми новостями. Если сеть недоступна — старый кеш не затираем.
    all_path = NEWS_CACHE_DIR / "all_news.json"
    if not all_items:
        print("\n[WARN] Ни один источник не ответил — оставляю прежний кеш")
        return all_items
    all_path.write_text(
        json.dumps([it.to_dict() for it in all_items], ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    added = append_to_archive(all_items)
    print(f"\n[OK] Всего {len(all_items)} новостей. Сохранено: {all_path}; новых в архиве: {added}")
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

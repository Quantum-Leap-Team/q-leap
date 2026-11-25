"""Пополнение архива из настроенных RSS и открытых архивов издателей."""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from urllib.parse import urljoin, urlsplit

import requests
from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.src.news.archive import MOSCOW, local_day, write_backfill
from backend.src.news.rss_parser import FEED_HEALTH, HEADERS, RSS_FEEDS, feed_enabled, parse_one_feed

ARCHIVE_DIR = ROOT / "data" / "news_archive"
VEDOMOSTI_SECTIONS = {"business", "economics", "finance", "investments", "technology", "realty", "management"}
# Рубрики издателя «Экономика», «Бизнес», «Финансы», «Потребление», «Ритейл».
KOMMERSANT_RUBRICS = {"3", "4", "11", "221", "178"}


def archive_time(day: date, clock: str) -> str:
    return datetime.combine(day, time.fromisoformat(clock), MOSCOW).astimezone(timezone.utc).replace(
        tzinfo=None
    ).isoformat()


def web_page(url: str) -> BeautifulSoup:
    response = requests.get(url, timeout=15, headers=HEADERS)
    response.raise_for_status()
    return BeautifulSoup(response.content, "html.parser")


def story(source: str, link: str, title: str, published: str) -> dict:
    config = RSS_FEEDS[source]
    return {
        "source_id": source, "source_tag": config["tag"], "category": config["category"],
        "title": title, "link": link, "summary": "", "published": published,
    }


def interfax_day(day: date):
    home = "https://www.interfax.ru"
    path = f"/news/{day:%Y/%m/%d}/"
    pages = [path]
    for current in pages:
        soup = web_page(home + current)
        rows = soup.select(".an > div[data-id]")
        if not rows:
            raise ValueError("не найдена лента выбранного дня")
        for row in rows:
            headline = row.select_one('a[href^="/business/"] > h3')
            clock = row.find("span", recursive=False)
            if headline and clock:
                href = headline.parent["href"]
                if re.fullmatch(r"/business/\d+", href):
                    yield story("interfax", home + href, headline.get_text(" ", strip=True),
                                archive_time(day, clock.get_text(strip=True)))
        for link in soup.select('a[href*="/page_"]'):
            href = link["href"]
            if re.fullmatch(re.escape(path) + r"page_[1-9]\d*", href) and href not in pages:
                pages.append(href)


def vedomosti_day(day: date):
    home = "https://www.vedomosti.ru"
    soup = web_page(f"{home}/archive/{day:%Y/%m/%d}")
    rows = soup.select("a.archive-articles-list__item[href]")
    if not rows:
        raise ValueError("не найдены публикации выбранного дня")
    for row in rows:
        url = urlsplit(row["href"])
        parts = url.path.split("/")
        if url.netloc or len(parts) < 7 or parts[1] not in VEDOMOSTI_SECTIONS:
            continue
        if f"/{day:%Y/%m/%d}/" not in url.path:
            continue
        title = row.select_one(".article-preview-item__title")
        if title:
            yield story("vedomosti_news", urljoin(home, url.path), title.get_text(" ", strip=True), day.isoformat())


def kommersant_day(day: date):
    home = "https://www.kommersant.ru"
    soup = web_page(f"{home}/archive/publishing/86/day/{day}")
    rows = soup.select(".rubric_lenta article[data-article-docsid]")
    if not rows:
        raise ValueError("не найдена лента выбранного дня")
    for row in rows:
        rubrics = set(row.get("data-article-rubric-ids", "").split(","))
        stamp = row.select_one(".rubric_lenta__item_tag")
        if not stamp or not rubrics.intersection(KOMMERSANT_RUBRICS):
            continue
        day_text, _, clock = stamp.get_text(" ", strip=True).partition(", ")
        if day_text != day.strftime("%d.%m.%Y"):
            continue
        href = f"/doc/{row['data-article-docsid']}"
        yield story("kommersant", home + href, row.get("data-article-title", ""), archive_time(day, clock))


def fetch_history(provider, days: list[date]) -> tuple[list[dict], dict]:
    items = []
    failed = {}
    for day in days:
        try:
            items.extend(provider(day))
        except (requests.RequestException, ValueError) as error:
            failed[day.isoformat()] = str(error)
    return items, {"days_ok": len(days) - len(failed), "items": len(items), "failures": failed}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--end", required=True, type=date.fromisoformat)
    parser.add_argument("--days", type=int, default=30)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.days < 1:
        parser.error("--days должен быть положительным")
    args.output = args.output.resolve()
    if args.output.suffix != ".jsonl" or not args.output.name.startswith("backfill_"):
        parser.error("--output должен называться backfill_*.jsonl")

    days = [args.end - timedelta(days=i) for i in range(args.days)]
    sources = [key for key in RSS_FEEDS if feed_enabled(key)]
    archive_providers = {
        "interfax": interfax_day, "vedomosti_news": vedomosti_day, "kommersant": kommersant_day,
    }
    with ThreadPoolExecutor(max_workers=8) as pool:
        history = {key: pool.submit(fetch_history, provider, days) for key, provider in archive_providers.items()
                   if feed_enabled(key)}
        rss = list(pool.map(lambda key: parse_one_feed(key, RSS_FEEDS[key], max_entries=None), sources))
        rows = [item.to_dict() for feed in rss for item in feed]
        archive_report = {}
        for key, result in history.items():
            items, archive_report[key] = result.result()
            rows.extend(items)
    saved = write_backfill(rows, args.output, days[-1], args.end, archive_dir=ARCHIVE_DIR)
    print(json.dumps({
        "window": [days[-1].isoformat(), args.end.isoformat()], "total": len(saved),
        "by_source": Counter(item["source_id"] for item in saved),
        "by_day": dict(sorted(Counter(local_day(item["published"]).isoformat() for item in saved).items())),
        "rss": FEED_HEALTH, "archives": archive_report,
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()

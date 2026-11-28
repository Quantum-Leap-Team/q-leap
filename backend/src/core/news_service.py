"""
Единый источник событий: RSS-кеш + демо-события + события, введённые
пользователем. Все события проходят через классификатор events.classify,
результат кешируется в памяти по id события.
"""

from __future__ import annotations

import json
import logging
import os
import threading
from collections import OrderedDict
from datetime import datetime, timedelta
from itertools import islice, zip_longest
from pathlib import Path
from typing import Optional

from ..news.archive import archive_key
from .data import DATA_DIR, get_store
from .events import classify, event_id, parse_date
from .periods import set_latest_news, utc_now
from .triage_store import apply_topics

logger = logging.getLogger("qleap.core.news_service")

RSS_CACHE = DATA_DIR / "news_cache" / "all_news.json"
DEMO_EVENTS = DATA_DIR / "demo_news" / "events_demo.json"
# Снимок RSS в репозитории: лента работает «из коробки», даже без доступа к сети.
RSS_SNAPSHOT = DATA_DIR / "news_snapshot" / "all_news_snapshot.json"
# Накопительный архив всех скачанных новостей: лента показывает последние дни, а не одну выгрузку.
RSS_ARCHIVE = DATA_DIR / "news_archive" / "news_archive.jsonl"
MARKET_EVENTS = DATA_DIR / "news_cache" / "market_events.json"
FEED_DAYS = int(os.environ.get("QLEAP_FEED_DAYS", "30"))
FEED_MAX = int(os.environ.get("QLEAP_FEED_MAX", "600"))


def _rss_path() -> Path:
    if RSS_ARCHIVE.exists():
        return RSS_ARCHIVE
    return RSS_CACHE if RSS_CACHE.exists() else RSS_SNAPSHOT


def _rss_paths() -> tuple[Path, ...]:
    return (_rss_path(), *sorted(RSS_ARCHIVE.parent.glob("backfill_*.jsonl")))


def _read_rss_file(path: Path) -> list[dict]:
    rows: list[dict] = []
    if path.suffix == ".jsonl":
        bad = 0
        try:
            lines = path.read_text(encoding="utf-8").splitlines()
        except OSError as exc:
            logger.error("Не удалось прочитать архив новостей %s: %s", path, exc)
            return []
        for line in lines:
            if not line.strip():
                continue
            try:
                obj = json.loads(line)
                if isinstance(obj, dict):
                    rows.append(obj)
                else:
                    bad += 1
            except json.JSONDecodeError:
                bad += 1
        if bad:
            logger.warning("Пропущено повреждённых записей в %s: %d", path, bad)
    else:
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(raw, list):
                rows = [x for x in raw if isinstance(x, dict)]
            else:
                logger.error("Некорректный формат файла новостей %s (ожидался list)", path)
        except (OSError, ValueError) as exc:
            logger.error("Ошибка разбора файла новостей %s: %s", path, exc)
            return []
    return rows


def _published(row: dict) -> str:
    value = row.get("published")
    return value if isinstance(value, str) else ""


def _read_rss(path: Path, *backfills: Path) -> list[dict]:
    primary = _read_rss_file(path)
    rows = primary
    if backfills:
        unique = {archive_key(row): row for row in reversed(primary)}
        for archive in backfills:
            for row in _read_rss_file(archive):
                unique.setdefault(archive_key(row), row)
        rows = list(unique.values())
    dated = sorted(rows, key=_published, reverse=True)
    if dated and dated[0].get("published"):
        newest = str(dated[0]["published"])[:10]
        try:
            cutoff = (datetime.fromisoformat(newest) - timedelta(days=FEED_DAYS)).date().isoformat()
            dated = [x for x in dated if str(x.get("published") or newest)[:10] >= cutoff]
        except ValueError:
            pass
    if len(dated) <= FEED_MAX or not backfills:
        return dated[:FEED_MAX]

    # Половина лимита сохраняет свежую ленту. Остальные места распределяем
    # между днями, чтобы высокая активность одного дня не вытеснила весь месяц.
    recent_count = FEED_MAX // 2
    by_day: dict[str, list[dict]] = {}
    for row in dated[recent_count:]:
        by_day.setdefault(_published(row)[:10], []).append(row)
    round_robin = (row for batch in zip_longest(*by_day.values()) for row in batch if row is not None)
    selected = dated[:recent_count] + list(islice(round_robin, FEED_MAX - recent_count))
    return sorted(selected, key=_published, reverse=True)


MAX_CACHE_EVENTS = max(FEED_MAX + 200, 1000)
MAX_USER_EVENTS = 500
MAX_LIVE_EVENTS = 500

_lock = threading.Lock()
_cache: OrderedDict[str, dict] = OrderedDict()
_user_events: OrderedDict[str, dict] = OrderedDict()
_mtimes: dict[str, int] = {}


def _regions() -> list[str]:
    try:
        df = get_store().profiles
        return sorted({r for r in df["REGION"].dropna().unique().tolist() if isinstance(r, str)})
    except Exception:
        return []


def _load_raw() -> list[dict]:
    items: list[dict] = []
    paths = [path for path in _rss_paths() if path.exists()]
    if paths:
        for x in _read_rss(*paths):
            items.append({"title": x.get("title", ""), "summary": x.get("summary", ""),
                          "source": x.get("source_id", ""), "source_tag": x.get("source_tag", ""),
                          "link": x.get("link", ""), "published": x.get("published"), "kind": "rss"})
    if MARKET_EVENTS.exists():
        try:
            raw_m = json.loads(MARKET_EVENTS.read_text(encoding="utf-8"))
            if isinstance(raw_m, list):
                for x in raw_m:
                    if not isinstance(x, dict) or not x.get("title"):
                        continue
                    items.append({"title": x["title"], "summary": x.get("summary", ""), "source": x.get("source_id", ""),
                                  "source_tag": x.get("source_tag", ""), "link": x.get("link", ""),
                                  "published": x.get("published"), "kind": "market"})
        except (OSError, ValueError) as exc:
            logger.error("Ошибка разбора %s: %s", MARKET_EVENTS, exc)
    if DEMO_EVENTS.exists():
        try:
            raw_d = json.loads(DEMO_EVENTS.read_text(encoding="utf-8"))
            today = utc_now().date()
            latest = max((item["published"] or "" for item in items), default="")
            for x in (raw_d.get("items", []) if isinstance(raw_d, dict) else []):
                if not isinstance(x, dict) or not x.get("title"):
                    continue
                item = {"title": x["title"], "summary": x.get("summary", ""), "source": "demo",
                        "source_tag": "Демо-событие", "link": "", "published": x.get("published"), "kind": "demo"}
                if x.get("recent"):
                    item["published"] = latest or today.isoformat()
                # Only curated demo fixtures can supply a verified scope. RSS and
                # user-entered text are classified through the normal path.
                if notice := x.get("verified_notice"):
                    due = today + timedelta(days=notice["days_until_effective"])
                    item["published"] = latest or today.isoformat()
                    item["summary"] += f" Срок вступления в силу: {due:%d.%m.%Y}."
                    item["verified_notice"] = {
                        "country": notice["country"],
                        "process": notice["process"],
                        "effect": notice.get("effect"),
                        "effective_date": due.isoformat(),
                    }
                items.append(item)
        except (OSError, ValueError) as exc:
            logger.error("Ошибка разбора %s: %s", DEMO_EVENTS, exc)
    return items


def _trust(raw: dict) -> str:
    """Уровень доверия источника: official / agency / media (RSS_FEEDS), market — данные ЦБ и биржи, demo."""
    if raw["kind"] in ("demo", "market"):
        return "demo" if raw["kind"] == "demo" else "official"
    from ..news.rss_parser import RSS_FEEDS
    return RSS_FEEDS.get(raw["source"], {}).get("trust", "media")


def _strict(source: Optional[str]) -> bool:
    from ..news.rss_parser import RSS_FEEDS
    return bool(RSS_FEEDS.get(source or "", {}).get("strict"))


def is_noise(card: dict) -> bool:
    """Правила не нашли ни фактора, ни отрасли: в ленте такое событие опускается вниз."""
    exempt = card.get("trust") == "official" and not _strict(card.get("source"))
    return not exempt and not (card.get("factors") or card.get("sectors") or card.get("okved_prefixes"))


def _source_mtimes() -> dict[str, int]:
    mtimes = {}
    for path in (*_rss_paths(), DEMO_EVENTS, MARKET_EVENTS):
        try:
            mtimes[str(path)] = path.stat().st_mtime_ns
        except FileNotFoundError:
            continue
    return mtimes


SYNTHETIC_KINDS = ("demo", "live")


def all_events(include_demo: bool = True) -> list[dict]:
    events = _all_events()
    return events if include_demo else [e for e in events if e.get("kind") not in SYNTHETIC_KINDS]


def event_counts() -> tuple[int, int]:
    events = all_events()
    return len(events), sum(event.get("kind") not in SYNTHETIC_KINDS for event in events)


def _all_events() -> list[dict]:
    with _lock:
        mtimes = _source_mtimes()
        if not _cache or mtimes != _mtimes:
            regions = _regions()
            _cache.clear()
            for raw in _load_raw():
                card = classify(raw["title"], raw["summary"], source=raw["source"],
                                source_tag=raw["source_tag"], link=raw["link"],
                                published=raw["published"], kind=raw["kind"], regions=regions)
                if notice := raw.get("verified_notice"):
                    card["verified_notice"] = notice
                    card["effective_dates"] = [notice["effective_date"]]
                card["trust"] = _trust(raw)
                if card["trust"] == "official" and not _strict(raw["source"]):  # регулятор не уходит в шум, даже если правила не нашли фактор
                    card["importance"] = max(card["importance"], 0.35)
                _cache[card["id"]] = apply_topics(card)
                _cache.move_to_end(card["id"])
                while len(_cache) > MAX_CACHE_EVENTS:
                    _cache.popitem(last=False)
            _mtimes.clear()
            _mtimes.update(mtimes)
            from .dedup import cluster
            cluster(list(_cache.values()))
            real = [parse_date(c.get("published")) for c in _cache.values() if c.get("kind") in ("rss", "market")]
            set_latest_news(max((d for d in real if d), default=None))
        return list(_cache.values()) + list(_user_events.values()) + list(_live_events.values())


def invalidate() -> None:
    """Пересобрать поток событий при следующем обращении (новые темы модели, обновление RSS)."""
    with _lock:
        _cache.clear()


def recluster() -> int:
    """Перекластеризовать уже загруженные в память события без чтения диска (после досчёта BGE-M3 или вердиктов LLM)."""
    changed = False
    merged = 0
    with _lock:
        if not _cache:
            return 0
        cards = list(_cache.values())
        before = {c["id"]: c.get("duplicate_of") for c in cards}
        from .dedup import cluster
        cluster(cards)
        after = {c["id"]: c.get("duplicate_of") for c in cards}
        changed = before != after
        merged = sum(1 for v in after.values() if v)
    if changed:
        try:
            from .feed import invalidate_portfolio_cache
            invalidate_portfolio_cache()
        except Exception:
            pass
    return merged


def get_event(eid: str) -> Optional[dict]:
    all_events()
    return _cache.get(eid) or _user_events.get(eid) or _live_events.get(eid)


def resolve_effective_date(event_id: str, iso_date: str, *, confirmed: bool) -> bool:
    """Итог LLM-верификации неоднозначной даты (задача #37): confirmed — перенести
    из dates_review в effective_dates (календарь), иначе просто снять с проверки."""
    with _lock:
        card = _cache.get(event_id) or _user_events.get(event_id) or _live_events.get(event_id)
        if not card or iso_date not in (card.get("dates_review") or []):
            return False
        card["dates_review"] = [d for d in card["dates_review"] if d != iso_date]
        if confirmed:
            card["effective_dates"] = sorted(set(card.get("effective_dates") or []) | {iso_date})[:3]
    if confirmed:
        from .feed import invalidate_portfolio_cache
        invalidate_portfolio_cache()
    return True


def event_title(eid: Optional[str]) -> str:
    ev = get_event(eid) if eid else None
    return ev["title"] if ev else ""


def add_user_event(text: str, title: Optional[str] = None) -> dict:
    """Новость по запросу пользователя: текст или ссылка на статью (проверка на новых событиях)."""
    from .article import fetch_article, is_url
    text = (text or "").strip()
    link, source_tag, published = "", "Введено пользователем", None
    if is_url(text):
        art = fetch_article(text)
        link, source_tag, published = art["link"], art["source_tag"], art["published"]
        title, text = title or art["title"], art["text"]
    title = (title or text.split(".")[0])[:200]
    card = classify(title, text if text != title else "", source="user", source_tag=source_tag,
                    link=link, published=published or utc_now().isoformat(timespec="seconds"),
                    kind="user", regions=_regions())
    card["id"] = event_id(title, link or text)
    card["trust"] = "user"
    with _lock:
        _user_events[card["id"]] = card
        _user_events.move_to_end(card["id"])
        while len(_user_events) > MAX_USER_EVENTS:  # память процесса не растёт бесконечно
            _user_events.popitem(last=False)
    return card


def refresh_rss() -> dict:
    """Скачать свежие RSS (официальные фиды, где автоматический сбор разрешён)."""
    from ..news.market_events import fetch_market_events
    from ..news.rss_parser import fetch_all_feeds
    items = fetch_all_feeds()
    try:
        market = fetch_market_events()
    except Exception as exc:
        logger.warning("Рыночные события недоступны: %s", exc)
        market = []
    with _lock:
        _cache.clear()
    total, real = event_counts()
    REFRESH_STATUS.update(last_at=utc_now().isoformat(timespec="seconds"), last_fetched=len(items), last_error=None)
    return {"fetched": len(items), "market_events": len(market), "events": total, "real_events": real}


# ---------------------------------------------------------------------------
# Автоматическое обновление ленты
# ---------------------------------------------------------------------------
REFRESH_STATUS: dict = {"enabled": False, "interval_min": None, "last_at": None,
                        "last_fetched": None, "last_error": None}


_refresh_worker: dict = {"stop": None, "thread": None}


def _refresh_loop(interval_min: float, stop: threading.Event) -> None:
    while not stop.is_set():
        try:
            refresh_rss()
        except Exception:
            logger.exception("Ошибка фонового обновления RSS")
            REFRESH_STATUS.update(last_at=utc_now().isoformat(timespec="seconds"),
                                  last_error="Не удалось обновить RSS")
        stop.wait(interval_min * 60)


def start_auto_refresh() -> None:
    """Фоновое обновление RSS раз в QLEAP_RSS_REFRESH_MIN минут (0 — выключено)."""
    interval = float(os.environ.get("QLEAP_RSS_REFRESH_MIN", "30"))
    if interval <= 0 or REFRESH_STATUS["enabled"]:
        return
    REFRESH_STATUS.update(enabled=True, interval_min=interval)
    stop = threading.Event()
    thread = threading.Thread(target=_refresh_loop, args=(interval, stop), daemon=True, name="rss-refresh")
    _refresh_worker.update(stop=stop, thread=thread)
    thread.start()


def stop_auto_refresh(timeout: float = 5.0) -> bool:
    stop, thread = _refresh_worker["stop"], _refresh_worker["thread"]
    _refresh_worker.update(stop=None, thread=None)
    REFRESH_STATUS.update(enabled=False)
    if stop is None:
        return True
    stop.set()
    thread.join(timeout)
    return not thread.is_alive()


# ---------------------------------------------------------------------------
# Живой поток сценария эксперта: тестовые новости проходят тот же путь, что RSS
# ---------------------------------------------------------------------------
_live_events: OrderedDict[str, dict] = OrderedDict()


def add_live_event(title: str, summary: str, source_tag: str, published: str, session: str) -> dict:
    """Тестовая новость сценария: классификация и склейка повторов как у RSS, пометка «тестовый источник»."""
    from .dedup import find_duplicate
    card = classify(title, summary, source=f"live:{session}", source_tag=source_tag, link="",
                    published=published, kind="live", regions=_regions())
    card["id"] = f"live_{session}_{event_id(title, source_tag + summary)}"
    card.update(trust="media", is_synthetic=True, also_reported_by=[], live_session=session)
    with _lock:
        same_session = [e for e in _live_events.values() if e.get("live_session") == session]
        head = find_duplicate(card, same_session)
        if head:
            card["duplicate_of"] = head["id"]
            head["also_reported_by"].append({"id": card["id"], "source_tag": source_tag, "title": title, "link": ""})
        _live_events[card["id"]] = card
        _live_events.move_to_end(card["id"])
        while len(_live_events) > MAX_LIVE_EVENTS:
            _live_events.popitem(last=False)
    return card


def clear_live_events(session: Optional[str] = None) -> None:
    with _lock:
        for k in [k for k, e in _live_events.items() if session is None or e.get("live_session") == session]:
            _live_events.pop(k)

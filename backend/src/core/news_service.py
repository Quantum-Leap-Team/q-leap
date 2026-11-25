"""
Единый источник событий: RSS-кеш + демо-события + события, введённые
пользователем. Все события проходят через классификатор events.classify,
результат кешируется в памяти по id события.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import threading
from collections import OrderedDict
from contextvars import ContextVar
from datetime import datetime, timedelta
from pathlib import Path
from typing import Optional

from .data import DATA_DIR, get_store
from .events import classify, event_id, parse_date
from .periods import set_latest_news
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


def _read_rss(path: Path) -> list[dict]:
    rows: list[dict] = []
    if path.suffix == ".jsonl":
        bad = 0
        try:
            lines = path.read_text(encoding="utf-8").splitlines()
        except OSError as exc:
            logger.error("Не удалось прочитать архив новостей %s: %s", path, exc)
            return []
        for idx, line in enumerate(lines, 1):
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
    dated = sorted(rows, key=lambda x: x.get("published") or "", reverse=True)
    if dated and dated[0].get("published"):
        newest = str(dated[0]["published"])[:10]
        try:
            cutoff = (datetime.fromisoformat(newest) - timedelta(days=FEED_DAYS)).date().isoformat()
            dated = [x for x in dated if str(x.get("published") or newest)[:10] >= cutoff]
        except ValueError:
            pass
    return dated[:FEED_MAX]


MAX_CACHE_EVENTS = max(FEED_MAX + 200, 1000)
MAX_USER_EVENTS = 500
MAX_LIVE_EVENTS = 500

_lock = threading.Lock()
_cache: OrderedDict[str, dict] = OrderedDict()
_user_events: OrderedDict[str, dict] = OrderedDict()
USER_EVENT_OWNER: ContextVar[Optional[str]] = ContextVar("user_event_owner", default=None)
ALLOW_SYNTHETIC: ContextVar[bool] = ContextVar("allow_synthetic", default=True)


def _private_prefix(owner: str) -> str:
    return "usr_" + hashlib.sha256(owner.encode()).hexdigest()[:12] + "_"


def can_view_event(event_id: str) -> bool:
    if not event_id.startswith("usr_"):
        return True
    owner = USER_EVENT_OWNER.get()
    return owner is not None and event_id.startswith(_private_prefix(owner))
_mtimes: dict[str, float] = {}


def _regions() -> list[str]:
    try:
        df = get_store().profiles
        return sorted({r for r in df["REGION"].dropna().unique().tolist() if isinstance(r, str)})
    except Exception:
        return []


def _load_raw() -> list[dict]:
    items: list[dict] = []
    rss = _rss_path()
    if rss.exists():
        for x in _read_rss(rss):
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
                                  "published": x.get("published"), "kind": "market", "fx": x.get("fx")})
        except (OSError, ValueError) as exc:
            logger.error("Ошибка разбора %s: %s", MARKET_EVENTS, exc)
    if DEMO_EVENTS.exists():
        try:
            raw_d = json.loads(DEMO_EVENTS.read_text(encoding="utf-8"))
            for x in (raw_d.get("items", []) if isinstance(raw_d, dict) else []):
                if not isinstance(x, dict) or not x.get("title"):
                    continue
                items.append({"title": x["title"], "summary": x.get("summary", ""), "source": "demo",
                              "source_tag": "Демо-событие", "link": "", "published": x.get("published"),
                              "kind": "demo"})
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


def _stale() -> bool:
    for p in (_rss_path(), DEMO_EVENTS, MARKET_EVENTS):
        m = p.stat().st_mtime if p.exists() else 0.0
        if _mtimes.get(str(p)) != m:
            return True
    return False


SYNTHETIC_KINDS = ("demo", "live")


def all_events(include_demo: bool = True) -> list[dict]:
    events = _all_events()
    return events if include_demo else [e for e in events if e.get("kind") not in SYNTHETIC_KINDS]


def _all_events() -> list[dict]:
    with _lock:
        if not _cache or _stale():
            regions = _regions()
            _cache.clear()
            for raw in _load_raw():
                card = classify(raw["title"], raw["summary"], source=raw["source"],
                                source_tag=raw["source_tag"], link=raw["link"],
                                published=raw["published"], kind=raw["kind"], regions=regions)
                card["trust"] = _trust(raw)
                if raw.get("fx"):
                    card["fx"] = raw["fx"]
                if card["trust"] == "official" and not _strict(raw["source"]):  # регулятор не уходит в шум, даже если правила не нашли фактор
                    card["importance"] = max(card["importance"], 0.35)
                _cache[card["id"]] = apply_topics(card)
                _cache.move_to_end(card["id"])
                while len(_cache) > MAX_CACHE_EVENTS:
                    _cache.popitem(last=False)
            for p in (_rss_path(), DEMO_EVENTS, MARKET_EVENTS):
                _mtimes[str(p)] = p.stat().st_mtime if p.exists() else 0.0
            from .dedup import cluster
            cluster(list(_cache.values()))
            real = [parse_date(c.get("published")) for c in _cache.values() if c.get("kind") in ("rss", "market")]
            set_latest_news(max((d for d in real if d), default=None))
        return list(_cache.values()) + list(_live_events.values())


def invalidate() -> None:
    """Пересобрать поток событий при следующем обращении (новые темы модели, обновление RSS)."""
    with _lock:
        _cache.clear()


def get_event(eid: str) -> Optional[dict]:
    all_events()
    if not can_view_event(eid):
        return None
    card = _cache.get(eid) or _user_events.get(eid) or _live_events.get(eid)
    if card and card.get("kind") in SYNTHETIC_KINDS and not ALLOW_SYNTHETIC.get():
        return None
    return card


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
                    link=link, published=published or datetime.now().isoformat(timespec="seconds"),
                    kind="user", regions=_regions())
    owner = USER_EVENT_OWNER.get()
    card["id"] = event_id(title, link or text)
    if owner:
        card["id"] = _private_prefix(owner) + card["id"]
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
    all_events()
    REFRESH_STATUS.update(last_at=datetime.now().isoformat(timespec="seconds"), last_fetched=len(items), last_error=None)
    return {"fetched": len(items), "market_events": len(market)}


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
        except Exception as exc:
            logger.exception("Ошибка фонового обновления RSS")
            REFRESH_STATUS.update(last_at=datetime.now().isoformat(timespec="seconds"),
                                  last_error=str(exc)[:200])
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

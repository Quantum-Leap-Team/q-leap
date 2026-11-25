"""
Сборщик внешних новостей из открытых RSS-источников.

Источники подобраны по принципу:
  - Парсинг RSS явно разрешён (в отличие от скрейпинга HTML-страниц СМИ).
  - Бесплатно и без API-ключей.
  - Релевантно для бизнес-сценариев клиентов Альфа-Бизнеса.

Источники (RSS_FEEDS ниже, новый источник — одна строка): регуляторы и органы власти, информагентства,
деловые СМИ и отраслевые рубрики под отрасли клиентов; у каждого — уровень доверия trust.

Кеш:
  data/news_cache/feed_<source>.json — последние N новостей по каждому источнику;
  data/news_cache/feed_health.json — итог последнего опроса каждого фида (для страницы «Источники»).

Соблюдение правил (по ответу организаторов msg 8053 от 21.10 16:08):
  "Вы можете самостоятельно выбирать источники. Главное — соблюдать правила
   самих ресурсов. Если автоматический сбор запрещён, лучше выбрать другой источник."
Мы используем только официальные RSS-фиды, где парсинг разрешён.
"""

from __future__ import annotations

import json
import logging
import os
import re
import time
from dataclasses import asdict, dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Optional
from urllib.parse import urlsplit

import feedparser
import requests

from ..repositories.file_store import atomic_write_json

logger = logging.getLogger("qleap.news.rss_parser")

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent.parent
NEWS_CACHE_DIR = PROJECT_ROOT / "data" / "news_cache"
# Накопительный архив всех когда-либо скачанных новостей (для разметки и оценки фильтра шума).
NEWS_ARCHIVE = PROJECT_ROOT / "data" / "news_archive" / "news_archive.jsonl"
# Итог последнего опроса по каждому фиду: время, ответ, сколько пришло и сколько отсеяно не по теме.
FEED_HEALTH_FILE = NEWS_CACHE_DIR / "feed_health.json"
FEED_HEALTH: dict[str, dict] = {}


def load_feed_health() -> dict[str, dict]:
    try:
        data = json.loads(FEED_HEALTH_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as exc:
        logger.warning("Повреждён файл статуса фидов %s: %s", FEED_HEALTH_FILE, exc)
        return {}


def append_to_archive(items: list) -> int:
    """Дописывает новые новости в архив без дублей (по ссылке или заголовку).

    Ошибки записи (OSError) НЕ подавляются, чтобы сбой диска/прав был явно виден вызывающей стороне.
    """
    NEWS_ARCHIVE.parent.mkdir(parents=True, exist_ok=True)
    seen: set[str] = set()
    corrupt_lines = 0
    if NEWS_ARCHIVE.exists():
        for line in NEWS_ARCHIVE.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            try:
                x = json.loads(line)
                if isinstance(x, dict):
                    key = x.get("link") or x.get("title")
                    if key:
                        seen.add(key)
                else:
                    corrupt_lines += 1
            except json.JSONDecodeError:
                corrupt_lines += 1
                continue
    if corrupt_lines:
        logger.warning("Пропущено повреждённых строк при чтении %s: %d", NEWS_ARCHIVE, corrupt_lines)

    added = 0
    try:
        with NEWS_ARCHIVE.open("a", encoding="utf-8") as f:
            for it in items:
                d = it.to_dict() if hasattr(it, "to_dict") else dict(it)
                key = d.get("link") or d.get("title")
                if key in seen:
                    continue
                if key:
                    seen.add(key)
                f.write(json.dumps(d, ensure_ascii=False) + "\n")
                added += 1
            f.flush()
            os.fsync(f.fileno())
    except OSError:
        logger.exception("Ошибка записи архива новостей %s", NEWS_ARCHIVE)
        raise
    return added

# Источники RSS: только публичные фиды. Если фид не ответит, парсер пропустит его и продолжит.
# trust — уровень доверия, показывается в интерфейсе и влияет на обработку:
#   official — регулятор и органы власти: событие не уходит в шум, даже если правила не нашли фактор;
#   agency   — информагентства: быстро и фактологично;
#   media    — деловые и отраслевые СМИ: контекст, мнения, прогнозы.
# tag — подпись на карточке (бренд), title — точное название фида на странице «Источники».
def _feed(url, tag, trust, title=None, category="business", home=None, **kw):
    return {"url": url, "tag": tag, "title": title or tag, "trust": trust, "category": category,
            "home": home, **kw}


_VED = "https://www.vedomosti.ru"
_KOM = "https://www.kommersant.ru"
RSS_FEEDS = {
    # ---- Регуляторы и органы власти ----
    "cbr_press": _feed("http://www.cbr.ru/rss/RssPress", "ЦБ РФ", "official", "Банк России — пресс-релизы",
                       "regulator", "https://www.cbr.ru", timeout=30),
    "cbr_events": _feed("http://www.cbr.ru/rss/eventrss", "ЦБ РФ", "official", "Банк России — события",
                        "regulator", "https://www.cbr.ru", timeout=30),
    "cbr_news": _feed("http://www.cbr.ru/rss/RssNews", "ЦБ РФ", "official", "Банк России — новости",
                      "regulator", "https://www.cbr.ru", timeout=30),
    "government": _feed("http://government.ru/all/rss/", "Правительство РФ", "official", "Правительство России",
                        "regulator", "http://government.ru", alt=["http://government.ru/news/rss/"]),
    "kremlin": _feed("http://kremlin.ru/events/all/feed", "Президент России", "official", "Президент России — события",
                     "regulator", "http://kremlin.ru", strict=True),
    "regulation": _feed("https://regulation.gov.ru/api/public/rss", "Проекты НПА", "official",
                        "Проекты НПА (regulation.gov.ru)", "regulator", "https://regulation.gov.ru", strict=True, npa=True),
    # Прямые домены части ведомств закрыты для зарубежных IP (403/503/DNS/SSL НУЦ Минцифры);
    # в РФ сработает прямой RSS, а при недоступности — официальная ведомственная лента government.ru.
    "minfin_news": _feed("https://minfin.gov.ru/common/rss/", "Минфин", "official", category="regulator",
                         home="https://minfin.gov.ru",
                         alt=["https://minfin.gov.ru/ru/press-center/?rss=Y",
                              "http://government.ru/department/69/events/rss/"]),
    "economy": _feed("https://www.economy.gov.ru/material/news/rss/", "Минэкономразвития", "official",
                     category="regulator", home="https://www.economy.gov.ru",
                     alt=["http://government.ru/department/79/events/rss/"]),
    "minpromtorg": _feed("https://minpromtorg.gov.ru/press-centre/news/rss/", "Минпромторг", "official",
                         category="regulator", home="https://minpromtorg.gov.ru",
                         alt=["http://government.ru/department/54/events/rss/"]),
    # На mcx.gov.ru нет открытого RSS (/press-service/news/rss/ — 404, /bitrix/ запрещён в robots.txt);
    # берём официальную ленту Минсельхоза на портале Правительства РФ.
    "mcx": _feed("http://government.ru/department/59/events/rss/", "Минсельхоз", "official", category="regulator",
                 home="https://mcx.gov.ru"),
    "fas": _feed("https://fas.gov.ru/news.rss", "ФАС", "official", category="regulator", home="https://fas.gov.ru",
                 alt=["http://government.ru/department/89/events/rss/"]),
    "rosstat": _feed("https://rosstat.gov.ru/folder/313/rss", "Росстат", "official", category="statistics",
                     home="https://rosstat.gov.ru",
                     alt=["http://government.ru/department/456/events/rss/"]),
    # ---- Информагентства ----
    "interfax": _feed("https://www.interfax.ru/rss.asp", "Интерфакс", "agency", home="https://www.interfax.ru"),
    "tass": _feed("https://tass.ru/rss/v2.xml", "ТАСС", "agency", home="https://tass.ru"),
    "ria": _feed("https://ria.ru/export/rss2/archive/index.xml", "РИА Новости", "agency", home="https://ria.ru",
                 alt=["https://ria.ru/export/rss2/economy/index.xml"]),
    "prime": _feed("https://1prime.ru/export/rss2/index.xml", "ПРАЙМ", "agency", home="https://1prime.ru"),
    # ---- Деловые СМИ ----
    "rbc_news": _feed("https://rssexport.rbc.ru/rbcnews/news/30/full.rss", "РБК", "media", home="https://www.rbc.ru"),
    "kommersant_economy": _feed(f"{_KOM}/RSS/section-economics.xml", "Коммерсантъ", "media", "Коммерсантъ — экономика",
                                home=_KOM),
    "kommersant_business": _feed(f"{_KOM}/RSS/section-business.xml", "Коммерсантъ", "media", "Коммерсантъ — бизнес",
                                 home=_KOM),
    "kommersant_finance": _feed(f"{_KOM}/RSS/section-finance.xml", "Коммерсантъ", "media", "Коммерсантъ — финансы",
                                home=_KOM),
    "kommersant": _feed(f"{_KOM}/RSS/news.xml", "Коммерсантъ", "media", "Коммерсантъ — главное", home=_KOM),
    "vedomosti": _feed(f"{_VED}/rss/rubric/economics", "Ведомости", "media", "Ведомости — экономика", home=_VED),
    "vedomosti_news": _feed(f"{_VED}/rss/news", "Ведомости", "media", "Ведомости — главное", home=_VED),
    "lenta_economics": _feed("https://lenta.ru/rss/news/economics", "Лента.ру", "media", "Лента.ру — экономика",
                             home="https://lenta.ru"),
    "rg": _feed("https://rg.ru/xml/index.xml", "Российская газета", "media", home="https://rg.ru"),
    "pnp": _feed("https://www.pnp.ru/rss/index.xml", "Парламентская газета", "media", "Парламентская газета — законы",
                 home="https://www.pnp.ru"),
    "banki": _feed("https://www.banki.ru/xml/news.rss", "Банки.ру", "media", "Банки.ру — новости",
                   home="https://www.banki.ru"),
    "frank": _feed("https://frankmedia.ru/feed", "Frank Media", "media", "Frank Media — банки и финансы",
                   home="https://frankmedia.ru"),
    # ---- Отраслевые: под отрасли клиентов (недвижимость, ритейл, промышленность, ТЭК, логистика, агро, ИТ, стройка) ----
    "vedomosti_realty": _feed(f"{_VED}/rss/rubric/realty", "Ведомости", "media", "Ведомости — недвижимость", home=_VED),
    "vedomosti_retail": _feed(f"{_VED}/rss/rubric/business/retail", "Ведомости", "media",
                              "Ведомости — потребительский рынок", home=_VED),
    "vedomosti_industry": _feed(f"{_VED}/rss/rubric/business/industry", "Ведомости", "media",
                                "Ведомости — промышленность", home=_VED),
    "vedomosti_energy": _feed(f"{_VED}/rss/rubric/business/energy", "Ведомости", "media", "Ведомости — ТЭК", home=_VED),
    "vedomosti_transport": _feed(f"{_VED}/rss/rubric/business/transport", "Ведомости", "media",
                                 "Ведомости — транспорт и логистика", home=_VED),
    "vedomosti_agro": _feed(f"{_VED}/rss/rubric/business/agriculture", "Ведомости", "media", "Ведомости — агробизнес",
                            home=_VED),
    "cnews": _feed("https://www.cnews.ru/inc/rss/news.xml", "CNews", "media", "CNews — ИТ-рынок",
                   home="https://www.cnews.ru",
                   alt=["https://www.cnews.ru/inc/rss/news_line.xml"]),
    "stroygaz": _feed("https://www.stroygaz.ru/rss/", "Строительная газета", "media", home="https://www.stroygaz.ru"),
    # ---- Мировые (англоязычные): для ВЭД — Китай и ОАЭ. Выключены: правила классификатора русскоязычные,
    # включать вместе с LLM-переводом заголовка (QLEAP_ENABLED_FEEDS=scmp_economy,...) ----
    "scmp_economy": _feed("https://www.scmp.com/rss/12/feed", "SCMP", "media", "South China Morning Post — мировая экономика",
                          home="https://www.scmp.com", lang="en", enabled=False, off_reason="англоязычный"),
    "scmp_china_economy": _feed("https://www.scmp.com/rss/318421/feed", "SCMP", "media",
                                "South China Morning Post — экономика Китая", home="https://www.scmp.com", lang="en",
                                enabled=False, off_reason="англоязычный"),
    "thenational_business": _feed("https://www.thenationalnews.com/arc/outboundfeeds/rss/category/business/?outputType=xml",
                                  "The National", "media", "The National (ОАЭ) — бизнес",
                                  home="https://www.thenationalnews.com", lang="en", enabled=False,
                                  off_reason="англоязычный"),
}

# enabled=False — источники, отключённые по умолчанию (сейчас англоязычные ленты для ВЭД).
# scripts/check_sources.py проверяет и их; включить/отключить — QLEAP_ENABLED_FEEDS / QLEAP_DISABLED_FEEDS.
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
HEADERS = {"User-Agent": UA, "Accept": "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.5",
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


def _parse_feed(raw: bytes):
    """Разбор ленты. Некоторые сайты отдают её оборванной (без закрывающих тегов): тогда берём целые <item> до обрыва."""
    parsed = feedparser.parse(raw)
    end = raw.rfind(b"</item>")
    if not parsed.bozo or end < 0:
        return parsed
    cut = feedparser.parse(raw[:end + 7] + b"</channel></rss>")
    return cut if cut.entries else parsed


_MONTHS = {m: i for i, m in enumerate(("january", "february", "march", "april", "may", "june", "july", "august",
                                       "september", "october", "november", "december"), 1)}
_NPA_DATE = re.compile(r"Дата создания:\s*(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})")
_NPA_DROP = re.compile(r"^\s*(?:ID проекта|Разработчик):.*$", re.M)


def _npa_entry(title: str, summary: str, published: Optional[str]) -> tuple[str, str, Optional[str]]:
    m = _NPA_DATE.search(summary)
    if not published and m and m.group(2).lower() in _MONTHS:
        published = datetime(int(m.group(3)), _MONTHS[m.group(2).lower()], int(m.group(1))).isoformat()
    summary = _NPA_DROP.sub("", _NPA_DATE.sub("", summary))
    return " ".join(title.split()), " ".join(summary.split()), published


def _download_feed(url: str, timeout: int) -> requests.Response:
    try:
        response = requests.get(url, timeout=timeout, headers=HEADERS)
    except requests.exceptions.SSLError:
        raise
    except (requests.ConnectionError, requests.Timeout):
        pass
    else:
        if response.status_code < 500 or response.headers.get("Retry-After"):
            return response
    time.sleep(1)
    return requests.get(url, timeout=timeout, headers=HEADERS)


def parse_one_feed(
    source_id: str, feed_config: dict, timeout: int = 15, *, max_entries: int | None = 30
) -> list[NewsItem]:
    """Скачивает и парсит один RSS-фид. Возвращает список NewsItem."""
    tag = feed_config["tag"]
    category = feed_config["category"]
    items: list[NewsItem] = []

    parsed, error = None, None
    stop_hosts: set[str | None] = set()
    t0 = time.time()
    health = {"polled_at": datetime.now().isoformat(timespec="seconds"), "ok": False}
    for url in [feed_config["url"]] + list(feed_config.get("alt", [])):
        host = urlsplit(url).hostname
        if host in stop_hosts:
            continue
        try:
            r = _download_feed(url, feed_config.get("timeout", timeout))
            if r.status_code != 200:
                error = f"HTTP {r.status_code}"
                if r.status_code in (401, 403, 429) or (r.status_code == 503 and r.headers.get("Retry-After")):
                    stop_hosts.add(host)
                print(f"  [{source_id}] {error}: {url}")
                continue
            candidate = _parse_feed(r.content)
            if candidate.entries:
                parsed = candidate
                health["fallback"] = url != feed_config["url"]
                break
            error = "пустой фид"
            print(f"  [{source_id}] пустой фид: {url}")
        except Exception as exc:
            name = type(exc).__name__
            error = "таймаут" if "Timeout" in name else "ошибка SSL" if "SSL" in name else "нет соединения"
            print(f"  [{source_id}] ERROR {url}: {exc}")
    health["ms"] = int((time.time() - t0) * 1000)
    FEED_HEALTH[source_id] = health
    if parsed is None:
        health["error"] = error or "нет ответа"
        return items

    if parsed.bozo and not parsed.entries:
        health["error"] = f"ошибка XML: {parsed.bozo_exception}"
        logger.warning("[%s] Bozo XML error: %s", source_id, parsed.bozo_exception)
        return items

    offtopic = 0
    parse_errors = 0
    for entry in parsed.entries[:max_entries]:
        try:
            title = str(entry.get("title") or "").strip()
            link = str(entry.get("link") or "").strip()
            summary = str(entry.get("summary") or entry.get("description") or "").strip()
            # лид пустой или короче полного текста из ленты (content:encoded, полный текст РБК) — берём начало полного текста
            full = next((c.get("value") for c in entry.get("content") or [] if isinstance(c, dict) and c.get("value")), "") or str(entry.get("rbc_news_full-text") or "")
            if full and len(summary) < 80:
                summary = str(full).strip()
            # Убираем HTML из summary (feedparser не всегда это делает).
            if summary and "<" in summary:
                from bs4 import BeautifulSoup

                summary = BeautifulSoup(summary, "html.parser").get_text(separator=" ").strip()
            # Ограничиваем длину summary — для RAG-поиска длинные не нужны.
            if len(summary) > 400:
                summary = summary[:400] + "..."

            published = None
            if entry.get("published_parsed"):
                try:
                    published = datetime(*entry.published_parsed[:6]).isoformat()
                except (TypeError, ValueError) as exc:
                    logger.debug("[%s] Некорректная дата published_parsed: %s", source_id, exc)
            elif entry.get("published"):
                published = str(entry["published"])
            if feed_config.get("npa"):
                title, summary, published = _npa_entry(title, summary, published)

            if not title:
                continue
            if link and NON_BUSINESS_URL.search(link):
                offtopic += 1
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
        except Exception as exc:
            parse_errors += 1
            logger.warning("[%s] Ошибка разбора записи RSS: %s", source_id, exc)
            continue

    health.update(ok=True, received=len(items) + offtopic, offtopic=offtopic, parse_errors=parse_errors)
    health["last_success_at"] = health["polled_at"]
    health["latest_published"] = max(
        (item.published for item in items if item.published and re.match(r"^\d{4}-\d{2}-\d{2}", item.published)),
        default=None,
    )
    print(f"  [{source_id}] OK: {len(items)} новостей" + (f" (ошибок разбора: {parse_errors})" if parse_errors else ""))
    return items


def fetch_all_feeds(sources: Optional[list[str]] = None) -> list[NewsItem]:
    """Скачивает все фиды (или подмножество). Ошибки записи на диск не подавляются."""
    NEWS_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    targets = sources or [k for k in RSS_FEEDS if feed_enabled(k)]

    all_items: list[NewsItem] = []
    cache_rows: list[dict] = []
    previous_cache: Optional[list[dict]] = None
    previous_health = load_feed_health()
    FEED_HEALTH.clear()
    print(f"\n=== Загрузка RSS из {len(targets)} источников ===\n")
    from concurrent.futures import ThreadPoolExecutor
    known = [sid for sid in targets if sid in RSS_FEEDS]
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(lambda sid: (sid, parse_one_feed(sid, RSS_FEEDS[sid])), known))
    for sid, items in results:
        all_items.extend(items)
        status = FEED_HEALTH[sid]
        previous = previous_health.get(sid)
        if not status["ok"] and isinstance(previous, dict):
            status["last_success_at"] = previous.get("last_success_at") or (
                previous.get("polled_at") if previous.get("ok") else None
            )
            status["latest_published"] = previous.get("latest_published")
        cache_path = NEWS_CACHE_DIR / f"feed_{sid}.json"
        if items:
            fresh = [it.to_dict() for it in items]
            atomic_write_json(cache_path, fresh, indent=2)
            cache_rows.extend(fresh)
        elif not status["ok"]:
            retained = [row for row in _read_cached_news(cache_path) if row.get("source_id") == sid]
            if not retained:
                if previous_cache is None:
                    previous_cache = load_cached_news()
                retained = [row for row in previous_cache if row.get("source_id") == sid]
            cache_rows.extend(retained)

    atomic_write_json(FEED_HEALTH_FILE, {**previous_health, **FEED_HEALTH}, indent=1)
    # Общий файл со всеми новостями. Если сеть недоступна — старый кеш не затираем.
    all_path = NEWS_CACHE_DIR / "all_news.json"
    if not all_items:
        print("\n[WARN] Ни один источник не ответил — оставляю прежний кеш")
        return all_items
    atomic_write_json(all_path, cache_rows, indent=2)
    added = append_to_archive(all_items)
    print(f"\n[OK] Всего {len(all_items)} новостей. Сохранено: {all_path}; новых в архиве: {added}")
    return all_items


def load_cached_news() -> list[dict]:
    """Загружает все новости из кеша с обработкой ошибок разбора JSON."""
    return _read_cached_news(NEWS_CACHE_DIR / "all_news.json")


def _read_cached_news(path: Path) -> list[dict]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, list):
            logger.error("Некорректная структура кеша новостей %s (ожидался list)", path)
            return []
        return [x for x in data if isinstance(x, dict)]
    except FileNotFoundError:
        return []
    except (OSError, ValueError) as exc:
        logger.error("Не удалось прочитать кеш новостей %s: %s", path, exc)
        return []

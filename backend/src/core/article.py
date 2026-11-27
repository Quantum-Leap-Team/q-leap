"""
Загрузка новости по ссылке.

  * fetch_article — заголовок, лид и первые абзацы (новость, вставленная пользователем);
  * fetch_full_text — полный текст статьи для выжимки LLM (agent/article_summary.py).

Правила безопасности и этики:
  * Защита от SSRF (_safe_host) выполняется ДО любого сетевого вызова, включая robots.txt
    и каждый шаг перенаправления (allow_redirects=False).
  * Учитываем robots.txt сайта (ограниченный потокобезопасный LRU-кеш на 256 доменов).
  * Полный текст используется для анализа в памяти и не сохраняется целиком.
"""

from __future__ import annotations

import ipaddress
import logging
import re
import socket
import threading
from collections import OrderedDict
from dataclasses import dataclass
from urllib.robotparser import RobotFileParser
from urllib.parse import urljoin, urlparse

import requests

logger = logging.getLogger("qleap.core.article")

MAX_CHARS = 1500
_MAX_RESPONSE_BYTES = 2_000_000
_MAX_ROBOTS_CACHE = 256
_ROBOTS: OrderedDict[str, RobotFileParser] = OrderedDict()
_ROBOTS_LOCK = threading.Lock()


def is_url(text: str) -> bool:
    try:
        _parse_url(text)
    except ValueError:
        return False
    return True


def _parse_url(url: str):
    url = (url or "").strip()
    if any(c.isspace() or ord(c) < 32 for c in url) or "\\" in url:
        raise ValueError("Некорректный адрес сайта")
    try:
        parsed = urlparse(url)
        port = parsed.port
    except ValueError as exc:
        raise ValueError("Некорректный адрес сайта") from exc
    if parsed.scheme not in ("http", "https"):
        raise ValueError("Поддерживаются только ссылки http/https")
    if not parsed.hostname or parsed.username is not None or port == 0 or "%" in parsed.hostname:
        raise ValueError("Некорректный адрес сайта")
    return parsed


def _safe_host(url: str) -> None:
    """Защита от SSRF: запрещаем локальные и внутренние адреса, а также небезопасные схемы."""
    host = _parse_url(url).hostname
    try:
        for info in socket.getaddrinfo(host, None):
            ip = ipaddress.ip_address(info[4][0])
            if getattr(ip, "ipv4_mapped", None):
                ip = ip.ipv4_mapped
            if (
                ip.is_private
                or ip.is_loopback
                or ip.is_link_local
                or ip.is_reserved
                or ip.is_multicast
                or ip.is_unspecified
            ):
                raise ValueError("Ссылка ведёт на внутренний адрес — загрузка запрещена")
    except (OSError, UnicodeError) as exc:
        logger.debug("Не удалось разрешить адрес %s", host, exc_info=True)
        raise ValueError("Не удалось определить сетевой адрес сайта") from exc


@dataclass(frozen=True)
class _Downloaded:
    status_code: int
    content_type: str
    content: bytes
    url: str


class _ManualRedirectSession(requests.Session):
    def get_redirect_target(self, response: requests.Response) -> None:
        # requests otherwise reads the redirect body while preparing Response.next,
        # even with allow_redirects=False and stream=True.
        return None


def _safe_get(url: str, *, timeout: float, headers: dict[str, str], max_redirects: int = 5,
              check_robots: bool = False, max_bytes: int = _MAX_RESPONSE_BYTES) -> _Downloaded:
    """HTTP GET с проверкой SSRF на каждом шаге перенаправления."""
    current = (url or "").strip()
    for _ in range(max_redirects + 1):
        _safe_host(current)
        if check_robots and not robots_allowed(current):
            raise ValueError("robots.txt сайта запрещает автоматическую загрузку этой страницы")
        try:
            with _ManualRedirectSession() as session, session.get(
                    current, timeout=timeout, allow_redirects=False, headers=headers, stream=True) as r:
                if r.status_code in (301, 302, 303, 307, 308) and r.headers.get("location"):
                    current = urljoin(current, r.headers["location"])
                    continue
                content = bytearray()
                if r.status_code == 200:
                    for chunk in r.iter_content(chunk_size=32_768):
                        content.extend(chunk[:max_bytes - len(content)])
                        if len(content) >= max_bytes:
                            break
                return _Downloaded(r.status_code, r.headers.get("content-type", "html"), bytes(content), current)
        except (requests.RequestException, OSError) as exc:
            logger.debug("Ошибка загрузки с %s", _parse_url(current).hostname, exc_info=True)
            raise ValueError("Не удалось загрузить страницу сайта") from exc
    raise ValueError("Слишком много перенаправлений")


def robots_allowed(url: str, ua: str = "QLeapNewsBot") -> bool:
    """Проверка robots.txt с защитой от SSRF и ограниченным LRU-кешем."""
    parts = _parse_url(url)
    site = f"{parts.scheme}://{parts.netloc}"

    with _ROBOTS_LOCK:
        cached = _ROBOTS.get(site)
        if cached is not None:
            _ROBOTS.move_to_end(site)
            return cached.can_fetch(ua, url)

    rp = RobotFileParser()
    r = _safe_get(f"{site}/robots.txt", timeout=1.5, headers={"User-Agent": ua}, max_redirects=3, max_bytes=512_000)
    if r.status_code == 200:
        rp.parse(r.content.decode("utf-8-sig", errors="replace").splitlines())
    elif r.status_code in (404, 410):
        rp.allow_all = True
    elif r.status_code in (401, 403):
        rp.disallow_all = True
    else:
        raise ValueError("Не удалось проверить правила автоматической загрузки сайта")

    with _ROBOTS_LOCK:
        _ROBOTS[site] = rp
        _ROBOTS.move_to_end(site)
        while len(_ROBOTS) > _MAX_ROBOTS_CACHE:
            _ROBOTS.popitem(last=False)

    return rp.can_fetch(ua, url)


def fetch_full_text(url: str, max_chars: int = 12000, timeout: float = 3.5) -> dict:
    """Полный текст статьи для анализа. Бросает ValueError, если загрузка запрещена или невозможна."""
    return fetch_article(url, timeout=timeout, max_chars=max_chars, check_robots=True)


def fetch_article(url: str, timeout: float = 15, max_chars: int = MAX_CHARS, *, check_robots: bool = True) -> dict:
    from bs4 import BeautifulSoup

    url = (url or "").strip()
    _parse_url(url)
    headers = {
        "User-Agent": "Mozilla/5.0 (compatible; QLeapNewsBot/1.0; +hackathon prototype)",
        "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
        "Accept-Language": "ru-RU,ru;q=0.9",
    }
    r = _safe_get(url, timeout=timeout, headers=headers, max_redirects=5, check_robots=check_robots)
    if r.status_code != 200:
        raise ValueError(f"Сайт ответил кодом {r.status_code}")
    if "html" not in r.content_type.lower():
        raise ValueError("По ссылке не HTML-страница")
    try:
        soup = BeautifulSoup(r.content, "html.parser")
    except Exception as exc:
        logger.exception("Ошибка разбора HTML для %s", _parse_url(url).hostname)
        raise ValueError("Не удалось разобрать HTML-страницу") from exc

    def meta(*names: str) -> str:
        for n in names:
            tag = soup.find("meta", attrs={"property": n}) or soup.find("meta", attrs={"name": n})
            if tag and tag.get("content"):
                return tag["content"].strip()
        return ""

    title = meta("og:title", "twitter:title") or (
        soup.title.string.strip() if soup.title and soup.title.string else ""
    )
    lead = meta("og:description", "description", "twitter:description")
    for t in soup(["script", "style", "nav", "header", "footer", "aside", "form"]):
        t.decompose()
    root = soup.find("article") or soup.find("main") or soup.body or soup
    paras = [p.get_text(" ", strip=True) for p in root.find_all("p")]
    paras = [p for p in paras if len(p) > 60]
    if sum(len(p) for p in paras) < 800:
        # Упрощённая «читабельность»: блок с наибольшим объёмом текста абзацев/строк.
        best, best_len = None, 0
        for el in soup.find_all(["div", "section"]):
            ps = [p.get_text(" ", strip=True) for p in el.find_all(["p", "span"], recursive=False)]
            txt_len = sum(len(p) for p in ps if len(p) > 60)
            if txt_len > best_len:
                best, best_len = el, txt_len
        if best is not None and best_len > sum(len(p) for p in paras):
            paras = [p.get_text(" ", strip=True) for p in best.find_all(["p", "span"], recursive=False)]
            paras = [p for p in paras if len(p) > 60]
    body = " ".join([lead] + paras)
    body = re.sub(r"\s+", " ", body).strip()[:max_chars]
    if not title and not body:
        raise ValueError("Не удалось извлечь текст новости со страницы")
    published = meta("article:published_time", "pubdate", "date")
    host = urlparse(r.url).hostname or ""
    return {
        "title": title[:300],
        "text": body,
        "link": r.url,
        "published": published[:19] or None,
        "source_tag": host.removeprefix("www."),
    }

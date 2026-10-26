"""
Загрузка новости по ссылке.

  * fetch_article — заголовок, лид и первые абзацы (новость, вставленная пользователем);
  * fetch_full_text — полный текст статьи для выжимки LLM (agent/article_summary.py).

Правила: учитываем robots.txt сайта, загружаем только по запросу (при открытии
разбора), полный текст используется для анализа в памяти и не сохраняется и не
показывается пользователю целиком — только выжимка и ссылка на первоисточник.
"""

from __future__ import annotations

import ipaddress
import re
import socket
from urllib.parse import urlparse

URL_RE = re.compile(r"^https?://\S+$", re.IGNORECASE)
MAX_CHARS = 1500


def is_url(text: str) -> bool:
    return bool(URL_RE.match((text or "").strip()))


def _safe_host(url: str) -> None:
    """Защита от SSRF: запрещаем локальные и внутренние адреса."""
    host = urlparse(url).hostname or ""
    try:
        for info in socket.getaddrinfo(host, None):
            ip = ipaddress.ip_address(info[4][0])
            if getattr(ip, "ipv4_mapped", None):
                ip = ip.ipv4_mapped
            if (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved
                    or ip.is_multicast or ip.is_unspecified):
                raise ValueError("Ссылка ведёт на внутренний адрес — загрузка запрещена")
    except socket.gaierror:
        raise ValueError(f"Не удалось найти сайт {host}")


_ROBOTS: dict[str, object] = {}  # robots.txt по сайту: читаем один раз за процесс


def robots_allowed(url: str, ua: str = "QLeapNewsBot") -> bool:
    """Проверка robots.txt. Если файл недоступен — считаем, что ограничений нет."""
    from urllib import robotparser
    import requests
    parts = urlparse(url)
    site = f"{parts.scheme}://{parts.netloc}"
    if site not in _ROBOTS:
        rp = robotparser.RobotFileParser()
        try:
            r = requests.get(f"{site}/robots.txt", timeout=4, headers={"User-Agent": ua})
            rp.parse(r.text.splitlines() if r.status_code == 200 else [])
        except Exception:
            rp.parse([])
        _ROBOTS[site] = rp
    return _ROBOTS[site].can_fetch(ua, url)


def fetch_full_text(url: str, max_chars: int = 12000, timeout: int = 8) -> dict:
    """Полный текст статьи для анализа. Бросает ValueError, если загрузка запрещена или невозможна."""
    if not robots_allowed(url):
        raise ValueError("robots.txt сайта запрещает автоматическую загрузку этой страницы")
    return fetch_article(url, timeout=timeout, max_chars=max_chars)


def fetch_article(url: str, timeout: int = 15, max_chars: int = MAX_CHARS) -> dict:
    import requests
    from bs4 import BeautifulSoup

    url = url.strip()
    if urlparse(url).scheme not in ("http", "https"):
        raise ValueError("Поддерживаются только ссылки http/https")
    headers = {"User-Agent": "Mozilla/5.0 (compatible; QLeapNewsBot/1.0; +hackathon prototype)",
               "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
               "Accept-Language": "ru-RU,ru;q=0.9"}
    # Редиректы проходим вручную: каждый следующий адрес тоже проверяется на внутренние сети (SSRF).
    for _ in range(5):
        _safe_host(url)
        r = requests.get(url, timeout=timeout, allow_redirects=False, headers=headers)
        if r.status_code in (301, 302, 303, 307, 308) and r.headers.get("location"):
            from urllib.parse import urljoin
            url = urljoin(url, r.headers["location"])
            if urlparse(url).scheme not in ("http", "https"):
                raise ValueError("Перенаправление на неподдерживаемый адрес")
            continue
        break
    else:
        raise ValueError("Слишком много перенаправлений")
    if r.status_code != 200:
        raise ValueError(f"Сайт ответил кодом {r.status_code}")
    if "html" not in r.headers.get("content-type", "html"):
        raise ValueError("По ссылке не HTML-страница")
    soup = BeautifulSoup(r.content[:2_000_000], "html.parser")

    def meta(*names):
        for n in names:
            tag = soup.find("meta", attrs={"property": n}) or soup.find("meta", attrs={"name": n})
            if tag and tag.get("content"):
                return tag["content"].strip()
        return ""

    title = meta("og:title", "twitter:title") or (soup.title.string.strip() if soup.title and soup.title.string else "")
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
    return {"title": title[:300], "text": body, "link": r.url, "published": published[:19] or None,
            "source_tag": host.removeprefix("www.")}

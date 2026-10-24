"""
Проверка источников новостей с вашей машины (одна команда, ~1 минута):

  python scripts/check_sources.py

Для каждого RSS: ответ сервера, число новостей, дата свежей; если адрес не
работает — ищет RSS на главной странице сайта (autodiscovery). Для первой
новости каждого рабочего фида проверяет, разрешает ли robots.txt загрузку и
удаётся ли извлечь полный текст. Отдельно проверяет API курсов ЦБ и Мосбиржи.

Итог печатается таблицей и сохраняется в data/runtime/sources_check.json —
пришлите вывод, по нему обновим список источников.
"""

from __future__ import annotations

import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urljoin

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import requests  # noqa: E402

from backend.src.news.rss_parser import HEADERS, RSS_FEEDS, UA, feed_enabled  # noqa: E402


def try_feed(url: str) -> dict:
    import feedparser
    t0 = time.time()
    try:
        r = requests.get(url, timeout=25, headers=HEADERS)
        res = {"url": url, "http": r.status_code, "ms": int((time.time() - t0) * 1000)}
        if r.status_code != 200:
            return res
        f = feedparser.parse(r.content)
        res["items"] = len(f.entries)
        if f.entries:
            e = f.entries[0]
            res["newest"] = e.get("published") or e.get("updated")
            res["first_link"] = e.get("link")
            res["first_title"] = (e.get("title") or "")[:80]
            res["has_summary"] = bool(e.get("summary"))
        return res
    except Exception as exc:
        return {"url": url, "error": str(exc)[:120], "ms": int((time.time() - t0) * 1000)}


def discover(home: str) -> list[str]:
    try:
        r = requests.get(home, timeout=15, headers={"User-Agent": UA})
        html = r.text
    except Exception:
        return []
    found = re.findall(r'<link[^>]+type=["\']application/(?:rss|atom)\+xml["\'][^>]*>', html, re.I)
    urls = [re.search(r'href=["\']([^"\']+)', tag).group(1) for tag in found if re.search(r'href=["\']([^"\']+)', tag)]
    urls += re.findall(r'href=["\']([^"\']*(?:rss|\.xml)[^"\']*)["\']', html, re.I)
    out = []
    for u in urls:
        full = urljoin(home, u)
        if full not in out and not full.endswith((".css", ".js")):
            out.append(full)
    return out[:6]


def check_source(item) -> dict:
    sid, cfg = item
    attempts = [try_feed(u) for u in [cfg["url"]] + cfg.get("alt", [])]
    ok = next((a for a in attempts if a.get("items")), None)
    res = {"id": sid, "tag": cfg["tag"], "ok": bool(ok), "attempts": attempts, "enabled": feed_enabled(sid)}
    if not ok and cfg.get("home"):
        cands = discover(cfg["home"])
        res["discovered"] = []
        for u in cands:
            a = try_feed(u)
            res["discovered"].append(a)
            if a.get("items"):
                res["suggested_url"] = u
                ok = a
                break
    if ok and ok.get("first_link"):
        from backend.src.core.article import fetch_full_text, robots_allowed
        link = ok["first_link"]
        res["robots_allowed"] = robots_allowed(link)
        if res["robots_allowed"]:
            try:
                art = fetch_full_text(link, max_chars=20000)
                res["full_text_chars"] = len(art["text"])
            except Exception as exc:
                res["full_text_error"] = str(exc)[:120]
    res["working"] = ok
    return res


def check_market() -> list[dict]:
    from backend.src.news.market_events import cbr_rates, rgbi_events
    from datetime import date
    out = []
    try:
        d, rates = cbr_rates(date.today())
        out.append({"id": "cbr_fx_api", "ok": bool(rates), "detail": f"{d}: " + ", ".join(f"{k} {v:.2f}" for k, v in rates.items())})
    except Exception as exc:
        out.append({"id": "cbr_fx_api", "ok": False, "detail": str(exc)[:120]})
    try:
        ev = rgbi_events()
        out.append({"id": "moex_iss_rgbi", "ok": True, "detail": f"API отвечает; событий сейчас: {len(ev)}"})
    except Exception as exc:
        out.append({"id": "moex_iss_rgbi", "ok": False, "detail": str(exc)[:120]})
    return out


def main() -> int:
    print(f"Проверяю {len(RSS_FEEDS)} RSS-источников и API рыночных данных…\n")
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(check_source, RSS_FEEDS.items()))
    market = check_market()

    print(f"{'Источник':<22}{'RSS':<8}{'Новостей':<10}{'Полный текст':<22}Примечание")
    print("-" * 100)
    for r in results:
        w = r.get("working") or {}
        if r.get("ok"):
            rss = "да"
        elif r.get("suggested_url"):
            rss = "найден"
        else:
            rss = "НЕТ"
        if "full_text_chars" in r:
            ft = f"да, {r['full_text_chars']} симв."
        elif r.get("robots_allowed") is False:
            ft = "запрещён robots.txt"
        elif "full_text_error" in r:
            ft = "ошибка"
        else:
            ft = "—"
        note = ""
        if r.get("suggested_url"):
            note = f"рабочий адрес: {r['suggested_url']}"
        elif not r.get("ok"):
            a = r["attempts"][0]
            note = f"HTTP {a.get('http')}" if a.get("http") else a.get("error", "")
        elif w.get("newest"):
            note = f"свежая: {w['newest'][:25]}"
        print(f"{r['id']:<22}{rss:<8}{str(w.get('items', '')):<10}{ft:<22}{note[:60]}")
    print("\nРыночные данные:")
    for m in market:
        print(f"  {m['id']:<18} {'OK' if m['ok'] else 'НЕТ':<4} {m['detail']}")

    out = ROOT / "data" / "runtime" / "sources_check.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"rss": results, "market": market}, ensure_ascii=False, indent=2, default=str),
                   encoding="utf-8")
    dead = [r["id"] for r in results if not r.get("ok") and not r.get("suggested_url") and r.get("enabled")]
    revived = [r["id"] for r in results if r.get("ok") and not r.get("enabled")]
    if revived:
        print(f"\nЗаработали отключённые источники: {', '.join(revived)}. Включить: "
              f"QLEAP_ENABLED_FEEDS={','.join(revived)} в .env")
    if dead:
        print(f"\nНе работают: {', '.join(dead)}. Чтобы не ждать их таймаутов, добавьте в .env:\n"
              f"QLEAP_DISABLED_FEEDS={','.join(dead)}")
    print(f"\nПодробности: {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

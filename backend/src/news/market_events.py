"""
События из рыночных данных (официальные бесплатные API, без LLM).

  * ЦБ РФ, XML-курсы: https://www.cbr.ru/scripts/XML_daily.asp?date_req=ДД/ММ/ГГГГ
    → «Юань подорожал на 3,1% за неделю, до 12,48 ₽» (факторы: юань / курс рубля);
  * Мосбиржа ISS: индекс гособлигаций RGBI → рост/падение доходностей ОФЗ
    (факторы: облигации, ставка).

Событие создаётся только при заметном движении (пороги ниже), поэтому лента
не засоряется ежедневной статистикой. Это реальные свежие данные, которые
ложатся прямо на карту экспозиций компании.

  python scripts/fetch_news.py                   # собрать вместе с RSS и показать
"""

from __future__ import annotations

import logging
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Optional

from ..repositories.file_store import atomic_write_json

logger = logging.getLogger("qleap.news.market_events")

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent.parent
OUT = PROJECT_ROOT / "data" / "news_cache" / "market_events.json"
UA = "Mozilla/5.0 (compatible; QLeapNewsBot/1.0; +hackathon prototype)"

CURRENCIES = {"USD": ("доллар", "доллара"), "EUR": ("евро", "евро"), "CNY": ("юань", "юаня")}
WEEK_FX_THRESHOLD = 1.5   # % за неделю
DAY_FX_THRESHOLD = 1.0    # % за день
RGBI_WEEK_THRESHOLD = 0.7  # % за неделю


def _get(url: str, timeout: int = 15):
    import requests
    r = requests.get(url, timeout=timeout, headers={"User-Agent": UA})
    r.raise_for_status()
    return r


def cbr_rates(day: date) -> tuple[Optional[date], dict[str, float]]:
    r = _get(f"https://www.cbr.ru/scripts/XML_daily.asp?date_req={day:%d/%m/%Y}")
    try:
        root = ET.fromstring(r.content)
    except ET.ParseError as exc:
        raise ValueError(f"Некорректный XML курсов ЦБ РФ: {exc}") from exc
    actual = None
    if root.attrib.get("Date"):
        try:
            actual = datetime.strptime(root.attrib["Date"], "%d.%m.%Y").date()
        except ValueError as exc:
            logger.warning("Некорректная дата в XML ЦБ РФ (%s): %s", root.attrib.get("Date"), exc)
    out = {}
    for v in root.findall("Valute"):
        code = v.findtext("CharCode")
        if code in CURRENCIES:
            try:
                nominal = float((v.findtext("Nominal") or "").replace(",", "."))
                val = float((v.findtext("Value") or "").replace(",", "."))
                if nominal > 0:
                    out[code] = val / nominal
            except (ValueError, TypeError) as exc:
                logger.warning("Ошибка разбора курса %s из XML ЦБ РФ: %s", code, exc)
    return actual, out


def fx_events(today: Optional[date] = None) -> list[dict]:
    today = today or date.today()
    d0, now = cbr_rates(today + timedelta(days=1))  # ЦБ публикует курс на следующий день
    if d0 is None:
        return []
    _, day_ago = cbr_rates((d0 or today) - timedelta(days=1))
    _, week_ago = cbr_rates((d0 or today) - timedelta(days=7))
    events = []
    for code, (name, gen) in CURRENCIES.items():
        if code not in now:
            continue
        for base, period, thr in ((week_ago, "за неделю", WEEK_FX_THRESHOLD), (day_ago, "за день", DAY_FX_THRESHOLD)):
            if code not in base:
                continue
            ch = (now[code] / base[code] - 1) * 100
            if abs(ch) < thr:
                continue
            up = ch > 0
            verb = "подорожал" if up else "подешевел"
            rub = "ослаб" if up else "укрепился"
            title = (f"Курс {gen} {verb} на {abs(ch):.1f}% {period}, до {now[code]:.2f} ₽ — "
                     f"рубль {rub}").replace(".", ",")
            summary = (f"Официальный курс ЦБ РФ на {d0:%d.%m.%Y}: {now[code]:.4f} ₽ за 1 {name} "
                       f"против {base[code]:.4f} ₽ {period.replace('за ', '')} назад. "
                       f"{'Ослабление' if up else 'Укрепление'} рубля {'удорожает импорт и валютные обязательства' if up else 'удешевляет импорт и снижает рублёвую выручку экспортёров'}.")
            events.append({"title": title, "summary": summary, "published": f"{d0:%Y-%m-%d}T12:00:00",
                           "link": "https://www.cbr.ru/currency_base/daily/", "source_id": "cbr_fx",
                           "source_tag": "ЦБ РФ · официальные курсы", "category": "market",
                           "fx": {"currency": code, "change_pct": round(ch, 4),
                                  "period": "week" if period == "за неделю" else "day"}})
            break  # недельное движение важнее дневного — одно событие на валюту
    return events


def rgbi_events(today: Optional[date] = None) -> list[dict]:
    today = today or date.today()
    url = ("https://iss.moex.com/iss/history/engines/stock/markets/index/securities/RGBI.json"
           f"?from={today - timedelta(days=20):%Y-%m-%d}&iss.meta=off&history.columns=TRADEDATE,CLOSE")
    rows = [r for r in _get(url).json()["history"]["data"] if r[1]]
    if len(rows) < 6:
        return []
    (d_now, v_now), (d_prev, v_prev) = rows[-1], rows[-6]  # ~5 торговых дней назад
    ch = (v_now / v_prev - 1) * 100
    if abs(ch) < RGBI_WEEK_THRESHOLD:
        return []
    up = ch > 0
    title = (f"Индекс гособлигаций RGBI {'вырос' if up else 'снизился'} на {abs(ch):.1f}% за неделю — "
             f"доходности ОФЗ {'снижаются' if up else 'растут'}").replace(".", ",")
    summary = (f"По данным Мосбиржи индекс RGBI на {d_now} составил {v_now:.2f} против {v_prev:.2f} на {d_prev}. "
               f"{'Снижение доходностей ОФЗ удешевляет рыночные заимствования компаний.' if up else 'Рост доходностей ОФЗ повышает стоимость рыночных заимствований и размещения облигаций.'}")
    return [{"title": title, "summary": summary, "published": f"{d_now}T19:00:00",
             "link": "https://www.moex.com/ru/index/RGBI", "source_id": "moex_rgbi",
             "source_tag": "Мосбиржа · индекс RGBI", "category": "market"}]


def fetch_market_events() -> list[dict]:
    events, errors = [], []
    for fn in (fx_events, rgbi_events):
        try:
            events += fn()
        except Exception as exc:
            errors.append(f"{fn.__name__}: {exc}")
            print(f"  [market] {fn.__name__}: {exc}")
    if events or not OUT.exists():
        # Атомарная запись: ошибки диска/прав не подавляются.
        atomic_write_json(OUT, events, indent=2)
    print(f"  [market] событий из рыночных данных: {len(events)}")
    return events

"""События из рыночных данных: курсы ЦБ РФ и индекс RGBI — пороги, направление, формулировки, кэш. Без сети."""

import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import date
from pathlib import Path
from unittest import mock

import helpers

helpers.setup_env()

from backend.src.news import market_events as me

TODAY = date(2026, 11, 17)  # ЦБ публикует курс на завтра: d0 = 18.11, день назад — 17.11, неделя — 11.11


class _Resp:
    def __init__(self, content: bytes = b"", data=None):
        self.content = content
        self._data = data

    def json(self):
        return self._data


def _cbr_xml(day: str, rates: dict) -> bytes:
    """rates: {код: (номинал, курс)} — как в XML_daily.asp, с запятой в числах."""
    valutes = "".join(f"<Valute><CharCode>{code}</CharCode><Nominal>{nom}</Nominal>"
                      f"<Value>{str(val).replace('.', ',')}</Value></Valute>" for code, (nom, val) in rates.items())
    return f'<?xml version="1.0" encoding="UTF-8"?><ValCurs Date="{day}">{valutes}</ValCurs>'.encode()


def _fake_cbr(by_day: dict):
    """by_day: {'ДД/ММ/ГГГГ': rates}; дата в ответе совпадает с запрошенной."""
    def get(url, timeout=15):
        req = url.split("date_req=")[1]
        return _Resp(_cbr_xml(req.replace("/", "."), by_day[req]))
    return get


CBR = {
    "18/11/2026": {"USD": (1, 90.5), "EUR": (1, 100.0), "CNY": (10, 124.8)},
    "17/11/2026": {"USD": (1, 90.4), "EUR": (1, 102.0), "CNY": (10, 122.0)},
    "11/11/2026": {"USD": (1, 90.0), "EUR": (1, 100.5), "CNY": (10, 120.0)},
}


class CbrRatesTests(unittest.TestCase):
    def test_parses_date_comma_and_nominal(self):
        with mock.patch.object(me, "_get", _fake_cbr(CBR)):
            actual, rates = me.cbr_rates(date(2026, 11, 18))
        self.assertEqual(actual, date(2026, 11, 18))
        self.assertAlmostEqual(rates["CNY"], 12.48)  # 124,8 ₽ за 10 юаней
        self.assertAlmostEqual(rates["USD"], 90.5)


class FxEventsTests(unittest.TestCase):
    def setUp(self):
        with mock.patch.object(me, "_get", _fake_cbr(CBR)):
            self.events = {e["title"].split()[1]: e for e in me.fx_events(TODAY)}

    def test_small_moves_give_no_event(self):
        self.assertNotIn("доллара", self.events)  # +0,6% за неделю и +0,1% за день — ниже порогов

    def test_week_move_wins_over_day_move(self):
        cny = self.events["юаня"]  # +4% за неделю и +2,3% за день — одно событие, недельное
        self.assertEqual(cny["title"], "Курс юаня подорожал на 4,0% за неделю, до 12,48 ₽ — рубль ослаб")
        self.assertEqual(sum(e["title"].startswith("Курс юаня") for e in self.events.values()), 1)
        self.assertIn("удорожает импорт", cny["summary"])

    def test_day_move_when_week_is_calm(self):
        eur = self.events["евро"]  # −0,5% за неделю, −2% за день
        self.assertEqual(eur["title"], "Курс евро подешевел на 2,0% за день, до 100,00 ₽ — рубль укрепился")
        self.assertIn("Укрепление рубля", eur["summary"])

    def test_event_fields(self):
        ev = self.events["юаня"]
        self.assertEqual(ev["published"], "2026-11-18T12:00:00")
        self.assertEqual((ev["source_id"], ev["category"]), ("cbr_fx", "market"))
        self.assertIn("18.11.2026", ev["summary"])


def _fake_iss(closes: list):
    rows = [[f"2026-11-{i + 1:02d}", c] for i, c in enumerate(closes)]
    return lambda url, timeout=15: _Resp(data={"history": {"data": rows}})


class RgbiEventsTests(unittest.TestCase):
    def test_growth_means_lower_yields(self):
        closes = [100.0, None, 100.2, 100.4, 100.6, 100.8, 101.0]  # пустое закрытие пропускается
        with mock.patch.object(me, "_get", _fake_iss(closes)):
            [ev] = me.rgbi_events(TODAY)
        self.assertEqual(ev["title"], "Индекс гособлигаций RGBI вырос на 1,0% за неделю — доходности ОФЗ снижаются")
        self.assertEqual(ev["published"], "2026-11-07T19:00:00")
        self.assertIn("на 2026-11-01", ev["summary"])  # база — пять торговых сессий назад, без пустой строки

    def test_fall_means_higher_yields(self):
        with mock.patch.object(me, "_get", _fake_iss([100.0, 99.8, 99.6, 99.4, 99.2, 99.0])):
            [ev] = me.rgbi_events(TODAY)
        self.assertIn("снизился на 1,0%", ev["title"])
        self.assertIn("доходности ОФЗ растут", ev["title"])

    def test_below_threshold_or_short_history_is_empty(self):
        with mock.patch.object(me, "_get", _fake_iss([100.0, 100.1, 100.2, 100.3, 100.4, 100.5])):
            self.assertEqual(me.rgbi_events(TODAY), [])  # +0,5% < порога 0,7%
        with mock.patch.object(me, "_get", _fake_iss([100.0, 101.0, 102.0, 103.0, 104.0])):
            self.assertEqual(me.rgbi_events(TODAY), [])  # меньше шести сессий


def _cbr_down():
    raise RuntimeError("ЦБ недоступен")


class FetchMarketEventsTests(unittest.TestCase):
    def setUp(self):
        self.out = Path(tempfile.mkdtemp(prefix="qleap_market_")) / "market_events.json"
        patcher = mock.patch.object(me, "OUT", self.out)
        patcher.start()
        self.addCleanup(patcher.stop)

    def _run(self, fx, rgbi):
        with mock.patch.object(me, "fx_events", fx), mock.patch.object(me, "rgbi_events", rgbi), \
                redirect_stdout(io.StringIO()):
            return me.fetch_market_events()

    def test_source_error_does_not_wipe_cache(self):
        self.out.write_text(json.dumps([{"title": "старое"}]), encoding="utf-8")
        self.assertEqual(self._run(_cbr_down, lambda: []), [])
        self.assertEqual(json.loads(self.out.read_text(encoding="utf-8")), [{"title": "старое"}])

    def test_events_from_working_source_are_saved(self):
        ev = {"title": "RGBI вырос", "category": "market"}
        self.assertEqual(self._run(_cbr_down, lambda: [ev]), [ev])
        self.assertEqual(json.loads(self.out.read_text(encoding="utf-8")), [ev])

    def test_creates_empty_cache_when_missing(self):
        self.assertEqual(self._run(lambda: [], lambda: []), [])
        self.assertEqual(json.loads(self.out.read_text(encoding="utf-8")), [])


if __name__ == "__main__":
    unittest.main()

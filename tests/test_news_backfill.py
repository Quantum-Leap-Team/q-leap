"""Архив пополняется без дублей и сохраняет выборку за месяц."""

import json
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

import helpers

helpers.setup_env()

from backend.src.agent.deterministic_synthesizer import synthesize_deterministic
from backend.src.core import news_service
from backend.src.news.archive import write_backfill


def write_rows(path, rows):
    path.write_text("".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8")


class NewsBackfillTests(unittest.TestCase):
    def test_subsector_match_without_factors_cites_profile_and_limits_consequence(self):
        match = {
            "type": "subsector", "label": "Ваш вид деятельности", "text": "Тема относится к доставке еды",
            "evidence": ["MAINOKVED_NAME"],
        }
        report = synthesize_deterministic({
            "event": {"title": "Отрасль обсуждает изменение правил доставки"},
            "ctx": {"company": {"okved_code": "56.10", "okved": "Доставка продуктов питания"}},
            "relevance": {"reasons": [match], "impact": "watch", "relevance": 58},
            "evidence": {"F:okved": {"type": "company", "field": "MAINOKVED_CODE"}, "N1": {"type": "news"}},
            "role": "cfo",
        })
        self.assertEqual(set(report["why_it_matters"][0]["evidence"]), {"N1", "F:okved"})
        risk, = report["consequences"]["risks"]
        self.assertTrue(risk["text"].startswith("Если"))
        self.assertEqual(set(risk["evidence"]), {"N1", "F:okved"})

    def test_live_archive_takes_precedence_and_heavy_days_do_not_crowd_out_older_news(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            primary = directory / "news_archive.jsonl"
            backfill = directory / "backfill_2026-11-25.jsonl"
            live_row = {
                "link": "https://www.example.org/news/1?article=1", "summary": "Lead",
                "published": "2026-11-25T19:00:00",
            }
            write_rows(primary, [live_row])
            write_rows(backfill, [
                {**live_row, "link": "http://example.org/news/1/?utm_source=feed&article=1", "summary": ""},
                {**live_row, "link": "https://www.example.org/news/1?article=2"},
                *[{"link": f"https://example.org/{minute}", "published": f"2026-11-25T18:{minute:02}:00"}
                  for minute in range(10, 30)],
                {"link": "https://example.org/last-week", "published": "2026-11-18"},
                {"link": "https://example.org/month", "published": "2026-10-27"},
                {"link": "https://example.org/outside", "published": "2026-10-15"},
            ])
            with patch.object(news_service, "FEED_MAX", 6):
                rows = news_service._read_rss(primary, backfill)
            self.assertEqual(len(rows), 6)
            self.assertEqual(rows[0], live_row)
            self.assertEqual([row["published"][:10] for row in rows], [
                "2026-11-25", "2026-11-25", "2026-11-25", "2026-11-25", "2026-11-18", "2026-10-27",
            ])
            self.assertIn("https://www.example.org/news/1?article=2", [row["link"] for row in rows])

    def test_repeated_export_keeps_previous_rows_and_moscow_date_boundary(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            output = directory / "backfill_2026-11-25.jsonl"
            start, end = date(2026, 10, 27), date(2026, 11, 25)
            inside = {"title": "A", "link": "https://example.org/a", "published": "2026-10-26T21:00:00"}
            before = {"title": "B", "link": "https://example.org/b", "published": "2026-10-26T20:59:59"}
            after = {"title": "C", "link": "https://example.org/c", "published": "2026-11-25T21:00:00"}
            initial = write_backfill([inside, before, after], output, start, end, archive_dir=directory)
            enriched = {**inside, "summary": "Lead", "fetched_at": "irrelevant"}
            update = write_backfill([enriched], output, start, end, archive_dir=directory)
            repeat = write_backfill([], output, start, end, archive_dir=directory)
            self.assertEqual(initial, [inside])
            self.assertEqual(update, [{**inside, "summary": "Lead"}])
            self.assertEqual(repeat, update)

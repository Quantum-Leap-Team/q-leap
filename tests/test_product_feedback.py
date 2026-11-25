"""Регрессии первого экрана, источников, уведомлений и метрик."""

import datetime as dt
import unittest
from unittest.mock import patch

import helpers

helpers.setup_env()

from backend.src.core import bank_view, feed, search, usage


class BriefTests(unittest.TestCase):
    def test_brief_omits_background_and_keeps_relevant_deadline(self):
        today = "2026-11-25"
        graded = [
            {"event": {"id": "weak"}, "impact": "risk", "priority_level": "low"},
            {"event": {"id": "background"}, "impact": "watch", "priority_level": "high"},
            {"event": {"id": "norm", "effective_dates": ["2026-12-01"], "trust": "official"},
             "impact": "watch", "priority_level": "medium", "relevance": 61},
            {"event": {"id": "fx"}, "impact": "risk", "priority_level": "high"},
            {"event": {"id": "direct"}, "impact": "opportunity", "priority_level": "medium",
             "specific": True, "relevance": 70},
        ]
        self.assertEqual([item["event"]["id"] for item in feed.brief_signals(graded, today)], ["norm", "fx", "direct"])
        self.assertEqual(feed.brief_signals(graded[:2], today), [])

    def test_fx_alert_uses_fresh_weekly_cbr_data_for_selected_currency(self):
        today = dt.date(2026, 11, 25)
        base = {"title": "Официальные курсы", "source": "cbr_fx", "published": today.isoformat(),
                "fx": {"currency": "CNY", "period": "week", "change_pct": -3.4}}
        events = [
            {**base, "id": "stale", "published": "2026-11-24"},
            {**base, "id": "weekly", "published": "2026-11-26"},
            {**base, "id": "daily", "fx": {**base["fx"], "period": "day"}},
        ]
        with patch.object(feed, "get_profile_overrides", return_value={"next_fx_payment": {
            "currency": "CNY", "due": "2026-12-01", "alert_pct": 3,
        }}):
            self.assertEqual(feed._fx_alert("U_1", events, today)["id"], "weekly")
            self.assertIsNone(feed._fx_alert("U_1", events[::2], today))


class SourcesTests(unittest.TestCase):
    def test_old_cmi_comment_is_not_attached_to_another_meeting(self):
        with patch.object(bank_view, "get_research") as research:
            research.return_value.get.return_value = {
                "has_view": True, "date": "2026-10-22", "text": "Ожидания перед заседанием 23 октября",
            }
            self.assertIsNone(bank_view.meeting_view({"date": "2026-12-18"}))
            self.assertIn("2026-10-22", bank_view.meeting_view({
                "date": "2026-10-23", "cmi_chunk_id": "cmi-oct",
            }))

    def test_duplicate_title_and_keyword_find_primary_article(self):
        original = {"id": "lead", "title": "Росстат опубликовал статистику рынка труда", "summary": "",
                    "also_reported_by": [{"title": "Безработица обновила исторический минимум"}]}
        other = {"id": "other", "title": "Зарплаты в логистике", "summary": "Безработица и рынок труда"}
        with patch.object(search, "all_events", return_value=[other, original]):
            for query in ("Безработица", "Безработица обновила исторический минимум"):
                with self.subTest(query=query):
                    self.assertEqual(search.search_corpus(query, kind="news")["news"][0]["id"], "lead")


class ConversionTests(unittest.TestCase):
    def test_action_counts_only_after_matching_open_once(self):
        opens = [
            {"user": "u1", "company_id": "U_1", "event_id": "e1", "role": "cfo", "ts": "2026-11-25T12:00:00"},
            {"user": "u1", "company_id": "U_1", "event_id": "e1", "role": "cfo", "ts": "2026-11-25T12:05:00"},
            {"user": "u1", "company_id": "U_2", "event_id": "e1", "role": "ceo", "ts": "2026-11-25T12:00:00"},
        ]
        actions = [
            {"created_by": "u1", "company_id": "U_1", "event_id": "e1", "created_at": "2026-11-25T12:02:00"},
            {"created_by": "u1", "company_id": "U_2", "event_id": "e1", "created_at": "2026-11-25T11:59:00"},
            {"created_by": "u2", "company_id": "U_2", "event_id": "e1", "created_at": "2026-11-25T12:05:00"},
        ]
        result = usage._action_conversion(opens, actions)
        self.assertEqual((result["opened"], result["acted"], result["rate"]), (2, 1, 0.5))
        self.assertEqual(result["by_role"]["cfo"]["rate"], 1.0)
        self.assertEqual(result["by_role"]["ceo"]["rate"], 0.0)

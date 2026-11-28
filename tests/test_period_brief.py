"""Публикация короткой сводки, приоритеты ролей и совместимость с архивом."""

from collections import OrderedDict
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory
import threading
import time
import unittest
from unittest.mock import Mock, patch

import helpers

from backend.src.agent import period_brief
from backend.src.agent.brief_signals import expand_saved_brief, legacy_summary
from backend.src.api.routes.v2 import reports
from backend.src.core.pdf_report import brief_pdf
from backend.src.repositories.file_store import AtomicJsonStore
from fastapi import HTTPException


NOW = datetime(2026, 11, 28, 12)


def item(key, title, factor, *, notice=None, published="2026-11-27T10:00:00"):
    event = {"id": key, "title": title, "published": published, "source_tag": "Источник",
             "link": f"https://example.com/{key}", "factors": [{"factor": factor, "direction": 1}]}
    if notice:
        event["verified_notice"] = notice
    return {
        "event": event, "impact": "risk", "relevance": 80, "why": "Связь с операциями компании",
        "reasons": [{"type": "factor", "factor": factor, "impact": "risk", "value": 0.7,
                     "text": "Подтверждённая связь с профилем", "channel_kind": "user_profile", "evidence": ["P1"]}],
    }


CARD = item("notice", "Для торговли с Китаем вводят дополнительную проверку платёжных документов",
            "fx_regulation", notice={"country": "Китай", "effective_date": "2026-12-02",
                                     "process": "ваши трансграничные платежи",
                                     "effect": "Для расчётов понадобится дополнительная проверка документов."})
RATE = item("rate", "Банк России сообщил о сохранении ключевой ставки", "key_rate")


class PeriodBriefTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(TemporaryDirectory())
        self.repo = AtomicJsonStore(lambda: Path(directory), r"brf_[0-9a-f]{10}", "brf_*.json")
        self.rank = Mock(return_value=[CARD, RATE])
        ctx = {"company": {"profile_flags": {"has_fts": True, "has_credit": True}, "fts_countries": ["Китай"]},
               "exposures": []}
        research = Mock()
        research.search.side_effect = lambda query, k, factors: ([{
            "id": "cmi-1", "title": "Ключевая ставка и условия финансирования", "date": "2026-11-28",
            "text": "Ожидаем сохранения жёстких условий финансирования на следующем заседании.",
            "factors": ["key_rate"], "stale": False,
        }] if "key_rate" in factors else [])
        for name, target in (
            ("_BRIEF_REPO", self.repo), ("_cache", OrderedDict()), ("_pending", {}),
            ("_synthesis_slots", threading.BoundedSemaphore(2)), ("now_utc", Mock(return_value=NOW)),
            ("utc_now", Mock(return_value=NOW)), ("all_events", Mock(return_value=[])),
            ("build_context", Mock(return_value=ctx)), ("rank_events", self.rank),
            ("get_research", Mock(return_value=research)),
        ):
            self.enterContext(patch.object(period_brief, name, target))

    def build(self, llm, role="cfo", **kwargs):
        return period_brief.build_period_brief("company", role, "week", llm=llm, two_phase=True, **kwargs)

    def test_offline_brief_has_same_structure_with_different_role_actions(self):
        cfo = self.build(Mock(available=False))
        ceo = self.build(Mock(available=False), role="ceo")
        self.assertEqual(cfo["status"], "final")
        self.assertEqual(cfo["mode"], "deterministic")
        self.assertLessEqual(len(cfo["executive"]["signals"]), 3)
        first = cfo["executive"]["signals"][0]
        other = ceo["executive"]["signals"][0]
        self.assertEqual(first["headline"], other["headline"])
        self.assertIn("платеж", first["explanation"])
        self.assertIn("поставок", other["explanation"])
        self.assertEqual(first["next_step"]["owner_role"], "treasurer")
        self.assertEqual(other["next_step"]["owner_role"], "ceo")
        self.assertEqual(first["effective_date"], "2026-12-02")
        self.assertTrue(all(set(card["events"]) <= cfo["events"].keys() for card in cfo["executive"]["signals"]))
        self.assertTrue(brief_pdf(cfo).startswith(b"%PDF-"))

    def test_only_final_is_published_with_forecast_when_it_changes_the_decision(self):
        self.rank.return_value = [RATE]
        release = threading.Event()
        def run(*args, **kwargs):
            release.wait(3)
            return {"signals": ["E1"]}, {"model": "fixture"}

        model = Mock(available=True, json_call=Mock(side_effect=run))
        self.addCleanup(release.set)
        pending = self.build(model)
        self.assertEqual(pending["status"], "draft")
        self.assertNotIn("executive", pending)
        self.assertNotIn("_fallback", pending)
        self.assertEqual(list(period_brief.iter_briefs()), [])
        self.assertEqual(self.build(model)["id"], pending["id"])

        with patch.object(reports, "check_company"):
            with self.assertRaises(HTTPException) as error:
                helpers.run(reports.brief_pdf_file(pending["id"]))
            self.assertEqual(error.exception.status_code, 409)

        future = period_brief._pending[pending["id"]]
        release.set()
        final = future.result(timeout=2)
        self.assertEqual(final["mode"], "llm")
        card = final["executive"]["signals"][0]
        self.assertEqual(card["prominent_bank"], "B1")
        self.assertEqual(list(period_brief.iter_briefs())[0]["id"], pending["id"])

    def test_short_selection_retains_other_stories_and_actions_in_full_report(self):
        model = Mock(available=True, json_call=Mock(return_value=({"signals": ["E1"]}, {})))
        final = period_brief.build_period_brief("company", "cfo", "week", llm=model)
        self.assertEqual(final["mode"], "llm")
        self.assertEqual(len(final["executive"]["signals"]), 1)
        self.assertEqual(len(final["themes"]), 2)
        self.assertEqual(len(final["risks"]), 2)
        self.assertEqual(len(final["actions"]), 2)
        self.assertEqual(final["bank_view"][0]["bank"], ["B1"])
        self.assertTrue(brief_pdf(final).startswith(b"%PDF-"))

    def test_short_saved_report_expands_without_overwriting_existing_content(self):
        original = self.build(Mock(available=False))
        saved = {**original, "overview": original["headline"], "risks": [], "bank_view": [],
                 "caveats": ["Архивное допущение"]}
        expanded = expand_saved_brief(saved)
        self.assertEqual(expanded["executive"], saved["executive"])
        self.assertEqual(expanded["caveats"], ["Архивное допущение"])
        self.assertNotEqual(expanded["overview"], saved["overview"])
        self.assertEqual(expanded["risks"], original["risks"])
        self.assertEqual(expanded["bank_view"], original["bank_view"])

    def test_deadline_publishes_rules_and_late_model_cannot_replace_them(self):
        release = threading.Event()
        slot = threading.Event()
        class Slot:
            def acquire(self, **kwargs):
                return True
            def release(self):
                slot.set()

        def run(*args, **kwargs):
            release.wait(3)
            return {"signals": ["E1"]}, {}

        self.addCleanup(release.set)
        model = Mock(available=True, json_call=Mock(side_effect=run))
        with patch.object(period_brief, "SYNTHESIS_TIMEOUT", 0.15), patch.object(period_brief, "_synthesis_slots", Slot()):
            pending = self.build(model)
            future = period_brief._pending[pending["id"]]
            final = future.result(timeout=2)
            self.assertEqual(final["mode"], "deterministic")
            release.set()
            self.assertTrue(slot.wait(2))
            self.assertEqual(period_brief.load_brief(pending["id"]), final)

    def test_expired_draft_recovers_after_restart_and_bad_refs_are_rejected(self):
        offline = self.build(Mock(available=False))
        self.repo.save(offline["id"], {"id": offline["id"], "status": "draft",
                                      "_deadline_at": time.time() - 1, "_fallback": offline})
        self.assertEqual(period_brief.load_brief(offline["id"]), offline)
        cards = offline["executive"]["signals"]
        self.assertIsNone(period_brief._model_order({"signals": ["E1", "E1"]}, cards, NOW.date().isoformat()))
        self.assertIsNone(period_brief._model_order({"signals": ["Z99"]}, cards, NOW.date().isoformat()))

    def test_empty_period_and_legacy_reports(self):
        self.rank.return_value = []
        empty = self.build(Mock(available=False))
        self.assertEqual(empty["executive"], {"takeaway": "За период существенных сигналов нет", "signals": []})
        archived = {"headline": "Вывод старого отчёта", "events": {"E1": {"title": "Новость"}},
                    "themes": [{"title": "Сюжет", "text": "Причина.", "events": ["E1"]},
                               {"title": "Повтор", "text": "Причина.", "events": ["E1"]}]}
        restored = legacy_summary(archived)
        self.assertEqual([card["headline"] for card in restored["signals"]], ["Сюжет"])

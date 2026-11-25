"""Тесты 5 замечаний финального ревью:
1. Обоснованность выводов о ВЭД и закупках и точная привязка к деятельности компании;
2. Проверка условий применимости рекомендаций и отсутствие необоснованного переноса частных индикаторов;
3. Обоснование приоритета новостей, учёт обратной связи в скоринге и серверный финальный отбор;
4. Надёжный парсинг: обработка ошибок разбора, неподавление ошибок записи и ограничение кешей в памяти;
5. Согласованность документации/спецификации с фактическим составом модулей.
"""

import asyncio
import json
import os
import re
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import helpers

helpers.setup_env()

from backend.src.agent.deterministic_synthesizer import check_action_applicability
from backend.src.agent.grounding import check_substantiation_and_applicability
from backend.src.core import feed as core_feed, news_service, triage_store, usage
from backend.src.core.context import build_context
from backend.src.core.data import get_store
from backend.src.core.events import classify
from backend.src.core.ranking import score_event
from backend.src.core.users import demo_users
from backend.src.db import migrate
from backend.src.news import rss_parser


class SubstantiationAndApplicabilityTests(unittest.TestCase):
    def _mock_ctx(self, *, has_fts=False, has_china=False, has_credit=False, has_deposits=False):
        return {
            "company": {
                "id": "U_TEST",
                "okved_code": "46.90",
                "okved": "Торговля оптовая неспециализированная",
                "products": (["Кредит"] if has_credit else []) + (["Депозиты"] if has_deposits else []),
                "fts_countries": ["Китай"] if has_china else (["Турция"] if has_fts else []),
                "profile_flags": {
                    "has_fts": has_fts or has_china,
                    "has_china_fts": has_china,
                    "has_credit": has_credit,
                    "has_deposits": has_deposits,
                    "has_suppliers": False,
                    "has_customers": False,
                    "has_group": False,
                },
            },
            "counterparties": {"suppliers": [], "customers": []},
        }

    def test_applicability_blocks_china_and_unconfirmed_credit_products(self):
        ctx_no_fts = self._mock_ctx(has_fts=False, has_china=False, has_credit=False)
        keep, status, _, _ = check_action_applicability(
            "Проверить график платежей китайским поставщикам", factor="fx_cny", ctx=ctx_no_fts
        )
        self.assertFalse(keep)
        self.assertEqual(status, "inapplicable")

        keep_prod, status_prod, _, _ = check_action_applicability(
            "Процентный своп", product="Кредит с фиксированной ставкой / процентный своп", factor="key_rate", ctx=ctx_no_fts
        )
        self.assertFalse(keep_prod)
        self.assertEqual(status_prod, "inapplicable")

        keep_act, status_act, _, adj = check_action_applicability(
            "Пересчитать бюджет и проверить ковенанты по долгу", factor="key_rate", ctx=ctx_no_fts
        )
        self.assertTrue(keep_act)
        self.assertEqual(status_act, "conditional")
        self.assertIn("При наличии", adj)

    def test_applicability_confirms_matching_profile_preconditions(self):
        ctx_ok = self._mock_ctx(has_fts=True, has_china=True, has_credit=True)
        keep, status, _, _ = check_action_applicability(
            "Проверить график платежей китайским поставщикам", factor="fx_cny", ctx=ctx_ok
        )
        self.assertTrue(keep)
        self.assertEqual(status, "confirmed")

        keep_prod, status_prod, _, _ = check_action_applicability(
            "Процентный своп", product="Кредит с фиксированной ставкой / процентный своп", factor="key_rate", ctx=ctx_ok
        )
        self.assertTrue(keep_prod)
        self.assertEqual(status_prod, "confirmed")

    def test_critic_flags_unsubstantiated_ved_and_inapplicable_actions(self):
        ctx_no_fts = self._mock_ctx(has_fts=False, has_china=False, has_credit=False)
        draft = {
            "why_it_matters": [{"text": "Импортные закупки компании подорожают из-за курса."}],
            "consequences": {"risks": [], "opportunities": []},
            "actions": [
                {"text": "Настроить расчёты в юанях с китайскими поставщиками", "product": "Расчёты в юанях"},
                {"text": "Проверить ковенанты по долгу немедленно"},
            ],
        }
        issues = check_substantiation_and_applicability(draft, ctx_no_fts)
        codes = {i["code"] for i in issues}
        self.assertIn("UNSUBSTANTIATED_VED", codes)
        self.assertIn("INAPPLICABLE_RECOMMENDATION", codes)

    def test_context_exposes_profile_flags_and_qualifies_sector_ved_without_fts(self):
        df = get_store().profiles
        no_fts_uid = next(
            u for u in df.index[:500]
            if not df.loc[u].get("FTS_FLAG") and str(df.loc[u].get("FTS_COUNTRY_NAME") or "").strip() in ("", "None", "nan")
        )
        ctx = build_context(no_fts_uid)
        self.assertIn("profile_flags", ctx["company"])
        self.assertFalse(ctx["company"]["profile_flags"]["has_fts"])
        for exp in ctx["exposures"]:
            if exp["factor"] in ("import_costs", "fx_rub", "fx_cny", "export_access"):
                for ch in exp["channels"]:
                    if ch["kind"] == "sector":
                        self.assertTrue(ch["assumption"])
                        self.assertIn("ФТС", ch["text"])


class PriorityFeedbackAndServerSelectionTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.old = os.environ.get("DATABASE_URL")
        os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{Path(self.tmp.name) / 'fb.db'}"
        usage.invalidate_feedback_cache()
        await migrate.upgrade()

    async def asyncTearDown(self):
        usage.invalidate_feedback_cache()
        if self.old is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = self.old
        self.tmp.cleanup()

    async def test_priority_justification_feedback_scoring_and_server_side_selection(self):
        uid = demo_users()[0]["companies"][0]["id"]
        ctx = build_context(uid, role="cfo")
        ev = classify("Банк России повысил ключевую ставку до 16%", "Рост стоимости кредитов для бизнеса")

        base = score_event(ctx, ev)
        self.assertIn(base["priority_level"], ("high", "medium", "low"))
        self.assertTrue(base["priority_justification"])
        self.assertEqual(base["score_breakdown"]["feedback_factor"], 1.0)

        # Записываем негативный фидбек и проверяем снижение скора
        await usage.record_feedback("ivanov", {
            "insight_id": "ins_0000000001", "company_id": uid, "event_id": ev["id"], "rating": -1, "role": "cfo",
        })
        prefs = await usage.load_feedback_adjustments(uid)
        self.assertEqual(prefs["event_multipliers"].get(ev["id"]), 0.65)
        adjusted = score_event(ctx, ev, feedback_prefs=prefs)
        self.assertLess(adjusted["score"], base["score"])
        self.assertLess(adjusted["score_breakdown"]["feedback_factor"], 1.0)

        # Серверный финальный отбор в company_feed отсекает < WEAK_RELEVANCE и hidden_events
        feed_base = core_feed.company_feed(uid, "cfo", "all", limit=50, demo=True, feedback_prefs=prefs)
        self.assertTrue(feed_base["selection"]["server_side"])
        self.assertTrue(all(x["relevance"] >= core_feed.WEAK_RELEVANCE for x in feed_base["items"]))
        self.assertGreater(len(feed_base["items"]), 0)

        first_id = feed_base["items"][0]["event"]["id"]
        await usage.record_usage("ivanov", {"kind": "hide", "company_id": uid, "event_id": first_id})
        prefs_hidden = await usage.load_feedback_adjustments(uid)
        self.assertIn(first_id, prefs_hidden["hidden_events"])

        feed_after_hide = core_feed.company_feed(uid, "cfo", "all", limit=50, demo=True, feedback_prefs=prefs_hidden)
        self.assertNotIn(first_id, [x["event"]["id"] for x in feed_after_hide["items"]])
        self.assertGreaterEqual(feed_after_hide["selection"]["filtered_hidden"], 1)

    async def test_only_latest_vote_of_each_user_counts_per_event(self):
        uid = demo_users()[0]["companies"][0]["id"]
        ev = classify("Банк России повысил ключевую ставку до 16%")
        vote = {"insight_id": "ins_0000000001", "company_id": uid, "event_id": ev["id"], "rating": 1, "role": "cfo"}
        await asyncio.gather(*(usage.record_feedback("ivanov", vote) for _ in range(4)))
        self.assertEqual((await usage.load_feedback_adjustments(uid))["samples"], 1)

        await usage.record_feedback("ivanov", {**vote, "insight_id": "ins_0000000002", "rating": -1})
        prefs = await usage.load_feedback_adjustments(uid)
        self.assertEqual(prefs["samples"], 1)
        self.assertEqual(prefs["event_multipliers"][ev["id"]], 0.65)


class ReliableParsingAndBoundedCacheTests(unittest.TestCase):
    def test_read_rss_skips_corrupt_jsonl_lines_gracefully(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "broken.jsonl"
            p.write_text(
                '{"title":"Валидная новость","published":"2026-11-20T10:00:00"}\n'
                '{BROKEN JSON LINE\n'
                '"not_a_dict"\n'
                '{"title":"Вторая новость","published":"2026-11-21T10:00:00"}\n',
                encoding="utf-8",
            )
            rows = news_service._read_rss(p)
            self.assertEqual(len(rows), 2)
            self.assertEqual(rows[0]["title"], "Вторая новость")

    def test_append_to_archive_does_not_suppress_write_errors(self):
        with tempfile.TemporaryDirectory() as d:
            readonly_target = Path(d) / "dir_as_file"
            readonly_target.mkdir()
            with mock.patch.object(rss_parser, "NEWS_ARCHIVE", readonly_target):
                with self.assertRaises(OSError):
                    rss_parser.append_to_archive([{"title": "Тест", "link": "https://example.com/1"}])

    def test_in_memory_caches_are_bounded(self):
        # _live_events ограничен MAX_LIVE_EVENTS
        news_service.clear_live_events()
        with mock.patch.object(news_service, "MAX_LIVE_EVENTS", 5):
            for i in range(9):
                news_service.add_live_event(f"Новость {i} про налоги {i*17}", "Детали", "Тест", "2026-11-20T10:00:00", "s1")
            self.assertLessEqual(len(news_service._live_events), 5)
        news_service.clear_live_events()

        # triage_store ограничен MAX_TRIAGE_CACHE
        with tempfile.TemporaryDirectory() as d:
            tmp_topics = Path(d) / "topics.json"
            triage_store.reset_memory()
            with mock.patch.object(triage_store, "TOPICS_FILE", tmp_topics), \
                 mock.patch.object(triage_store, "DIR", Path(d)), \
                 mock.patch.object(triage_store, "MAX_TRIAGE_CACHE", 4):
                triage_store._save("topics", tmp_topics, {f"e{i}": {"business_relevant": True, "topics": ["key_rate"]} for i in range(8)})
                self.assertEqual(len(triage_store._mem["topics"]), 4)
            triage_store.reset_memory()


class DocumentationConsistencyTests(unittest.TestCase):
    def test_claimed_backend_modules_exist_in_codebase(self):
        root = Path(__file__).resolve().parents[1]
        for doc_rel in ("README.md", "docs/ARCHITECTURE.md", "docs/METRICS.md"):
            text = (root / doc_rel).read_text(encoding="utf-8")
            # Проверяем все явные пути вида backend/src/.../*.py
            for rel_path in set(re.findall(r"backend/src/[a-zA-Z0-9_/]+\.py", text)):
                self.assertTrue((root / rel_path).exists(), f"{doc_rel} ссылается на несуществующий модуль {rel_path}")
        # Проверяем, что в ARCHITECTURE.md перечислены актуальные роутеры v2
        arch = (root / "docs/ARCHITECTURE.md").read_text(encoding="utf-8")
        v2_dir = root / "backend/src/api/routes/v2"
        for py in sorted(v2_dir.glob("*.py")):
            if py.name == "__init__.py":
                continue
            self.assertIn(py.name, arch, f"Модуль роутера {py.name} не отражён в docs/ARCHITECTURE.md")


if __name__ == "__main__":
    unittest.main()

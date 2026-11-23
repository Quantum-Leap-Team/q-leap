"""Тесты 6 продуктовых фич Q-Leap: Holding Risk Matrix, Peer Benchmark, Counterparty Drilldown,
Proactive Alert Rules (CRUD + Alembic 0002 + evaluation), Historical Precedents и OpenAPI-категории."""

import os
import tempfile
import unittest
from pathlib import Path

import helpers

helpers.setup_env()

from backend.src.agent.insight_agent import InsightAgent
from backend.src.agent.tools import REGISTRY, find_historical_precedents
from backend.src.api.main import app
from backend.src.api.routes.v2 import alerts as api_alerts, companies as api_companies
from backend.src.core import alerts as core_alerts
from backend.src.core.companies import build_context, counterparty_detail, sector_benchmark
from backend.src.core.feed import portfolio_matrix
from backend.src.core.news_service import all_events
from backend.src.core.users import demo_users
from backend.src.db import migrate


class HoldingMatrixTests(unittest.TestCase):
    def test_portfolio_matrix_structure_and_money_at_risk(self):
        user = demo_users()[0]
        comps = user["companies"]
        res = portfolio_matrix(user["login"], comps, user["role"], period="all", demo=True, max_events=6, max_factors=6)
        self.assertEqual(len(res["companies"]), len(comps))
        self.assertGreater(len(res["factors"]), 0)
        self.assertGreater(len(res["events"]), 0)
        for c in res["companies"]:
            self.assertIn(c["id"], res["factor_cells"])
            self.assertIn(c["id"], res["event_cells"])
            self.assertGreaterEqual(c["total_at_risk_rub_m"], 0.0)
        # API route wrapper
        api_res = helpers.run(api_companies.portfolio_risk_matrix(period="all", demo=True, max_events=6, max_factors=6))
        self.assertEqual(len(api_res["companies"]), len(comps))


class BenchmarkAndCounterpartyTests(unittest.TestCase):
    def test_sector_benchmark_returns_peers_and_percentile(self):
        uid = demo_users()[0]["companies"][0]["id"]
        b = sector_benchmark(uid)
        self.assertEqual(b["company_id"], uid)
        self.assertGreater(b["peer_count"], 0)
        self.assertGreaterEqual(b["revenue_percentile"], 0)
        self.assertLessEqual(b["revenue_percentile"], 100)
        self.assertIsInstance(b["product_benchmarks"], list)
        self.assertGreater(len(b["product_benchmarks"]), 0)
        # API route
        api_b = helpers.run(api_companies.company_benchmark(uid))
        self.assertEqual(api_b["company_id"], uid)

    def test_counterparty_detail_valid_and_missing(self):
        from fastapi import HTTPException

        uid = demo_users()[0]["companies"][0]["id"]
        ctx = build_context(uid)
        candidates = (
            ctx["counterparties"]["suppliers"]
            + ctx["counterparties"]["customers"]
            + ctx["company"]["group"]["members"]
        )
        self.assertGreater(len(candidates), 0, "Expected at least one counterparty or group member for demo company")
        cp_id = candidates[0]["id"]

        detail = counterparty_detail(uid, cp_id, period="all", demo=True)
        self.assertIsNotNone(detail)
        self.assertEqual(detail["id"], cp_id)
        self.assertIn(detail["concentration"], {"high", "medium", "normal"})
        self.assertIsInstance(detail["exposed_factors"], list)
        self.assertIsInstance(detail["recent_events"], list)

        # Missing counterparty returns None / 404
        self.assertIsNone(counterparty_detail(uid, "U_NON_EXISTENT_999999"))
        with self.assertRaises(HTTPException) as cm:
            helpers.run(api_companies.company_counterparty_detail(uid, "U_NON_EXISTENT_999999"))
        self.assertEqual(cm.exception.status_code, 404)


class ProactiveAlertsTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.old = os.environ.get("DATABASE_URL")
        os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{Path(self.tmp.name) / 'alerts.db'}"
        await migrate.upgrade()

    async def asyncTearDown(self):
        if self.old is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = self.old
        self.tmp.cleanup()

    async def test_alert_rule_crud_dedupe_scope_and_evaluation(self):
        uid = demo_users()[0]["companies"][0]["id"]
        rule, dup = await core_alerts.add_rule(
            uid, "Любой сигнал >= 20", factor="any", min_relevance=20, impact_filter="any"
        )
        self.assertFalse(dup)
        self.assertEqual(rule["company_id"], uid)
        self.assertTrue(rule["enabled"])

        # Dedupe
        _, dup2 = await core_alerts.add_rule(
            uid, "Дубликат", factor="any", min_relevance=20, impact_filter="any"
        )
        self.assertTrue(dup2)

        # Scope isolation
        self.assertEqual(len(await core_alerts.list_rules({uid})), 1)
        self.assertEqual(await core_alerts.list_rules({"U_OTHER"}), [])
        self.assertIsNone(await core_alerts.update_rule(rule["id"], {"U_OTHER"}, enabled=False))

        # Live evaluation via API route
        ev_res = await api_alerts.evaluate_alerts(company_id=uid, period="all", demo=True)
        self.assertEqual(ev_res["rules_count"], 1)
        self.assertGreaterEqual(len(ev_res["triggered"]), 1)

        # Pause rule -> no longer triggers
        updated = await core_alerts.update_rule(rule["id"], {uid}, enabled=False)
        self.assertFalse(updated["enabled"])
        ev_paused = await api_alerts.evaluate_alerts(company_id=uid, period="all", demo=True)
        self.assertEqual(ev_paused["triggered"], [])

        # Delete
        self.assertTrue(await core_alerts.delete_rule(rule["id"], {uid}))
        self.assertFalse(await core_alerts.delete_rule(rule["id"], {uid}))


class HistoricalPrecedentsAndOpenAPITests(unittest.TestCase):
    def test_find_historical_precedents_tool_registered_and_runs(self):
        self.assertIn("find_historical_precedents", REGISTRY.tools)
        res = find_historical_precedents(["key_rate", "fx_rub"], k=2)
        self.assertIsInstance(res, list)
        self.assertLessEqual(len(res), 2)
        for item in res:
            self.assertIn("title", item)
            self.assertIn("excerpt", item)
            self.assertGreater(len(item["excerpt"]), 20)

    def test_insight_contains_historical_precedents_field(self):
        uid = demo_users()[0]["companies"][0]["id"]
        ev = next(e for e in all_events(include_demo=True) if e.get("factors"))
        out = InsightAgent().run(uid, ev["id"], role="cfo")
        self.assertIn("historical_precedents", out)
        self.assertIsInstance(out["historical_precedents"], list)

    def test_openapi_has_alerts_category(self):
        schema = app.openapi()
        tags = {t["name"] for t in schema.get("tags", [])}
        self.assertIn("Alerts & Watchlists", tags)
        self.assertIn("/api/v2/portfolio/matrix", schema["paths"])
        self.assertIn("/api/v2/companies/{uid}/benchmark", schema["paths"])
        self.assertIn("/api/v2/companies/{uid}/counterparty/{cp_id}", schema["paths"])
        self.assertIn("/api/v2/alerts/rules", schema["paths"])
        self.assertIn("/api/v2/alerts/evaluate", schema["paths"])


if __name__ == "__main__":
    unittest.main()

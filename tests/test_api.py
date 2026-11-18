"""API: доступ к компаниям пользователя, вход, снапшоты без LLM, дайджест, продуктовые метрики."""

import tempfile
import unittest
from pathlib import Path

import helpers

helpers.setup_env()

from backend.src.agent import insight_service
from backend.src.core import usage
from backend.src.core.data import get_store
from backend.src.core.users import DEMO_PASSWORD, demo_users, login_from_token
from backend.src.core.news_service import all_events
from backend.src.api.routes.v2 import (
    auth as api_auth,
    bank as api_bank,
    companies as api_companies,
    deps as api_deps,
    insights as api_insights,
    quality as api_quality,
)


class UserAccessTests(unittest.TestCase):
    def test_user_companies_and_access(self):
        from fastapi import HTTPException
        me = helpers.run(api_auth.me())
        ids = [c["id"] for c in me["companies"]]
        self.assertGreaterEqual(len(ids), 2)
        other = next(u for u in get_store().profiles.index if u not in ids)
        token = api_deps.ACCESS_SCOPE.set("mine")
        try:
            api_deps.check_company(ids[0])
            with self.assertRaises(HTTPException) as cm:
                api_deps.check_company(other)
            self.assertEqual(cm.exception.status_code, 403)
        finally:
            api_deps.ACCESS_SCOPE.reset(token)
        token = api_deps.ACCESS_SCOPE.set("all")
        try:
            api_deps.check_company(other)  # демо-режим: вся база
        finally:
            api_deps.ACCESS_SCOPE.reset(token)

    def test_portfolio_groups_event_across_companies(self):
        p = helpers.run(api_companies.portfolio(period="all", demo=True, limit=30))
        self.assertEqual(len(p["companies"]), len(helpers.run(api_auth.me())["companies"]))
        for it in p["items"]:
            ids = [c["id"] for c in it["companies"]]
            self.assertEqual(len(ids), len(set(ids)))


class SnapshotAndLoginTests(unittest.TestCase):
    def test_snapshot_served_without_llm(self):
        import json
        from backend.src.agent import insight_agent
        uid = get_store().profiles.index[0]
        ev = next(e for e in all_events() if e["factors"])
        old = insight_agent.SNAPSHOT_DIR
        with tempfile.TemporaryDirectory() as tmp:
            insight_agent.SNAPSHOT_DIR = Path(tmp)
            fake = {"id": "ins_00000snap1", "company_id": uid, "event_id": ev["id"], "role": "cfo", "mode": "llm",
                    "status": "final", "headline": "из снапшота"}
            (Path(tmp) / "ins_00000snap1.json").write_text(json.dumps(fake), encoding="utf-8")
            cached = insight_service.find_insight
            insight_service.find_insight = lambda *a, **k: None  # разбор, сохранённый прошлым прогоном, не должен подменить снапшот
            scope = api_deps.ACCESS_SCOPE.set("all")
            try:
                res = helpers.run(api_insights.create_insight(api_insights.InsightIn(company_id=uid, event_id=ev["id"], role="cfo")))
            finally:
                api_deps.ACCESS_SCOPE.reset(scope)
                insight_agent.SNAPSHOT_DIR = old
                insight_service.find_insight = cached
        self.assertTrue(res.get("from_snapshot"))
        self.assertEqual(res["headline"], "из снапшота")

    def test_login_token_and_wrong_password(self):
        from fastapi import HTTPException
        r = helpers.run(api_auth.login(api_auth.LoginIn(login="petrova", password=DEMO_PASSWORD)))
        self.assertEqual(login_from_token(r["token"]), "petrova")
        self.assertIsNone(login_from_token("petrova.forged"))
        with self.assertRaises(HTTPException):
            helpers.run(api_auth.login(api_auth.LoginIn(login="petrova", password="wrong")))
        tok = api_deps.CURRENT_USER.set("petrova")
        try:
            self.assertEqual(helpers.run(api_auth.me())["role"], "owner")
        finally:
            api_deps.CURRENT_USER.reset(tok)


class DigestTests(unittest.TestCase):
    def test_digest_structure(self):
        uid = demo_users()[0]["companies"][0]["id"]
        d = helpers.run(api_bank.digest(uid, period="week", role=None, demo=True))
        self.assertEqual(set(d["counts"]), {"risk", "opportunity", "mixed", "watch"})
        self.assertLessEqual(len(d["top"]), 5)
        self.assertEqual(len({r["title"] for r in d["bank_revisions"]}), len(d["bank_revisions"]))  # без повторов

    def test_digest_pdf_is_pdf(self):
        from backend.src.core.pdf_report import digest_pdf
        uid = demo_users()[0]["companies"][0]["id"]
        blob = digest_pdf(helpers.run(api_bank.digest(uid, period="week", role=None, demo=True)))
        self.assertTrue(blob.startswith(b"%PDF"))
        self.assertGreater(len(blob), 2000)


class ProductMetricsTests(unittest.TestCase):
    def test_track_and_product_metrics(self):
        import os
        from fastapi import HTTPException
        old = os.environ.get("DATABASE_URL")
        with tempfile.TemporaryDirectory() as d:
            os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{Path(d) / 'm.db'}"
            try:
                helpers.migrate()
                helpers.run(api_quality.track(api_quality.TrackIn(kind="page", page="radar")))
                helpers.run(api_quality.track(api_quality.TrackIn(kind="insight_open", event_id="ev_1", rank=2)))
                with self.assertRaises(HTTPException):
                    helpers.run(api_quality.track(api_quality.TrackIn(kind="unknown")))
                m = helpers.run(usage.product_metrics(7))
            finally:
                if old is None:
                    os.environ.pop("DATABASE_URL")
                else:
                    os.environ["DATABASE_URL"] = old
        self.assertEqual(m["active_users"], 1)
        self.assertEqual(m["feed_to_insight"], 1.0)
        self.assertEqual(m["median_open_rank"], 2)

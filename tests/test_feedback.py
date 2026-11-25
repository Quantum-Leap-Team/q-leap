"""Проверки HTTP-контракта и обновления схемы голосов."""

import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import helpers

helpers.setup_env()

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import text

from backend.src.api.main import app
from backend.src.core import usage
from backend.src.core.feed import invalidate_portfolio_cache
from backend.src.core.users import DEMO_PASSWORD
from backend.src.db import migrate
from backend.src.db.engine import engine


class FeedbackApiTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.db = Path(tmp.name) / "votes.db"
        self.enterContext(patch.dict(os.environ, {"DATABASE_URL": f"sqlite+aiosqlite:///{self.db}"}))
        for clear in (usage.invalidate_feedback_cache, invalidate_portfolio_cache):
            clear()
            self.addCleanup(clear)
        self.client = self.enterContext(TestClient(app))
        self.owner = self.login("orlov")
        self.uid = self.get("/me", self.owner)["companies"][0]["id"]
        self.event = self.get("/feed", self.owner, {"company_id": self.uid, "period": "week"})["items"][0]["event"]
        report = self.client.post("/api/v2/insights", headers=self.owner, json={
            "company_id": self.uid, "event_id": self.event["id"], "role": "cfo", "offline": True,
        })
        self.assertEqual(report.status_code, 200, report.text)
        self.iid = report.json()["id"]

    def login(self, login):
        result = self.client.post("/api/v2/login", json={"login": login, "password": DEMO_PASSWORD})
        self.assertEqual(result.status_code, 200, result.text)
        return {"Authorization": "Bearer " + result.json()["token"]}

    def get(self, path, auth, params=None):
        result = self.client.get("/api/v2" + path, headers=auth, params=params)
        self.assertEqual(result.status_code, 200, result.text)
        return result.json()

    def vote(self, auth, rating, **other):
        return self.client.post("/api/v2/feedback", headers=auth, json={
            "insight_id": self.iid, "rating": rating, **other,
        })

    def rows(self):
        with sqlite3.connect(self.db) as db:
            return db.execute("select voter_login, rating, ts from feedback order by id").fetchall()

    def test_vote_is_idempotent_and_the_last_choice_is_reloaded(self):
        path = f"/feedback/{self.iid}"
        self.assertEqual(self.get(path, self.owner), {"rating": None})
        self.assertEqual(self.vote(self.owner, 1).json(), {"ok": True, "rating": 1})
        original = self.rows()
        self.assertEqual(self.vote(self.owner, 1).status_code, 200)
        self.assertEqual(self.rows(), original)
        self.assertEqual(self.vote(self.owner, -1).json(), {"ok": True, "rating": -1})
        self.assertEqual(len(self.rows()), 1)
        self.assertEqual(self.get(path, self.login("orlov")), {"rating": -1})

        colleague = self.login("ivanov")
        self.assertEqual(self.get(path, colleague), {"rating": None})
        self.assertEqual(self.vote(colleague, 1).status_code, 200)
        self.assertEqual(self.get(path, self.owner), {"rating": -1})
        self.assertEqual(self.get(path, colleague), {"rating": 1})
        self.assertEqual(len(self.rows()), 2)

    def test_vote_requires_login_company_access_and_matching_report(self):
        path = f"/api/v2/feedback/{self.iid}"
        self.assertEqual(self.client.get(path).status_code, 401)
        self.assertEqual(self.vote({}, 1).status_code, 401)
        foreign = {**self.login("kuznetsova"), "X-Qleap-Scope": "all"}
        self.assertEqual(self.client.get(path, headers=foreign).status_code, 403)
        self.assertEqual(self.vote(foreign, 1).status_code, 403)
        self.assertEqual(self.vote(self.owner, 1, event_id="ev_invalid").status_code, 422)
        self.assertEqual(self.vote(self.owner, 1, company_id="U_999").status_code, 422)
        self.assertEqual(self.vote(self.owner, 1, insight_id="ins_0000000000").status_code, 404)
        self.assertEqual(self.vote(self.owner, 0).status_code, 422)
        self.assertEqual(self.vote(self.owner, True).status_code, 422)
        self.assertEqual(self.rows(), [])

    def test_saved_rating_reaches_personal_and_portfolio_feeds(self):
        params = {"role": "cfo", "period": "week", "limit": 80}
        self.assertEqual(self.vote(self.owner, 1).status_code, 200)
        self.assertGreater(self._multiplier("/feed", params), 1)
        self.assertGreater(self._multiplier("/portfolio", params), 1)
        self.assertEqual(self.vote(self.owner, -1).status_code, 200)
        self.assertLess(self._multiplier("/feed", params), 1)
        self.assertLess(self._multiplier("/portfolio", params), 1)

    def _multiplier(self, path, params):
        if path == "/feed":
            params = {**params, "company_id": self.uid}
        result = self.get(path, self.owner, params)
        item = next(x for x in result["items"] if x["event"]["id"] == self.event["id"])
        if path == "/feed":
            return item["score_breakdown"]["feedback_factor"]
        return next(c["feedback_factor"] for c in item["companies"] if c["id"] == self.uid)


class FeedbackMigrationTests(unittest.IsolatedAsyncioTestCase):
    async def test_legacy_rows_survive_upgrade_without_voting_on_current_feed(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "old.db"
            with patch.dict(os.environ, {"DATABASE_URL": f"sqlite+aiosqlite:///{db}"}):
                usage.invalidate_feedback_cache()
                self.addCleanup(usage.invalidate_feedback_cache)

                def create_old_schema(connection):
                    config = Config(str(migrate.ALEMBIC_INI))
                    config.attributes["connection"] = connection
                    command.upgrade(config, "0001")

                async with engine().begin() as connection:
                    await connection.run_sync(create_old_schema)
                    await connection.execute(text(
                        "insert into feedback (company_id, event_id, insight_id, rating) "
                        "values ('U_123', 'ev_old', 'ins_old', 1), ('U_123', 'ev_old', 'ins_old', 1)"
                    ))
                await migrate.upgrade()
                with sqlite3.connect(db) as connection:
                    rows = connection.execute("select voter_login, rating from feedback").fetchall()
                self.assertEqual(rows, [(None, 1), (None, 1)])
                self.assertEqual((await usage.load_feedback_adjustments("U_123"))["samples"], 0)
                self.assertEqual(await usage.load_feedback(), [])

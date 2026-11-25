"""HTTP API целиком, как его вызывает интерфейс: вход, доступ к компаниям, лента, разбор, действия, банк, метрики."""

import unittest
from unittest import mock

import helpers

helpers.setup_env()

from fastapi.testclient import TestClient

from backend.src.api.main import app
from backend.src.core.users import DEMO_PASSWORD


class HttpApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app).__enter__()  # старт приложения: миграции БД и прогрев
        r = cls.client.post("/api/v2/login", json={"login": "orlov", "password": DEMO_PASSWORD})
        assert r.status_code == 200, r.text
        cls.auth = {"Authorization": f"Bearer {r.json()['token']}", "X-Qleap-Scope": "mine"}
        cls.me = cls.client.get("/api/v2/me", headers=cls.auth).json()
        cls.uid = cls.me["companies"][0]["id"]

    @classmethod
    def tearDownClass(cls):
        cls.client.__exit__(None, None, None)

    def get(self, path, **kw):
        return self.client.get(f"/api/v2{path}", headers=self.auth, **kw)

    def post(self, path, body):
        return self.client.post(f"/api/v2{path}", headers=self.auth, json=body)

    def test_login_rejects_wrong_password(self):
        r = self.client.post("/api/v2/login", json={"login": "orlov", "password": "wrong"})
        self.assertEqual(r.status_code, 401)

    def test_me_is_the_logged_in_user(self):
        self.assertEqual(self.me["user"]["id"], "orlov")
        self.assertTrue(self.me["companies"])

    def test_foreign_company_is_forbidden_in_user_scope(self):
        mine = {c["id"] for c in self.me["companies"]}
        other = next(c["id"] for c in self.get("/companies", params={"limit": 50}).json()["items"] if c["id"] not in mine)
        self.assertEqual(self.get("/feed", params={"company_id": other}).status_code, 403)
        self.assertEqual(self.get("/feed", params={"company_id": "../etc"}).status_code, 400)

    def test_feed_has_ranked_items_and_risk(self):
        d = self.get("/feed", params={"company_id": self.uid, "limit": 10, "period": "month"}).json()
        self.assertIn("risk", d)
        rel = [x["relevance"] for x in d["items"]]
        self.assertTrue(rel)
        self.assertEqual(rel[0], max(rel))  # дальше лента разнообразится по темам — строгого убывания нет

    def test_weak_feed_pages_and_search_are_independent_of_main_feed_limit(self):
        from backend.src.core import feed as core_feed
        from backend.src.core import usage

        def scored(prefix, index, relevance, title):
            return {
                "relevance": relevance, "event": {"id": f"{prefix}_{index}", "title": title},
                "impact": "watch", "reasons": [], "why": "", "score": relevance / 100,
                "relevance_tier": int(relevance >= core_feed.WEAK_RELEVANCE), "recency_days": None,
            }

        ranked = [
            *[scored("regular", i, 75, f"Значимая новость {i}") for i in range(85)],
            *[scored("weak", i, 10, f"Фоновая публикация {i}") for i in range(20)],
            scored("weak", 20, 10, "Локальный проект &amp; Инновации"),
            scored("hidden", 0, 10, "Локальный проект за пределами выдачи"),
        ]
        params = {"company_id": self.uid, "period": "month"}
        prefs = {"hidden_events": {"hidden_0"}}
        with mock.patch.object(core_feed, "rank_events", return_value=ranked), \
                mock.patch.object(usage, "load_feedback_adjustments", return_value=prefs):
            def get_json(path, **extra):
                res = self.get(path, params={**params, **extra})
                self.assertEqual(res.status_code, 200, res.text)
                return res.json()

            main = get_json("/feed", limit=80)
            first = get_json("/feed/weak")
            second = get_json("/feed/weak", offset=first["next_offset"])
            found = get_json("/feed/weak", q="ПРОЕКТ & Инновации")
            hidden = get_json("/feed/weak", q="за пределами")
            invalid = self.get("/feed/weak", params={**params, "offset": -1})
        self.assertEqual(len(main["items"]), 80)
        self.assertGreaterEqual(min(x["relevance"] for x in main["items"]), core_feed.WEAK_RELEVANCE)
        self.assertEqual(first["total"], 21)
        self.assertEqual(first["next_offset"], 20)
        self.assertEqual([x["event"]["id"] for x in first["items"]], [f"weak_{i}" for i in range(20)])
        self.assertEqual([x["event"]["id"] for x in second["items"]], ["weak_20"])
        self.assertIsNone(second["next_offset"])
        self.assertEqual([x["event"]["id"] for x in found["items"]], ["weak_20"])
        self.assertEqual(hidden["total"], 0)
        self.assertEqual(invalid.status_code, 422)

    def test_insight_draft_comes_back_with_six_blocks(self):
        ev = self.get("/feed", params={"company_id": self.uid, "limit": 1, "period": "month"}).json()["items"][0]["event"]
        d = self.post("/insights", {"company_id": self.uid, "event_id": ev["id"]}).json()
        for key in ("what_happened", "why_it_matters", "consequences", "actions", "bank_view", "confidence"):
            self.assertIn(key, d)
        self.assertEqual(self.get(f"/insights/{d['id']}").status_code, 200)
        pdf = self.get(f"/insights/{d['id']}/pdf")
        self.assertEqual(pdf.status_code, 200)
        self.assertTrue(pdf.content.startswith(b"%PDF"))

    def test_task_lifecycle(self):
        t = self.post("/tasks", {"company_id": self.uid, "text": "Проверить ковенанты по кредиту", "priority": "high"}).json()["task"]
        self.assertEqual(t["status"], "todo")
        r = self.client.patch(f"/api/v2/tasks/{t['id']}", headers=self.auth, json={"status": "done"})
        self.assertEqual(r.json()["task"]["status"], "done")
        self.assertEqual(self.client.delete(f"/api/v2/tasks/{t['id']}", headers=self.auth).status_code, 200)

    def test_reminder_lifecycle(self):
        r = self.post("/reminders", {"company_id": self.uid, "title": "Проверить прайс-листы", "due": "2026-12-01"}).json()["reminder"]
        cal = self.get("/calendar", params={"company_id": self.uid}).json()["items"]
        hit = next(x for x in cal if x["kind"] == "remind" and x["reminder_id"] == r["id"])
        self.assertEqual(hit["title"], "Проверить прайс-листы")
        self.assertEqual(self.client.delete(f"/api/v2/reminders/{r['id']}", headers=self.auth).status_code, 200)
        self.assertEqual(self.client.delete(f"/api/v2/reminders/{r['id']}", headers=self.auth).status_code, 404)
        cal = self.get("/calendar", params={"company_id": self.uid}).json()["items"]
        self.assertFalse([x for x in cal if x["kind"] == "remind" and x["reminder_id"] == r["id"]])

    def test_bank_pages(self):
        self.assertIn("counts", self.get("/digest", params={"company_id": self.uid}).json())
        self.assertIn("items", self.get("/calendar", params={"company_id": self.uid}).json())
        self.assertIn("topics", self.get("/forecasts", params={"company_id": self.uid}).json())

    def test_quality_and_sources(self):
        self.assertEqual(self.post("/track", {"kind": "page", "page": "radar"}).status_code, 200)
        m = self.get("/metrics").json()
        self.assertIn("product", m)
        self.assertTrue(self.get("/sources").json()["items"])
        self.assertEqual(self.get("/model/provenance").status_code, 200)

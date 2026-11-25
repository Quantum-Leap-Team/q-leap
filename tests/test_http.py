"""HTTP API целиком, как его вызывает интерфейс: вход, доступ к компаниям, лента, разбор, действия, банк, метрики."""

import os
import unittest
from unittest import mock

import helpers

helpers.setup_env()

from fastapi.testclient import TestClient

from backend.src.api.main import app
from backend.src.core.users import DEMO_PASSWORD, demo_users, make_token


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
        other = next(c["id"] for u in demo_users() for c in u["companies"] if c["id"] not in mine)
        self.assertTrue({c["id"] for c in self.get("/companies", params={"segment": "all"}).json()["items"]} <= mine)
        response = self.client.put(f"/api/v2/companies/{other}/profile-overrides",
                                   headers={**self.auth, "X-Qleap-Scope": "all"}, json={"import_share_pct": 50})
        self.assertEqual(response.status_code, 403)
        self.assertEqual(self.get("/feed", params={"company_id": other}).status_code, 403)
        self.assertEqual(self.get("/feed", params={"company_id": "../etc"}).status_code, 400)

    def test_feed_has_ranked_items_and_risk(self):
        d = self.get("/feed", params={"company_id": self.uid, "limit": 10, "period": "month"}).json()
        self.assertIn("risk", d)
        rel = [x["relevance"] for x in d["items"]]
        self.assertTrue(rel)
        self.assertEqual(rel[0], max(rel))  # дальше лента разнообразится по темам — строгого убывания нет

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
        self.assertEqual(self.get("/metrics").status_code, 403)
        with mock.patch.dict(os.environ, {"QLEAP_DEMO_TOOLS": "1"}):
            self.assertIn("product", self.get("/metrics").json())
            self.assertTrue(self.get("/sources").json()["items"])
            self.assertEqual(self.get("/model/provenance").status_code, 200)

    def test_private_user_news_is_not_published_to_other_users(self):
        title = "Приватный пример валютного платежа клиента"
        article = self.post("/events", {"text": title, "company_id": self.uid}).json()["event"]
        body = {"company_id": self.uid, "event_id": article["id"], "offline": True}
        own = self.post("/insights", body)
        self.assertEqual(own.status_code, 200)
        other = {"Authorization": f"Bearer {make_token('ivanov')}"}
        self.assertEqual(self.client.post("/api/v2/insights", headers=other, json=body).status_code, 404)
        self.assertNotIn(article["id"], {x["id"] for x in self.get("/search", params={"kind": "news", "q": title}).json()["news"]})
        report = own.json()["id"]
        self.assertEqual(self.client.get(f"/api/v2/insights/{report}/pdf", headers=other).status_code, 404)

    def test_confirmed_payment_is_saved_without_suggested_percentages(self):
        from backend.src.core.context import get_profile_overrides, save_profile_overrides

        original = get_profile_overrides(self.uid)
        self.addCleanup(save_profile_overrides, self.uid, original)
        payment = {"amount": 20_000, "currency": "CNY", "due": "2026-12-03", "base_rate": 12.45}
        path = f"/api/v2/companies/{self.uid}/profile-overrides"
        written = self.client.put(path, headers=self.auth, json={"next_fx_payment": payment}).json()["overrides"]
        self.assertEqual(written, {"next_fx_payment": payment})
        self.assertEqual(self.get(f"/companies/{self.uid}/context").json()["company"]["user_overrides"], written)
        self.assertNotIn("next_fx_payment", self.get("/feed", params={"company_id": self.uid}).json()["company"]["user_overrides"])

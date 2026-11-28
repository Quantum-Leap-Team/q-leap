"""HTTP API целиком, как его вызывает интерфейс: вход, доступ к компаниям, лента, разбор, действия, банк, метрики."""

import unittest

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
        items = d["items"]
        self.assertTrue(items)
        prio = [x for x in items if x.get("priority_risk")]
        rest = [x for x in items if not x.get("priority_risk")]
        self.assertEqual(items, prio + rest)  # подтверждённые значимые риски стоят первыми
        if prio:
            self.assertEqual(prio[0]["relevance"], max(x["relevance"] for x in prio))
        if rest:
            self.assertEqual(rest[0]["relevance"], max(x["relevance"] for x in rest))

    def test_insight_draft_comes_back_with_six_blocks(self):
        ev = self.get("/feed", params={"company_id": self.uid, "limit": 1, "period": "month"}).json()["items"][0]["event"]
        tasks_before = self.get("/tasks").json()["tasks"]
        d = self.post("/insights", {"company_id": self.uid, "event_id": ev["id"]}).json()
        for key in ("what_happened", "why_it_matters", "consequences", "actions", "bank_view", "confidence"):
            self.assertIn(key, d)
        self.assertEqual(self.get(f"/insights/{d['id']}").status_code, 200)
        pdf = self.get(f"/insights/{d['id']}/pdf")
        self.assertEqual(pdf.status_code, 200)
        self.assertTrue(pdf.content.startswith(b"%PDF"))
        self.assertEqual(self.get("/tasks").json()["tasks"], tasks_before)

    def test_task_lifecycle(self):
        t = self.post("/tasks", {"company_id": self.uid, "text": "Проверить ковенанты по кредиту", "priority": "high"}).json()["task"]
        self.assertEqual(t["status"], "todo")
        skipped = self.client.patch(f"/api/v2/tasks/{t['id']}", headers=self.auth, json={"status": "done"})
        self.assertEqual(skipped.status_code, 409)
        started = self.client.patch(f"/api/v2/tasks/{t['id']}", headers=self.auth, json={"status": "doing"})
        self.assertEqual(started.json()["task"]["status"], "doing")
        r = self.client.patch(f"/api/v2/tasks/{t['id']}", headers=self.auth, json={"status": "done"})
        self.assertEqual(r.json()["task"]["status"], "done")
        self.assertEqual(self.client.delete(f"/api/v2/tasks/{t['id']}", headers=self.auth).status_code, 200)

    def test_action_and_assistant_validation_and_missing_session(self):
        self.assertEqual(self.client.get("/api/v2/me").status_code, 401)
        self.assertEqual(self.post("/tasks", {"company_id": self.uid, "text": "    "}).status_code, 422)
        self.assertEqual(self.post("/tasks", {"company_id": self.uid, "text": "Новая задача", "priority": "next"}).status_code, 422)
        self.assertEqual(self.post("/reminders", {"company_id": self.uid, "title": "Напомнить", "due": "2026-11-31"}).status_code, 422)
        self.assertEqual(self.post("/assist", {"question": "       "}).status_code, 422)
        self.assertEqual(self.post("/insights/prefetch", {"company_id": self.uid, "event_ids": []}).status_code, 422)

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

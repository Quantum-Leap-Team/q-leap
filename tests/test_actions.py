"""«Мои действия» и обращения в банк."""

import tempfile
import unittest
from pathlib import Path

import helpers

helpers.setup_env()

from backend.src.api.routes.v2 import bank as api_bank
from backend.src.core.users import demo_users


class ActionsTests(unittest.TestCase):
    def setUp(self):
        from backend.src.core import actions
        self.acts, self.tmp = actions, tempfile.TemporaryDirectory()
        self.old = (actions.DIR, actions.TASKS_FILE, actions.REQUESTS_FILE, actions.REMINDERS_FILE)
        d = Path(self.tmp.name)
        actions.DIR, actions.TASKS_FILE, actions.REQUESTS_FILE, actions.REMINDERS_FILE = d, d / "tasks.json", d / "requests.json", d / "reminders.json"

    def tearDown(self):
        self.acts.DIR, self.acts.TASKS_FILE, self.acts.REQUESTS_FILE, self.acts.REMINDERS_FILE = self.old
        self.tmp.cleanup()

    def test_task_dedupe_due_and_scope(self):
        a = self.acts
        t, dup = a.add_task("U_1", "Проверить ковенанты", due=a.default_due("high"))
        self.assertFalse(dup)
        _, dup = a.add_task("U_1", "Проверить ковенанты")
        self.assertTrue(dup)
        self.assertEqual(len(a.list_tasks({"U_1"})), 1)
        self.assertEqual(a.list_tasks({"U_2"}), [])
        self.assertIsNone(a.update_task(t["id"], {"U_2"}, status="done"))  # чужая компания
        self.assertEqual(a.update_task(t["id"], {"U_1"}, status="doing", owner="Главбух")["owner"], "Главбух")
        self.assertTrue(a.delete_task(t["id"], {"U_1"}))

    def test_reminder_shows_in_calendar(self):
        from datetime import date, timedelta
        uid = demo_users()[0]["companies"][0]["id"]
        due = (date.today() + timedelta(days=10)).isoformat()
        row, dup = self.acts.add_reminder(uid, "Проверить прайс-листы", due=due, note="разбор", event_id="e1")
        self.assertFalse(dup)
        _, dup = self.acts.add_reminder(uid, "Проверить прайс-листы", due=due)
        self.assertTrue(dup)
        self.assertEqual(row["id"], self.acts.list_reminders({uid})[0]["id"])
        cal = api_bank.calendar(uid, days=90, demo=True)
        hit = next(x for x in cal["items"] if x["kind"] == "remind" and x["title"] == "Проверить прайс-листы")
        self.assertEqual(hit["date"], due)
        self.assertEqual(hit["event_id"], "e1")

    def test_request_ticket_and_status(self):
        a = self.acts
        r = a.add_request("U_1", "callback", comment="Перезвоните")
        self.assertEqual(r["ticket"], "AB-000001")
        self.assertEqual(r["status"], "accepted")
        self.assertEqual(a.update_request(r["id"], {"U_1"}, "resolved")["status_label"], "Решено")
        self.assertIsNone(a.update_request(r["id"], {"U_9"}, "cancelled"))

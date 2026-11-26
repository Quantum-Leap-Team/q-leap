"""«Мои действия», напоминания и обращения в банк — в отдельной тестовой базе с миграциями."""

import os
import tempfile
import unittest
from pathlib import Path

import helpers

helpers.setup_env()

from backend.src.api.routes.v2 import bank as api_bank
from backend.src.core import actions as acts
from backend.src.core.users import demo_users
from backend.src.db import migrate


class ActionsTests(unittest.IsolatedAsyncioTestCase):
    async def test_concurrent_additions_and_reminder_identity(self):
        import asyncio

        created = await asyncio.gather(*(acts.add_task("U_1", "Одна задача") for _ in range(6)))
        self.assertEqual(len({row["id"] for row, _ in created}), 1)
        self.assertEqual(sum(not duplicate for _, duplicate in created), 1)

        async def reminder(due, event_id):
            return await acts.add_reminder("U_1", "Одинаковое название", due=due, event_id=event_id)

        results = await asyncio.gather(
            reminder("2026-12-01", "e1"), reminder("2026-12-01", "e1"),
            reminder("2026-12-01", "e2"), reminder("2026-12-02", "e1"),
        )
        self.assertEqual(len({row["id"] for row, _ in results}), 3)
        self.assertEqual(sum(not duplicate for _, duplicate in results), 3)

    async def test_invalid_transition_and_due_preserve_task(self):
        row, _ = await acts.add_task("U_1", "Одна задача")
        with self.assertRaises(acts.ActionConflict):
            await acts.update_task(row["id"], {"U_1"}, status="done")
        with self.assertRaises(ValueError):
            await acts.update_task(row["id"], {"U_1"}, status="doing", due="2026-11-31")
        self.assertEqual(await acts.list_tasks({"U_1"}), [row])

    async def asyncSetUp(self):
        from backend.src.api.routes.v2.deps import CURRENT_USER
        token = CURRENT_USER.set("ivanov")
        self.addCleanup(CURRENT_USER.reset, token)
        self.tmp = tempfile.TemporaryDirectory()
        self.old = os.environ.get("DATABASE_URL")
        os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{Path(self.tmp.name) / 'test.db'}"
        await migrate.upgrade()

    async def asyncTearDown(self):
        if self.old is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = self.old
        self.tmp.cleanup()

    async def test_task_dedupe_due_and_scope(self):
        t, dup = await acts.add_task("U_1", "Проверить ковенанты", due=acts.default_due("high"))
        self.assertFalse(dup)
        _, dup = await acts.add_task("U_1", "Проверить ковенанты")
        self.assertTrue(dup)
        self.assertEqual(len(await acts.list_tasks({"U_1"})), 1)
        self.assertEqual(await acts.list_tasks({"U_2"}), [])
        self.assertIsNone(await acts.update_task(t["id"], {"U_2"}, status="done"))  # чужая компания
        self.assertEqual((await acts.update_task(t["id"], {"U_1"}, status="doing", owner="Главбух"))["owner"], "Главбух")
        self.assertTrue(await acts.delete_task(t["id"], {"U_1"}))
        self.assertFalse(await acts.delete_task(t["id"], {"U_1"}))

    async def test_same_action_text_is_deduplicated_only_for_the_same_event(self):
        text = "Оценить влияние на бюджет"
        first, _ = await acts.add_task("U_1", text, event_id="e1", insight_id="i1")
        second, duplicate = await acts.add_task("U_1", text, event_id="e2")
        self.assertFalse(duplicate)
        self.assertNotEqual(first["id"], second["id"])

        repeated, duplicate = await acts.add_task("U_1", text, event_id="e1", insight_id="i2")
        self.assertTrue(duplicate)
        self.assertEqual(repeated["id"], first["id"])

        await acts.update_task(first["id"], {"U_1"}, status="doing")
        await acts.update_task(first["id"], {"U_1"}, status="done")
        reopened = await acts.update_task(first["id"], {"U_1"}, status="doing")
        self.assertEqual(reopened["status"], "doing")

        legacy, _ = await acts.add_task("U_1", text, insight_id="i3")
        linked, duplicate = await acts.add_task("U_1", text, event_id="e3", insight_id="i3")
        self.assertTrue(duplicate)
        self.assertEqual(linked["id"], legacy["id"])

    async def test_reminder_shows_in_calendar(self):
        from datetime import date, timedelta
        uid = demo_users()[0]["companies"][0]["id"]
        due = (date.today() + timedelta(days=10)).isoformat()
        row, dup = await acts.add_reminder(uid, "Проверить прайс-листы", due=due, note="разбор", event_id="e1")
        self.assertFalse(dup)
        _, dup = await acts.add_reminder(uid, "Проверить прайс-листы", due=due, event_id="e1")
        self.assertTrue(dup)
        self.assertEqual(row["id"], (await acts.list_reminders({uid}))[0]["id"])
        cal = await api_bank.calendar(uid, days=90, demo=True)
        hit = next(x for x in cal["items"] if x["kind"] == "remind" and x["title"] == "Проверить прайс-листы")
        self.assertEqual(hit["date"], due)
        self.assertEqual(hit["event_id"], "e1")
        self.assertEqual(hit["reminder_id"], row["id"])
        # удаление: чужая компания не может, своя — может; из календаря пропадает
        self.assertFalse(await acts.delete_reminder(row["id"], {"U_99"}))
        self.assertTrue(await acts.delete_reminder(row["id"], {uid}))
        self.assertFalse(await acts.delete_reminder(row["id"], {uid}))
        cal = await api_bank.calendar(uid, days=90, demo=True)
        self.assertFalse([x for x in cal["items"] if x["kind"] == "remind" and x["title"] == "Проверить прайс-листы"])

    async def test_request_ticket_and_status(self):
        r = await acts.add_request("U_1", "callback", comment="Перезвоните")
        self.assertEqual(r["ticket"], "AB-000001")
        self.assertEqual(r["status"], "accepted")
        self.assertEqual((await acts.update_request(r["id"], {"U_1"}, "resolved"))["status_label"], "Решено")
        self.assertIsNone(await acts.update_request(r["id"], {"U_9"}, "cancelled"))

    async def test_legacy_json_is_imported_once(self):
        import json
        from backend.src.db import engine
        old = engine.RUNTIME_DIR
        d = Path(self.tmp.name) / "rt"
        (d / "actions").mkdir(parents=True)
        (d / "actions" / "tasks.json").write_text(json.dumps([{"id": 7, "company_id": "U_1", "text": "Из файла", "owner": "",
                                                               "due": "", "status": "todo", "created_at": "2026-10-01T10:00:00"}]))
        migrate.RUNTIME_DIR = d
        try:
            await migrate.import_legacy_files()
            await migrate.import_legacy_files()  # повторный старт не дублирует
        finally:
            migrate.RUNTIME_DIR = old
        rows = await acts.list_tasks({"U_1"})
        self.assertEqual([(r["id"], r["text"]) for r in rows], [(7, "Из файла")])

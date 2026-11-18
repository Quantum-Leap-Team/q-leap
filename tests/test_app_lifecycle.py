import asyncio
import dataclasses
import io
import os
import time
import unittest
from contextlib import redirect_stdout
from unittest import mock

import helpers

helpers.setup_env()

from fastapi.testclient import TestClient

from backend.src.agent import triage
from backend.src.api import lifespan, main
from backend.src.api.routes.v2 import deps
from backend.src.core import news_service
from backend.src.core.data import get_store
from backend.src.core.users import find_user


class ReadyTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        self.addCleanup(lambda: setattr(main.app.state, "warmed_up", False))

    def test_not_ready_until_warmup(self):
        main.app.state.warmed_up = False
        r = self.client.get("/ready")
        self.assertEqual(r.status_code, 503)
        self.assertEqual(r.json(), {"status": "not_ready", "problems": {"warmup": "не завершён"}})

    def test_ready_when_db_answers_and_warmed_up(self):
        main.app.state.warmed_up = True
        r = self.client.get("/ready")
        self.assertEqual((r.status_code, r.json()), (200, {"status": "ready"}))

    def test_db_down_is_not_ready(self):
        main.app.state.warmed_up = True
        with mock.patch.object(main, "engine", side_effect=RuntimeError("нет базы")), \
                self.assertLogs("qleap.api", "WARNING"):
            r = self.client.get("/ready")
        self.assertEqual(r.status_code, 503)
        self.assertEqual(r.json()["problems"], {"db": "недоступна"})

    def test_health_is_liveness_only(self):
        main.app.state.warmed_up = False
        self.assertEqual(self.client.get("/health").json()["status"], "ok")

    def test_warmup_failure_is_logged_not_printed(self):
        with mock.patch("backend.src.core.data.get_store", side_effect=RuntimeError("нет профилей")), \
                self.assertLogs("qleap.api", "ERROR") as logs, redirect_stdout(io.StringIO()) as out:
            self.assertFalse(lifespan._warmup())
        self.assertEqual(str(logs.records[0].exc_info[1]), "нет профилей")
        self.assertEqual(out.getvalue(), "")


class AccessScopeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        mine = {c["id"] for c in find_user(None)["companies"]}
        cls.uid = next(uid for uid in get_store().profiles.index if uid not in mine)
        cls.client = TestClient(main.app)

    def status(self, headers):
        return self.client.get(f"/api/v2/companies/{self.uid}/context", headers=headers).status_code

    def test_default_scope_is_mine(self):
        self.assertEqual(deps.ACCESS_SCOPE.get(), "mine")

    def test_without_header_or_with_unknown_value_only_own_companies(self):
        self.assertEqual(self.status({}), 403)
        self.assertEqual(self.status({"X-Qleap-Scope": "ALL"}), 403)
        self.assertEqual(self.status({"X-Qleap-Scope": "everything"}), 403)

    def test_explicit_all_opens_whole_base(self):
        self.assertEqual(self.status({"X-Qleap-Scope": "all"}), 200)


class BackgroundStopTests(unittest.TestCase):
    def test_rss_refresh_thread_stops(self):
        with mock.patch.dict(os.environ, {"QLEAP_RSS_REFRESH_MIN": "60"}), \
                mock.patch.object(news_service, "refresh_rss") as refresh:
            news_service.start_auto_refresh()
            thread = news_service._refresh_worker["thread"]
            t0 = time.time()
            self.assertTrue(news_service.stop_auto_refresh(timeout=2))
        self.assertLess(time.time() - t0, 2)
        self.assertFalse(thread.is_alive())
        self.assertFalse(news_service.REFRESH_STATUS["enabled"])
        refresh.assert_called_once()

    def test_triage_thread_stops(self):
        with mock.patch.object(triage, "AgentLLM") as llm, mock.patch.object(triage, "triage_pending") as run:
            llm.return_value.available = True
            triage.start_background(lambda: [])
            thread = triage._worker["thread"]
            self.assertTrue(triage.stop_background(timeout=2))
        self.assertFalse(thread.is_alive())
        run.assert_called_once()

    def test_stop_without_start_is_noop(self):
        self.assertTrue(news_service.stop_auto_refresh())
        self.assertTrue(triage.stop_background())


class ConfigTests(unittest.TestCase):
    def test_settings_from_env(self):
        from backend.src.api import config
        env = {"QLEAP_THREAD_POOL": "8", "QLEAP_SHUTDOWN_TIMEOUT_SEC": "2.5", "QLEAP_READY_DB_TIMEOUT_SEC": "1",
               "CORS_ORIGINS": "http://a.example,,http://b.example", "QLEAP_LOG_LEVEL": "debug"}
        with mock.patch.dict(os.environ, env):
            cfg = config.load_settings()
        self.assertEqual((cfg.thread_pool, cfg.shutdown_timeout, cfg.ready_db_timeout), (8, 2.5, 1.0))
        self.assertEqual(cfg.cors_origins, ("http://a.example", "http://b.example"))
        self.assertEqual(cfg.log_level, "DEBUG")
        self.assertEqual(cfg.static_dir, config.PROJECT_ROOT / "frontend")


class LifespanShutdownTests(unittest.TestCase):
    def test_hub_loop_is_cancelled_and_awaited_pool_closed(self):
        state = {}

        async def hub_loop():
            try:
                await asyncio.sleep(3600)
            except asyncio.CancelledError:
                state["cancelled"] = True
                raise

        with mock.patch.object(lifespan, "_warmup", return_value=True), \
                mock.patch.object(lifespan.hub_coordinator, "loop", hub_loop), \
                mock.patch.object(lifespan, "settings", dataclasses.replace(lifespan.settings, shutdown_timeout=0.5)), \
                mock.patch.object(lifespan, "_stop_background_threads",
                                  side_effect=lambda: state.setdefault("cancelled_before_threads", "cancelled" in state)) \
                as stop_threads, \
                mock.patch.object(lifespan.ThreadPoolExecutor, "shutdown", autospec=True) as shutdown:
            with TestClient(main.app) as client:
                self.assertEqual(client.get("/ready").status_code, 200)
            self.assertFalse(main.app.state.warmed_up)
        self.assertTrue(state.get("cancelled_before_threads"))
        stop_threads.assert_called_once()
        self.assertEqual(shutdown.call_args_list[0].kwargs, {"wait": False, "cancel_futures": True})


if __name__ == "__main__":
    unittest.main()

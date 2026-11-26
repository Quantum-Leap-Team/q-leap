import io
import os
import pathlib
import time
import unittest
from contextlib import redirect_stdout
from unittest import mock

import helpers

helpers.setup_env()

from fastapi.testclient import TestClient

from backend.src.agent import triage
from backend.src.api import lifespan, main, system
from backend.src.api.routes.v2 import deps
from backend.src.core import news_service
from backend.src.core.data import get_store
from backend.src.core.users import find_user, make_token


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
        with mock.patch.object(system, "engine", side_effect=RuntimeError("нет базы")), \
                self.assertLogs("qleap.api", "WARNING"):
            r = self.client.get("/ready")
        self.assertEqual(r.status_code, 503)
        self.assertEqual(r.json()["problems"], {"db": "недоступна"})

    def test_db_down_warning_has_no_traceback(self):
        main.app.state.warmed_up = True
        with mock.patch.object(system, "engine", side_effect=RuntimeError("нет базы")), \
                self.assertLogs("qleap.api", "WARNING") as logs:
            self.client.get("/ready")
        record = next(r for r in logs.records if r.levelname == "WARNING")
        self.assertIn("нет базы", record.getMessage())
        self.assertIsNone(record.exc_info)

    def test_health_is_liveness_only(self):
        main.app.state.warmed_up = False
        self.assertEqual(self.client.get("/health").json()["status"], "ok")

    def test_warmup_failure_is_logged_not_printed(self):
        with mock.patch("backend.src.core.data.get_store", side_effect=RuntimeError("нет профилей")), \
                self.assertLogs("qleap.api", "ERROR") as logs, redirect_stdout(io.StringIO()) as out:
            self.assertFalse(lifespan._warmup())
        self.assertEqual(str(logs.records[0].exc_info[1]), "нет профилей")
        self.assertEqual(out.getvalue(), "")

    def test_missing_frontend_is_503_not_200(self):
        nowhere = pathlib.Path(os.environ["QLEAP_RUNTIME_DIR"]) / "no_frontend"
        with mock.patch.object(system, "FRONTEND_DIR", nowhere), \
                mock.patch.object(system, "DIST_DIR", nowhere), \
                self.assertLogs("qleap.api", "ERROR") as logs:
            response = system._page("index.html")
        self.assertEqual(response.status_code, 503)
        self.assertIn("не собран", response.body.decode("utf-8"))
        self.assertIn("frontend", logs.records[0].getMessage())


class AccessScopeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        mine = {c["id"] for c in find_user(None)["companies"]}
        cls.uid = next(uid for uid in get_store().profiles.index if uid not in mine)
        cls.client = TestClient(main.app)

    def status(self, headers):
        auth = {"Authorization": f"Bearer {make_token('ivanov')}"}
        return self.client.get(f"/api/v2/companies/{self.uid}/context", headers={**auth, **headers}).status_code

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

    def test_research_dense_thread_stops(self):
        from backend.src.core import research
        with mock.patch.dict(os.environ, {"QLEAP_DENSE": "1"}), \
                mock.patch.object(research.ResearchIndex, "_build_dense", lambda self: time.sleep(0.2)):
            index = research.ResearchIndex()
            self.assertFalse(index._ensure_dense())  # расчёт ушёл в фон
            self.assertIsNotNone(index._dense_thread)
            self.assertTrue(index.shutdown(timeout=3))
        self.assertFalse(index._dense_thread.is_alive())

    def test_research_shutdown_without_start_is_noop(self):
        from backend.src.core import research
        self.assertTrue(research.ResearchIndex().shutdown())

    def test_stop_without_start_is_noop(self):
        self.assertTrue(news_service.stop_auto_refresh())
        self.assertTrue(triage.stop_background())


class UnhandledErrorTests(unittest.TestCase):
    """Необработанное исключение: стандартная обработка (ServerErrorMiddleware) + единый JSON 500."""

    def test_unhandled_exception_is_json_500_with_request_id(self):
        async def _boom():
            raise RuntimeError("тест: необработанное исключение")

        routes_before = list(main.app.router.routes)
        main.app.add_api_route("/api/v2/_test_boom", _boom, methods=["GET"], include_in_schema=False)

        def _remove_test_route():
            main.app.router.routes[:] = routes_before

        self.addCleanup(_remove_test_route)
        client = TestClient(main.app, raise_server_exceptions=False)
        with self.assertLogs("qleap.api.http", level="INFO") as logs:
            r = client.get("/api/v2/_test_boom")
        self.assertEqual(r.status_code, 500)
        body = r.json()
        self.assertEqual(body["detail"], "Внутренняя ошибка сервера")
        self.assertRegex(body["request_id"], r"^[0-9a-f]{12}$")
        self.assertEqual(r.headers["x-request-id"], body["request_id"])
        self.assertIn("x-process-time-ms", r.headers)
        # завершённые исключением запросы логируются в том же формате, что и успешные
        logged = " ".join(rec.getMessage() for rec in logs.records)
        self.assertIn("http_request", logged)
        self.assertIn("status=500", logged)
        self.assertIn("http_unhandled_error", logged)


class LifespanShutdownTests(unittest.TestCase):
    def test_background_threads_stopped_and_pool_closed(self):
        with mock.patch.object(lifespan, "_warmup", return_value=True), \
                mock.patch.object(lifespan, "_stop_background_threads", return_value=True) as stop_threads, \
                mock.patch.object(lifespan.ThreadPoolExecutor, "shutdown", autospec=True) as shutdown:
            with TestClient(main.app) as client:
                self.assertEqual(client.get("/ready").status_code, 200)
            self.assertFalse(main.app.state.warmed_up)
        stop_threads.assert_called_once()
        self.assertEqual(shutdown.call_args_list[0].kwargs, {"wait": False, "cancel_futures": True})

    def test_shutdown_stops_research_dense_thread(self):
        from backend.src.core import research
        with mock.patch.dict(os.environ, {"QLEAP_DENSE": "1"}), \
                mock.patch.object(research.ResearchIndex, "_build_dense", lambda self: time.sleep(0.2)), \
                mock.patch.object(research, "get_research") as get:
            index = research.ResearchIndex()
            get.return_value = index
            index._ensure_dense()
            self.assertTrue(lifespan._stop_background_threads())
        self.assertFalse(index._dense_thread.is_alive())


if __name__ == "__main__":
    unittest.main()

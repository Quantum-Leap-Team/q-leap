import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import Mock, patch

from backend.src.agent import headline, insight_service, llm_client, reranker
from backend.src.agent.insight_agent import InsightAgent


class InteractiveReportTests(unittest.TestCase):
    def test_simultaneous_requests_join_before_the_report_has_an_id(self):
        entered = threading.Event()
        release = threading.Event()
        payload = {"id": "ins_0000000001", "status": "final"}
        agent = Mock()

        def prepare(*args):
            entered.set()
            if not release.wait(3):
                raise AssertionError("second request never started")
            return {}

        agent.prepare.side_effect = prepare
        agent.compose.return_value = payload
        with (
            patch.object(insight_service, "get_profile_overrides", return_value={}),
            patch.object(insight_service, "InsightAgent", return_value=agent),
            patch.object(insight_service, "save_insight") as save,
            ThreadPoolExecutor(max_workers=2) as pool,
        ):
            first = pool.submit(insight_service.get_or_create, "company", "event", "cfo", offline=True)
            self.assertTrue(entered.wait(2))
            key = ("company", "event", "cfo", "{}", True, False)
            future = insight_service._INFLIGHT[key]
            with patch.object(future, "result", wraps=future.result) as joins:
                second = pool.submit(insight_service.get_or_create, "company", "event", "cfo", offline=True)
                until = time.monotonic() + 2
                while not joins.called and time.monotonic() < until:
                    time.sleep(0.005)
                release.set()
                self.assertTrue(joins.called)
                self.assertIs(first.result(timeout=2), second.result(timeout=2))
            agent.prepare.assert_called_once()
            save.assert_called_once_with(payload)
        self.assertNotIn(key, insight_service._INFLIGHT)

    def test_failed_grounding_never_publishes_an_ai_preview(self):
        agent = InsightAgent()
        draft = {"scenarios": []}
        rules = {name: [] for name in ("headline", "what_happened", "bank_view", "scenarios")}
        with (
            patch.object(agent, "_analyze", return_value=(draft, "llm")),
            patch.object(agent, "_deterministic", return_value=rules),
            patch.object(agent, "_critic", return_value=[{"severity": "high", "code": "UNSUPPORTED_NUMBER"}]),
            patch.object(agent, "_save_report") as publish,
        ):
            self.assertIsNone(agent.refine({"started_at": time.time(), "trace": []}))
        publish.assert_not_called()

    def test_expired_interactive_model_budget_does_not_dispatch_http(self):
        client = llm_client.LLMClient(api_key="fixture", use_cache=False, deadline=time.monotonic() - 1)
        with patch.object(llm_client._HTTP, "post") as post:
            result = client.chat("fixture", allow_mock_fallback=False)
        self.assertIn("Время уточнения истекло", result["error"])
        post.assert_not_called()


class InteractiveFeedTests(unittest.TestCase):
    def test_first_feed_returns_rules_without_waiting_for_the_model(self):
        event = {"id": "news", "title": "Внесён проект закона о маркировке обуви"}
        ctx = {"company": {"id": "company"}, "role": "cfo"}
        llm = Mock(available=True)
        with (
            patch.object(headline, "headlines_enabled", return_value=True),
            patch.object(headline.triage_store, "headline_for", return_value=None),
            patch.object(headline.feed_work, "submit", return_value=True) as submit,
        ):
            items, pending = headline.apply_headlines(ctx, [{"event": event}], llm=llm, background=True)
        self.assertTrue(pending)
        self.assertEqual(items, [{"event": event}])
        submit.assert_called_once()
        llm.json_call.assert_not_called()

    def test_rerank_miss_keeps_rule_order_until_scores_are_cached(self):
        items = [
            {"event": {"id": "a", "title": "Первая новость"}, "relevance": 70, "score": 1.0},
            {"event": {"id": "b", "title": "Вторая новость"}, "relevance": 65, "score": 0.9},
        ]
        ctx = {"company": {"id": "company"}, "role": "cfo"}
        llm = Mock(available=True)
        llm.json_call.return_value = ({"scores": {"0": 0, "1": 2}}, {})
        saved = {}

        with (
            patch.object(reranker.triage_store, "rerank_for", side_effect=saved.get),
            patch.object(reranker.triage_store, "save_rerank", side_effect=saved.__setitem__),
        ):
            defer = Mock()
            first = reranker.rerank_candidates(ctx, items, llm=llm, defer=defer)
            self.assertEqual(first, items)
            llm.json_call.assert_not_called()
            defer.call_args.args[1]()
            second = reranker.rerank_candidates(ctx, items, llm=llm, defer=defer)
        self.assertEqual([item["event"]["id"] for item in second], ["b", "a"])
        llm.json_call.assert_called_once()

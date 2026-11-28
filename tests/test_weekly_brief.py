from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
import threading
import unittest
from unittest.mock import Mock, patch

from backend.src.agent import period_brief


class WeeklyBriefTests(unittest.TestCase):
    def setUp(self):
        cache = patch.object(period_brief, "_weekly_cache", OrderedDict())
        inflight = patch.object(period_brief, "_weekly_inflight", {})
        overrides = patch.object(period_brief, "get_profile_overrides", return_value={})
        self.addCleanup(cache.stop)
        self.addCleanup(inflight.stop)
        self.addCleanup(overrides.stop)
        cache.start()
        inflight.start()
        self.overrides = overrides.start()

    def test_prewarmed_report_is_reused_with_the_updated_body(self):
        draft = {"id": "brf_0000000001", "status": "draft"}
        final = {**draft, "status": "final", "mode": "llm"}

        def submit(_kind, _key, build):
            build()
            return True

        with (
            patch.object(period_brief.feed_work, "submit", side_effect=submit),
            patch.object(period_brief, "build_period_brief", return_value=draft) as build,
            patch.object(period_brief, "load_brief", return_value=final),
        ):
            period_brief.prewarm_weekly_brief("company", "ceo", False)
            self.assertEqual(period_brief.weekly_brief("company", "ceo", False), final)
        build.assert_called_once_with("company", "ceo", "week", include_demo=False, refresh=False, two_phase=True)

    def test_report_cache_is_specific_and_refreshable(self):
        clock = Mock(return_value=0.0)
        with (
            patch.object(period_brief, "build_period_brief", return_value={"empty": True}) as build,
            patch.object(period_brief.time, "monotonic", clock),
        ):
            for _ in range(2):
                period_brief.weekly_brief("company", "ceo", False)
            self.assertEqual(build.call_count, 1)
            period_brief.weekly_brief("another", "ceo", False)
            period_brief.weekly_brief("company", "cfo", False)
            period_brief.weekly_brief("company", "ceo", True)
            self.overrides.return_value = {"has_credit": True}
            period_brief.weekly_brief("company", "ceo", False)
            period_brief.weekly_brief("company", "ceo", False, refresh=True)
            clock.return_value = 301.0
            period_brief.weekly_brief("company", "ceo", False)
            self.assertEqual(build.call_count, 7)

    def test_parallel_reads_use_the_same_build(self):
        building = threading.Event()
        release = threading.Event()

        def build(*args, **kwargs):
            building.set()
            self.assertTrue(release.wait(2))
            return {"empty": True}

        with patch.object(period_brief, "build_period_brief", side_effect=build) as constructed:
            with ThreadPoolExecutor(max_workers=2) as pool:
                first = pool.submit(period_brief.weekly_brief, "company", "ceo", False)
                self.assertTrue(building.wait(2))
                second = pool.submit(period_brief.weekly_brief, "company", "ceo", False)
                release.set()
                self.assertIs(first.result(timeout=2), second.result(timeout=2))
            constructed.assert_called_once()

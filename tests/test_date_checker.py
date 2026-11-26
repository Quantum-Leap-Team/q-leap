"""Фоновая LLM-верификация неоднозначных дат (задача хаба #37): шаг агента и перенос в календарь."""

import time
import unittest
from unittest import mock

import helpers

helpers.setup_env()

from backend.src.agent import date_checker
from backend.src.core import news_service


class FakeLLM:
    available = True

    def __init__(self, answer):
        self.answer = answer
        self.calls = 0

    def json_call(self, node, prompt, system, **kwargs):
        self.calls += 1
        return (self.answer, {"cached": False})


class VerifyDateTests(unittest.TestCase):
    def test_confirmed_and_rejected_by_llm_answer(self):
        yes = FakeLLM({"is_effective": True, "reason": "норма действует с даты"})
        no = FakeLLM({"is_effective": False, "reason": "дата заседания"})
        event = {"id": "e1", "title": "Тарифы", "summary": "повышение с даты"}
        self.assertIs(date_checker.verify_date(event, "2027-03-01", yes), True)
        self.assertIs(date_checker.verify_date(event, "2027-03-01", no), False)

    def test_invalid_answer_is_none(self):
        bad = FakeLLM({"is_effective": "да"})       # не bool
        empty = FakeLLM(None)                        # не JSON
        event = {"id": "e1", "title": "Тарифы", "summary": ""}
        self.assertIsNone(date_checker.verify_date(event, "2027-03-01", bad))
        self.assertIsNone(date_checker.verify_date(event, "2027-03-01", empty))

    def test_llm_node_and_model_flags(self):
        llm = FakeLLM({"is_effective": True, "reason": ""})
        date_checker.verify_date({"id": "e1", "title": "Т", "summary": ""}, "2027-03-01", llm)
        node, prompt, system = llm.calls, None, None
        self.assertEqual(llm.calls, 1)


class VerifyPendingTests(unittest.TestCase):
    def test_unavailable_llm_does_nothing(self):
        llm = FakeLLM({"is_effective": True, "reason": ""})
        llm.available = False
        self.assertEqual(date_checker.verify_pending([{"id": "e1", "dates_review": ["2027-03-01"]}], llm=llm), 0)
        self.assertEqual(llm.calls, 0)

    def test_resolved_dates_are_moved_and_counted(self):
        llm = FakeLLM({"is_effective": True, "reason": "норма"})
        events = [
            {"id": "e1", "dates_review": ["2027-03-01", "2027-04-01"]},
            {"id": "e2", "dates_review": ["2027-05-01"]},
            {"id": "e3", "dates_review": []},
        ]
        with mock.patch.object(date_checker, "resolve_effective_date", return_value=True) as resolve:
            done = date_checker.verify_pending(events, llm=llm)
        self.assertEqual(done, 3)
        self.assertEqual(resolve.call_count, 3)
        self.assertEqual([c.kwargs.get("confirmed") for c in resolve.call_args_list], [True, True, True])

    def test_undecided_date_stays_in_review(self):
        llm = FakeLLM(None)  # невалидный ответ
        events = [{"id": "e1", "dates_review": ["2027-03-01"]}]
        with mock.patch.object(date_checker, "resolve_effective_date") as resolve:
            self.assertEqual(date_checker.verify_pending(events, llm=llm), 0)
        resolve.assert_not_called()

    def test_limit_caps_resolved_dates(self):
        llm = FakeLLM({"is_effective": True, "reason": ""})
        events = [{"id": "e1", "dates_review": ["2027-03-01", "2027-04-01", "2027-05-01"]}]
        with mock.patch.object(date_checker, "resolve_effective_date", return_value=True):
            self.assertEqual(date_checker.verify_pending(events, limit=2, llm=llm), 2)


class ResolveInCalendarTests(unittest.TestCase):
    def tearDown(self):
        news_service._cache.pop("e_cal", None)

    def test_confirmed_moves_to_calendar_rejected_disappears(self):
        news_service._cache["e_cal"] = {"id": "e_cal", "effective_dates": [], "dates_review": ["2027-03-01", "2027-04-01"]}
        self.assertTrue(news_service.resolve_effective_date("e_cal", "2027-03-01", confirmed=True))
        card = news_service._cache["e_cal"]
        self.assertEqual(card["effective_dates"], ["2027-03-01"])
        self.assertEqual(card["dates_review"], ["2027-04-01"])
        self.assertTrue(news_service.resolve_effective_date("e_cal", "2027-04-01", confirmed=False))
        self.assertEqual(card["effective_dates"], ["2027-03-01"])
        self.assertEqual(card["dates_review"], [])
        self.assertFalse(news_service.resolve_effective_date("e_cal", "2027-04-01", confirmed=True))


class BackgroundStopTests(unittest.TestCase):
    def test_date_checker_thread_stops(self):
        with mock.patch.object(date_checker, "verify_pending") as run:
            date_checker.start_background(lambda: [])
            thread = date_checker._worker["thread"]
            self.assertTrue(date_checker.stop_background(timeout=2))
        self.assertFalse(thread.is_alive())
        run.assert_called_once()

    def test_stop_without_start_is_noop(self):
        self.assertTrue(date_checker.stop_background())


if __name__ == "__main__":
    unittest.main()

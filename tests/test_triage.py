"""Модельная сортировка новостей: проверка ответов по схеме, применение тем, важность для компании."""

import unittest

import helpers

helpers.setup_env()

from backend.src.agent import triage
from backend.src.core import triage_store
from backend.src.core.users import demo_users

TEXT = "Первый снимок Земли из космоса. Фотография сделана в 1946 году, плёнка пережила падение ракеты."


class FakeLLM:
    """Отвечает заранее заданными JSON по имени шага."""
    available = True

    def __init__(self, **answers):
        self.answers = answers

    def json_call(self, node, prompt, system, **kw):
        return self.answers.get(node), {"node": node}


class TopicsSchemaTests(unittest.TestCase):
    def test_valid_not_business(self):
        r = triage.validate_topics({"business_relevant": False, "topics": ["not_business"],
                                    "evidence": ["Первый снимок Земли из космоса"]}, TEXT)
        self.assertEqual(r["topics"], ["not_business"])

    def test_contradictions_are_rejected(self):
        bad = [
            {"business_relevant": False, "topics": ["labor"], "evidence": ["Первый снимок"]},          # не бизнес, но фактор
            {"business_relevant": True, "topics": ["not_business"], "evidence": ["Первый снимок"]},    # бизнес без фактора
            {"business_relevant": False, "topics": ["not_business", "labor"], "evidence": ["Первый снимок"]},
            {"business_relevant": True, "topics": ["labor", "labor"], "evidence": ["Первый снимок"]},  # повтор
            {"business_relevant": True, "topics": ["space_race"], "evidence": ["Первый снимок"]},      # нет такого фактора
            {"business_relevant": True, "topics": ["labor"], "evidence": ["фонд оплаты труда вырос"]},  # цитаты нет в тексте
            {"business_relevant": True, "topics": [], "evidence": ["Первый снимок"]},
        ]
        for data in bad:
            self.assertIsNone(triage.validate_topics(data, TEXT), data)


class ApplyTopicsTests(unittest.TestCase):
    def setUp(self):
        self.saved = dict(triage_store._load("topics", triage_store.TOPICS_FILE))

    def tearDown(self):
        triage_store._mem["topics"] = self.saved

    def test_not_business_clears_factors_and_model_topics_extend_rules(self):
        triage_store._mem["topics"] = {
            "e1": {"business_relevant": False, "topics": ["not_business"], "evidence": ["x"]},
            "e2": {"business_relevant": True, "topics": ["key_rate", "logistics"], "evidence": ["x"]}}
        c1 = triage_store.apply_topics({"id": "e1", "factors": [{"factor": "labor"}], "sectors": ["C"], "importance": 0.7})
        self.assertEqual((c1["factors"], c1["sectors"]), ([], []))
        self.assertEqual(c1["rule_factors"], ["labor"])
        c2 = triage_store.apply_topics({"id": "e2", "factors": [{"factor": "key_rate"}]})
        self.assertEqual([f["factor"] for f in c2["factors"]], ["key_rate", "logistics"])
        self.assertTrue(c2["factors"][1]["by_model"])

    def test_triage_pending_stores_rejected_answers_once(self):
        triage_store._mem["topics"] = {}
        events = [{"id": "t1", "kind": "rss", "title": "Первый снимок Земли из космоса", "summary": "", "published": "2026-10-25"}]
        llm = FakeLLM(triage_topics={"business_relevant": True, "topics": ["labor"], "evidence": ["нет такого"]})
        orig = triage_store.save_topics
        triage_store.save_topics = lambda res: triage_store._mem["topics"].update(res)
        try:
            self.assertEqual(triage.triage_pending(events, llm=llm), 0)
            self.assertTrue(triage_store.topics_for("t1")["rejected"])
            self.assertEqual(triage.triage_pending(events, llm=llm), 0)  # повторно не спрашивает
        finally:
            triage_store.save_topics = orig


class ImportanceTests(unittest.TestCase):
    def setUp(self):
        self.uid = demo_users()[0]["companies"][0]["id"]
        self.event = {"id": "ev", "title": "Банк России повысил ключевую ставку до 17%",
                      "summary": "Совет директоров повысил ставку. Кредиты для бизнеса подорожают."}

    def test_valid_answer_keeps_quotes(self):
        llm = FakeLLM(triage_importance={"level": "high", "reason": "Долг компании подорожает.",
                                         "news_fragment": "N3", "company_fact": "C1"})
        r = triage.assess_importance(self.uid, self.event, llm)
        self.assertEqual(r["level"], "high")
        self.assertEqual(r["evidence"][0]["quote"], "Кредиты для бизнеса подорожают.")

    def test_unknown_premise_is_rejected(self):
        for ans in ({"level": "high", "reason": "x", "news_fragment": "N9", "company_fact": "C1"},
                    {"level": "high", "reason": "x", "news_fragment": "N1", "company_fact": "C99"},
                    {"level": "critical", "reason": "x", "news_fragment": "N1", "company_fact": "C1"},
                    {"level": "low", "reason": "", "news_fragment": "N1", "company_fact": "C1"}):
            self.assertIsNone(triage.assess_importance(self.uid, self.event, FakeLLM(triage_importance=ans)), ans)

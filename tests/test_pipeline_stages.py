"""Тесты 4-ступенчатой продовой воронки: Stage 1 (batch LLM), Stage 3 (reranker), Stage 4 (Pairwise LTR)."""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import helpers

helpers.setup_env()

from backend.src.agent import reranker, triage
from backend.src.core import ltr, triage_store
from backend.src.core.context import build_context
from backend.src.core.data import get_store
from backend.src.core.events import classify


class FakeLLM:
    available = True

    def __init__(self, responses: dict):
        self.responses = responses
        self.calls = 0

    def json_call(self, task, prompt, system, **kw):
        self.calls += 1
        return self.responses.get(task), {"model": "fake", "cost_rub": 0.0}


class Stage1BatchTriageTests(unittest.TestCase):
    def test_batch_triage_applies_scope_and_prunes_false_rule_factors(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            with patch.object(triage_store, "DIR", tmp_dir), \
                 patch.object(triage_store, "TOPICS_FILE", tmp_dir / "topics.json"):
                triage_store.reset_memory()
                try:
                    ev_oil = classify("Маржа уходит в бюджет: доходность нефтепереработки может упасть", "")
                    ev_oil["factors"].append({"factor": "bond_market", "in_focus": True, "strength": 0.7})
                    ev_foreign = classify("Бундестаг одобрил проект бюджета на 2027 год", "")
                    ev_single = classify("ГК Пример разместила облигации на 500 млн руб.", "")
                    ev_single["factors"].append({"factor": "bond_market", "in_focus": True, "strength": 0.7})

                    llm = FakeLLM({
                        "triage_topics_batch": {
                            "items": [
                                {"idx": 0, "business_relevant": True, "scope": "russia_sector", "topics": ["oil_gas"]},
                                {"idx": 1, "business_relevant": True, "scope": "foreign_only", "topics": ["budget"]},
                                {"idx": 2, "business_relevant": True, "scope": "single_company", "topics": []},
                            ]
                        }
                    })
                    got = triage.classify_topics_batch([ev_oil, ev_foreign, ev_single], llm=llm)
                    self.assertEqual(len(got), 3)
                    triage_store._save("topics", triage_store.TOPICS_FILE, got)

                    c_oil = triage_store.apply_topics(dict(ev_oil))
                    oil_factors = {f["factor"] for f in c_oil["factors"]}
                    self.assertIn("oil_gas", oil_factors)
                    self.assertNotIn("bond_market", oil_factors)

                    c_foreign = triage_store.apply_topics(dict(ev_foreign))
                    self.assertTrue(c_foreign["ranking_evidence"]["global_non_domestic"])
                    self.assertFalse(c_foreign["ranking_evidence"]["domestic_focus"])

                    c_single = triage_store.apply_topics(dict(ev_single))
                    self.assertNotIn("bond_market", {f["factor"] for f in c_single["factors"]})
                finally:
                    triage_store.reset_memory()


class Stage3RerankerTests(unittest.TestCase):
    def test_reranker_promotes_grade2_demotes_grade0_and_caches(self):
        uid = get_store().profiles.index[0]
        ctx = build_context(uid, role="cfo")
        items = [
            {"relevance": 60, "score": 1.0, "impact": "risk", "event": {"id": "e0", "title": "Шумная новость", "summary": ""}},
            {"relevance": 50, "score": 0.8, "impact": "watch", "event": {"id": "e1", "title": "Ключевая новость отрасли", "summary": ""}},
            {"relevance": 55, "score": 0.9, "impact": "watch", "event": {"id": "e2", "title": "Умеренная новость", "summary": ""}},
        ]
        llm = FakeLLM({
            "stage3_rerank": {
                "scores": {
                    "0": {"grade": 0, "impact": "watch"},
                    "1": {"grade": 2, "impact": "opportunity"},
                    "2": {"grade": 1, "impact": "risk"},
                }
            }
        })
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            with patch.object(triage_store, "DIR", tmp_dir), \
                 patch.object(triage_store, "RERANK_FILE", tmp_dir / "rerank.json"):
                triage_store.reset_memory()
                try:
                    out = reranker.rerank_candidates(ctx, items, llm=llm, use_cache=True)
                    self.assertEqual([x["event"]["id"] for x in out], ["e1", "e2", "e0"])
                    self.assertEqual(out[0]["reranker_grade"], 2)
                    self.assertEqual(out[0]["impact"], "opportunity")
                    self.assertEqual(out[1]["impact"], "risk")
                    self.assertEqual(out[-1]["impact"], "watch")
                    self.assertLessEqual(out[-1]["relevance"], 15)
                    self.assertEqual(llm.calls, 1)

                    # Повторный вызов берёт результат из кеша без обращения к LLM
                    out2 = reranker.rerank_candidates(ctx, items, llm=llm, use_cache=True)
                    self.assertEqual([x["event"]["id"] for x in out2], ["e1", "e2", "e0"])
                    self.assertEqual(llm.calls, 1)
                finally:
                    triage_store.reset_memory()


class Stage4PairwiseLTRTests(unittest.TestCase):
    def test_pairwise_ltr_learns_to_rank_relevant_above_noise(self):
        good = {
            "relevance": 65, "score": 1.1, "recency_days": 1, "reranker_grade": 2,
            "reasons": [{"type": "subsector"}, {"type": "factor", "factor": "key_rate"}],
            "event": {"triage": {"scope": "russia_macro", "business_relevant": True}},
        }
        bad = {
            "relevance": 55, "score": 0.9, "recency_days": 10, "reranker_grade": 0,
            "reasons": [{"type": "factor", "factor": "budget"}],
            "event": {"triage": {"scope": "foreign_only", "business_relevant": True}},
        }
        groups = [[(good, 2.0), (bad, 0.0)] for _ in range(12)]
        model = ltr.fit_pairwise_ltr(groups)
        self.assertGreater(model["pairs"], 0)
        ranked = ltr.apply_ltr([bad, good], model=model)
        self.assertIs(ranked[0]["event"], good["event"])
        self.assertGreater(ranked[0]["ltr_score"], ranked[1]["ltr_score"])

    def test_retrain_from_feedback_rows_guards_min_samples_and_trains_when_enough(self):
        from backend.src.core.news_service import all_events
        uid = str(get_store().profiles.index[0])
        evs = all_events(include_demo=True)[:4]
        rows = [
            {"company_id": uid, "event_id": evs[0]["id"], "role": "cfo", "label": 2.0},
            {"company_id": uid, "event_id": evs[1]["id"], "role": "cfo", "label": 0.0},
            {"company_id": uid, "event_id": evs[2]["id"], "role": "cfo", "label": 1.5},
            {"company_id": uid, "event_id": evs[3]["id"], "role": "cfo", "label": 0.0},
        ]
        with tempfile.TemporaryDirectory() as tmp:
            mpath = Path(tmp) / "ltr_model.json"
            too_few = ltr.retrain_from_feedback_rows(rows, min_samples=20, save=True, path=mpath)
            self.assertFalse(too_few["trained"])
            self.assertFalse(mpath.exists())

            ok = ltr.retrain_from_feedback_rows(rows, min_samples=2, save=True, path=mpath)
            self.assertTrue(ok["trained"])
            self.assertTrue(mpath.exists())
            self.assertGreater(ok["pairs"], 0)


if __name__ == "__main__":
    unittest.main()

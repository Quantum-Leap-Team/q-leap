"""Ранжирование ленты: релевантность, периоды, смысловая близость, индикатор риска, корпус отчётов."""

import unittest

import helpers
from helpers import pick_company

helpers.setup_env()

from backend.src.core.context import build_context
from backend.src.core.data import get_store
from backend.src.core.events import classify
from backend.src.core.news_service import all_events
from backend.src.core.ranking import rank_events


class RankingTests(unittest.TestCase):
    def test_feed_differs_between_companies(self):
        df = get_store().profiles
        a = df.index[0]
        b = next(u for u in df.index if df.loc[u, "MAINOKVED_CODE"] and str(df.loc[u, "MAINOKVED_CODE"])[:2]
                 != str(df.loc[a, "MAINOKVED_CODE"])[:2])
        ev = all_events()
        top_a = [x["event"]["id"] for x in rank_events(build_context(a), ev)[:5]]
        top_b = [x["event"]["id"] for x in rank_events(build_context(b), ev)[:5]]
        self.assertNotEqual(top_a, top_b)

    def test_subsector_event_ranks_high(self):
        uid = pick_company(("46.46",))
        if not uid:
            self.skipTest("нет фарм-дистрибьютора в наборе")
        ranked = rank_events(build_context(uid), all_events())
        pos = next(i for i, x in enumerate(ranked) if "лекарствен" in x["event"]["title"])
        self.assertLess(pos, 5)

    def test_nothing_is_dropped(self):
        uid = get_store().profiles.index[0]
        events = [e for e in all_events() if not e.get("duplicate_of")]
        self.assertEqual(len(rank_events(build_context(uid), events)), len(events))


class PeriodTests(unittest.TestCase):
    def test_windows_from_now(self):
        from datetime import datetime, timedelta
        from backend.src.core.periods import counts, in_window

        now = datetime(2026, 10, 24, 12, 0)
        hours = [0.2, 5, 30, 24 * 6, 24 * 20, 24 * 60]
        events = [{"id": i, "published": (now - timedelta(hours=h)).isoformat(timespec="seconds")}
                  for i, h in enumerate(hours)]
        events.append({"id": 99, "published": None})  # без даты — ни в одно окно
        self.assertEqual([len(in_window(events, p, now)) for p in ("hour", "day", "week", "month")], [1, 2, 4, 5])
        self.assertEqual(len(in_window(events, "all", now)), 7)
        self.assertEqual(counts(events, now)["week"], 4)


class RelevanceTests(unittest.TestCase):
    def test_airport_news_is_not_a_sanctions_signal(self):
        ev = classify("Аэропорт Кирова вернулся к штатной работе после ограничений на прием рейсов", "")
        self.assertNotIn("sanctions", {f["factor"] for f in ev["factors"]})

    def test_real_restrictions_still_detected(self):
        ev = classify("ЕС ввёл ограничения на импорт стали из России", "")
        self.assertIn("sanctions", {f["factor"] for f in ev["factors"]})

    def test_sector_only_match_is_weaker_than_sector_with_signal(self):
        uid = pick_company(("49",))
        ctx = build_context(uid)
        only = rank_events(ctx, [classify("Аэропорт возобновил рейсы после перерыва", "")])[0]["relevance"]
        with_signal = rank_events(ctx, [classify("Рост пошлин на импорт запчастей ударит по грузоперевозкам", "")])[0]["relevance"]
        self.assertLess(only, with_signal)


class SemanticAndDiversityTests(unittest.TestCase):
    def test_diversify_keeps_best_first_and_mixes_topics(self):
        from backend.src.core.ranking import diversify

        def item(rel, factors):
            return {"relevance": rel, "event": {"factors": [{"factor": f} for f in factors], "sectors": []}}

        items = [item(80, ["key_rate"]), item(78, ["key_rate"]), item(76, ["key_rate"]), item(60, ["fx_cny"])]
        out = diversify(items, lam=0.3)
        self.assertEqual(out[0]["relevance"], 80)
        self.assertEqual(out[1]["relevance"], 60)  # другой сюжет выше третьей новости про ставку

    def test_semantic_finds_topic_without_factors(self):
        from backend.src.core import semantic

        ctx = build_context(pick_company(("46.46",)))
        noise = [classify(t, "") for t in [
            "Сборная выиграла матч чемпионата мира", "Аэропорт Сочи ограничил рейсы", "В Орле выпал первый снег",
            "Фестиваль уличной еды пройдёт в парке", "Музей открыл новую выставку", "Марафон соберёт бегунов",
            "Школьники выиграли олимпиаду по физике", "Театр объявил репертуар сезона", "Синоптики пообещали похолодание",
            "В Казани открыли новый мост", "Кинотеатры показали рекордные сборы", "Поезд задержали из-за снегопада"]]
        target = classify("Аптечные сети расширят ассортимент лекарств в регионах", "")
        events = noise + [target]
        for i, e in enumerate(events):
            e["id"] = f"t{i}"
        std = semantic.standardize(semantic.similarities(ctx, events)[0])
        self.assertEqual(max(std, key=lambda k: std[k]["z"]), target["id"])


class CorpusFeaturesTests(unittest.TestCase):
    def test_trends_count_factors_in_window(self):
        from datetime import datetime, timedelta
        from backend.src.core.trends import factor_trends

        now = datetime(2026, 10, 24, 12, 0)
        mk = lambda i, days, fs: {"id": i, "published": (now - timedelta(days=days)).isoformat(timespec="seconds"),
                                  "factors": [{"factor": f, "strength": 0.8} for f in fs]}
        events = [mk(1, 1, ["key_rate"]), mk(2, 2, ["key_rate", "fx_cny"]), mk(3, 9, ["key_rate"]), mk(4, 30, ["labor"])]
        t = {x["factor"]: x for x in factor_trends(events, "week", now=now)}
        self.assertEqual(t["key_rate"]["count"], 2)
        self.assertEqual(t["key_rate"]["prev"], 1)
        self.assertNotIn("labor", t)

    def test_search_finds_news_and_bank_with_snippet(self):
        from backend.src.core.search import search_corpus

        r = search_corpus("ключевая ставка", kind="all")
        self.assertTrue(r["news"] or r["bank"])
        for x in r["news"][:3] + r["bank"][:3]:
            self.assertTrue(x["snippet"])

    def test_assist_without_llm_returns_numbered_sources(self):
        from backend.src.agent.assist import answer

        uid = get_store().profiles.index[0]
        r = answer(uid, "Как повлияет ключевая ставка на нашу компанию?")
        self.assertIn(r["mode"], ("retrieval", "llm"))
        self.assertTrue(r["sources"])
        self.assertEqual([s["n"] for s in r["sources"]], list(range(1, len(r["sources"]) + 1)))


class RiskIndexTests(unittest.TestCase):
    def test_saturating_and_weak_events_do_not_dominate(self):
        from backend.src.core.risk import risk_index
        ev = lambda rel, imp="risk": {"relevance": rel, "impact": imp, "reasons": [{"type": "factor", "label": "Ставка"}]}
        one, two = risk_index([ev(80)])["index"], risk_index([ev(80), ev(80)])["index"]
        self.assertGreater(two, one)
        self.assertLessEqual(risk_index([ev(95)] * 200)["index"], 100)
        self.assertLess(risk_index([ev(32)] * 10)["index"], two)          # десяток слабых < двух сильных
        self.assertEqual(risk_index([ev(90, "opportunity"), ev(25)])["index"], 0)  # возможности и шум не в счёт
        self.assertEqual(risk_index([ev(80)])["contributors"][0]["label"], "Ставка")


class SemanticNonBlockingTests(unittest.TestCase):
    def test_feed_does_not_wait_for_embeddings(self):
        import time
        import numpy as np
        from backend.src.core import semantic
        calls = []

        def slow_encode(texts):
            calls.append(len(texts))
            time.sleep(0.5)  # «медленная модель»
            return np.ones((len(texts), 4), dtype=np.float32)

        old = (semantic._encode, semantic._state, semantic._bg, dict(semantic._event_vecs), dict(semantic._company_vecs))
        semantic._encode = slow_encode
        semantic._state = {"embedder": "ready"}
        semantic._bg = {"busy": False}
        semantic._event_vecs.clear()
        semantic._company_vecs.clear()
        try:
            events = [{"id": f"e{i}", "title": f"Новость {i}", "summary": ""} for i in range(20)]
            ctx = {"company": {"okved": "Торговля"}, "counterparties": {}}
            t0 = time.time()
            _, mode = semantic.similarities(ctx, events)
            self.assertEqual(mode, "lexical")          # пока векторов нет — словарный режим, без ожидания
            self.assertLess(time.time() - t0, 0.3)
            for _ in range(50):                          # векторы досчитываются в фоне
                if len(semantic._event_vecs) == 20:
                    break
                time.sleep(0.1)
            self.assertEqual(semantic.similarities(ctx, events)[1], "embeddings")
        finally:
            semantic._encode = old[0]
            semantic._state = old[1]
            semantic._bg = old[2]
            semantic._event_vecs.clear(); semantic._event_vecs.update(old[3])
            semantic._company_vecs.clear(); semantic._company_vecs.update(old[4])


class StaleNewsClockTests(unittest.TestCase):
    def test_windows_follow_the_latest_news_when_archive_is_old(self):
        from datetime import datetime, timedelta
        from backend.src.core import periods
        old = periods._latest["news"]
        try:
            periods.set_latest_news(datetime.utcnow() - timedelta(days=10))
            self.assertLess(datetime.utcnow() - periods.now_utc(), timedelta(days=11))
            self.assertGreater(datetime.utcnow() - periods.now_utc(), timedelta(days=9))
            periods.set_latest_news(datetime.utcnow() - timedelta(hours=2))  # свежие новости — обычные часы
            self.assertIsNone(periods.news_as_of())
            self.assertLess(datetime.utcnow() - periods.now_utc(), timedelta(seconds=5))
        finally:
            periods.set_latest_news(old)

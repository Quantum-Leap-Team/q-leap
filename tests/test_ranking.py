"""Ранжирование ленты: релевантность, периоды, смысловая близость, индикатор риска, корпус отчётов."""

import unittest
from datetime import datetime, timedelta
from unittest.mock import patch

import helpers
from helpers import pick_company

helpers.setup_env()

from backend.src.core.context import build_context
from backend.src.core.data import get_store
from backend.src.core.events import classify
from backend.src.core.news_service import all_events
from backend.src.core.ranking import rank_events, score_event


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

    def test_commodity_keyword_requires_the_right_meaning(self):
        ctx = build_context(pick_company(("24",)))
        cinema = classify("Три премьеры ноября: что посмотреть в кино", "Фильмы выйдут в прокат.")
        steel = classify("Цены на стальной прокат выросли на 10%")
        self.assertEqual(score_event(ctx, cinema)["relevance"], 0)
        self.assertGreaterEqual(score_event(ctx, steel)["relevance"], 78)

    def test_equipment_specific_duty_and_freight_tariff(self):
        ctx = build_context(pick_company(("49.4",)))
        drilling = classify("Минпромторг предложил ввести утильсбор на буровое оборудование")
        trucks = classify("Минпромторг повысил утильсбор на грузовые автомобили")
        rail = classify("РЖД повысит тарифы на грузовые перевозки на 13,8%")
        self.assertEqual(score_event(ctx, drilling)["relevance"], 0)
        self.assertGreaterEqual(score_event(ctx, trucks)["relevance"], 78)
        self.assertGreaterEqual(score_event(ctx, rail)["relevance"], 45)

    def test_lead_evidence_and_industry_scope(self):
        pharma = build_context(pick_company(("46.46",)))
        market = classify("Комиссии маркетплейсов вырастут с января")
        quoted = classify("В парке открыли выставку", "На выставке представили фотографии. Читайте также: рост цен на лекарства.")
        regulation = classify("Минздрав сообщил о новых требованиях", "Цены на жизненно необходимые лекарства будут регулироваться.")
        self.assertEqual(score_event(pharma, market)["relevance"], 0)
        self.assertEqual(score_event(pharma, quoted)["relevance"], 0)
        self.assertGreaterEqual(score_event(pharma, regulation)["relevance"], 78)

    def test_activity_from_profiles_outside_the_keyword_rules(self):
        cases = [
            ("75.00", "Ветеринарные клиники принимают на 25% больше животных"),
            ("38.11", "Сбор неопасных отходов приостановили в пяти районах"),
            ("33.15", "Ремонт и обслуживание судов затянулись до весны"),
            ("96.01", "Химическую чистку меховых изделий временно приостановили"),
            ("85.42", "Дополнительное профессиональное образование перешло на дистанционный формат"),
            ("96.02", "Парикмахерские и салоны красоты отложили переезд"),
        ]
        for code, title in cases:
            with self.subTest(code=code):
                ctx = build_context(pick_company((code,)))
                event = classify(title)
                self.assertFalse(code.startswith(tuple(event["ranking_evidence"]["prefixes"])))
                item = score_event(ctx, event)
                self.assertGreaterEqual(item["relevance"], 45)
                self.assertTrue(any("MAINOKVED_NAME" in r["evidence"] for r in item["reasons"]))
        self.assertFalse(classify(cases[-1][1])["ranking_evidence"]["business_action"])

    def test_activity_can_be_read_from_a_new_profile_without_a_rule(self):
        ctx = {"company": {"okved_code": "71.12.9", "okved": "Проектирование акустических экранов"},
               "exposures": [], "counterparties": {}}
        event = classify("Проектировщики акустических экранов согласовали опытную серию")
        item = score_event(ctx, event)
        self.assertGreaterEqual(item["relevance"], 45)
        self.assertIn("MAINOKVED_NAME", item["reasons"][0]["evidence"])

    def test_activity_name_filters_neighboring_profiles_and_incidental_mentions(self):
        waste = build_context(pick_company(("38.11",)))
        hazardous = classify("Сбор отходов временно приостановили", "Речь идет о сборе опасных отходов.")
        self.assertEqual(score_event(waste, hazardous)["relevance"], 0)

        photo = build_context(pick_company(("74.20",)))
        views = classify("Фотографии с юбилея актёра набрали 2 млн просмотров")
        self.assertEqual(score_event(photo, views)["relevance"], 0)

        research = build_context(pick_company(("72.19",)))
        conference = classify("Исследователей приглашают на научную конференцию по денежно-кредитной политике")
        self.assertFalse(any("MAINOKVED_NAME" in r["evidence"] for r in score_event(research, conference)["reasons"]))

    def test_activity_name_can_match_a_material_counterparty(self):
        supplier = {"id": "supplier", "okved_code": "33.15", "okved": "Ремонт и техническое обслуживание судов и лодок",
                    "share": 0.20}
        ctx = {"company": {}, "exposures": [], "counterparties": {"suppliers": [supplier]}}
        event = classify("Ремонт и обслуживание судов затянулись до весны")
        item = score_event(ctx, event)
        self.assertEqual(item["reasons"][0]["type"], "counterparty")
        self.assertEqual(item["relevance_tier"], 1)
        supplier["share"] = 0.01
        self.assertEqual(score_event(ctx, event)["relevance"], 0)

    def test_geography_requires_scope_and_exact_country(self):
        ctx = build_context(pick_company(("46.90",)), role="cfo")
        ctx["company"]["fts_countries"] = ["Турецкая Республика"]
        tourism = classify("Турция открыла музей для туристов")
        foreign_rate = classify("Центробанк Турции снизил ключевую ставку до 36%")
        payments = classify("Банки Турции ужесточили проверки трансграничных платежей за импорт")
        self.assertEqual(score_event(ctx, tourism)["relevance"], 0)
        self.assertEqual(score_event(ctx, foreign_rate)["relevance"], 0)
        self.assertIn("country", {r["type"] for r in score_event(ctx, payments)["reasons"]})
        ctx["company"]["fts_countries"] = ["Тур"]
        self.assertEqual(score_event(ctx, payments)["relevance"], 0)

    def test_money_market_reference_depends_on_use_case(self):
        ctx = build_context(pick_company(("46",)), role="cfo")
        ctx["company"]["fts_countries"] = ["Китай"]
        swap = classify("Вмененная ставка валютного свопа овернайт в юанях")
        spot = classify("Курс юаня вырос к рублю до 13 рублей")
        self.assertEqual(score_event(ctx, swap)["relevance"], 0)
        self.assertGreater(score_event(ctx, spot)["relevance"], 20)
        ctx["role"] = "treasurer"
        self.assertGreater(score_event(ctx, swap)["relevance"], 20)

    def test_embedding_and_feedback_cannot_qualify_an_unrelated_event(self):
        ctx = build_context(pick_company(("46.46",)), role="ceo")
        event = classify("Театр представил новый репертуар")
        feedback = {"event_multipliers": {event["id"]: 10.0}}
        for mode in ("lexical", "embeddings"):
            result = score_event(ctx, event, semantic={"mode": mode, "sim": 0.95, "z": 8.0, "pct": 1.0},
                                 feedback_prefs=feedback)
            self.assertEqual(result["relevance"], 0)
            self.assertEqual(result["score"], 0)
            self.assertNotIn("semantic", {reason["type"] for reason in result["reasons"]})

    def test_evidence_precedes_recency_and_feedback(self):
        ctx = build_context(pick_company(("46.46",)))
        now = datetime(2026, 10, 24)
        macro = classify("Банк России повысил ключевую ставку до 16%", published=now.isoformat())
        pharma = classify("Минздрав установил предельные цены на лекарства",
                          published=(now - timedelta(days=90)).isoformat())
        ranked = rank_events(ctx, [macro, pharma], now=now, feedback_prefs={"event_multipliers": {macro["id"]: 1.2}})
        self.assertEqual(ranked[0]["event"]["id"], pharma["id"])
        self.assertLess(ranked[0]["score"], ranked[1]["score"])

    def test_empty_period_does_not_backfill_company_feed_or_digest(self):
        from backend.src.core import bank_view, feed

        uid = pick_company(("46.46",))
        now = datetime(2026, 10, 24)
        old = classify("Минздрав установил предельные цены на лекарства", published="2026-10-11")
        current = classify("В парке открылась выставка", published=now.isoformat())
        with patch.object(feed, "all_events", return_value=[old, current]), patch.object(feed, "now_utc", return_value=now):
            self.assertEqual(feed.company_feed(uid, "cfo", "week")["items"], [])
            audit = feed.company_feed(uid, "cfo", "week", include_weak=True)
            # слабое событие не занимает лимит основной ленты — возвращается отдельно
            self.assertEqual(audit["items"], [])
            self.assertEqual([item["event"]["id"] for item in audit["weak_items"]], [current["id"]])
        with patch.object(bank_view, "all_events", return_value=[old, current]), patch.object(bank_view, "now_utc", return_value=now):
            self.assertEqual(bank_view.digest(uid, "cfo", "week")["top"], [])

    def test_weak_feed_has_its_own_limit_and_does_not_share_with_strong_items(self):
        from backend.src.core import feed

        uid = pick_company(("46.46",))
        now = datetime(2026, 10, 24)
        strong = [classify(f"ЦБ повысил ключевую ставку до {17 + i}%", published=now.isoformat())
                  for i in range(3)]
        weak = classify("В парке открылась выставка", published=now.isoformat())
        with patch.object(feed, "all_events", return_value=[*strong, weak]), \
             patch.object(feed, "now_utc", return_value=now):
            out = feed.company_feed(uid, "cfo", "week", limit=2, include_weak=True, weak_limit=1)
            # сильные занимают только свой лимит, слабые — отдельным списком со своим лимитом
            self.assertEqual(len(out["items"]), 2)
            self.assertTrue(all(x["relevance"] >= feed.WEAK_RELEVANCE for x in out["items"]))
            self.assertLessEqual(len(out["weak_items"]), 1)
            self.assertTrue(all(x["relevance"] < feed.WEAK_RELEVANCE for x in out["weak_items"]))
            self.assertEqual(out["selection"]["weak_total"], len(out["weak_items"]))
            self.assertEqual(out["selection"]["filtered_weak"], 0)
        with patch.object(feed, "all_events", return_value=[*strong, weak]), \
             patch.object(feed, "now_utc", return_value=now):
            off = feed.company_feed(uid, "cfo", "week", limit=2)
            # при выключенном фоне слабые считаются отсеянными и не возвращаются
            self.assertEqual(off["weak_items"], [])
            self.assertEqual(off["selection"]["filtered_weak"], 1)
            self.assertEqual(off["selection"]["weak_total"], 0)


class SemanticAndDiversityTests(unittest.TestCase):
    def test_diversify_keeps_best_first_and_mixes_topics(self):
        from backend.src.core.ranking import diversify

        def item(rel, factors):
            return {"relevance": rel, "event": {"factors": [{"factor": f} for f in factors], "sectors": []}}

        items = [item(80, ["key_rate"]), item(78, ["key_rate"]), item(76, ["key_rate"]),
                 item(72, ["fx_cny"]), item(60, ["labor"])]
        out = diversify(items, lam=0.3)
        self.assertEqual(out[0]["relevance"], 80)
        self.assertEqual(out[1]["relevance"], 72)
        self.assertEqual(out[-1]["relevance"], 60)
        items[3]["relevance_tier"] = 0
        for x in items[:3]:
            x["relevance_tier"] = 1
        self.assertEqual(diversify(items)[1]["relevance"], 78)

    def test_coverage_counts_repeated_supported_topics(self):
        from backend.src.core.ranking import diversify

        rates = [
            {"relevance": rel, "score": score, "relevance_tier": 2, "reasons": [{"type": "factor", "factor": "key_rate"}]}
            for rel, score in ((70, 1.2), (69, 1.1), (68, 1.0))
        ]
        fuel = {
            "relevance": 65, "score": 0.6, "relevance_tier": 2, "reasons": [{"type": "subsector"}],
            "event": {"factors": [{"factor": "key_rate"}]},  # Ставка упомянута, но связь с компанией идёт через отрасль.
        }
        self.assertEqual(diversify([*rates, fuel]), [*rates[:2], fuel, rates[2]])
        self.assertTrue(fuel["diversified"])
        fuel["relevance_tier"] = 1
        self.assertEqual(diversify([*rates, fuel])[-1], fuel)

    def test_company_feed_diversifies_after_filtering_and_grouping(self):
        from backend.src.core import feed
        from backend.src.core.ranking import diversify

        uid = pick_company(("46.46",))
        now = datetime(2026, 10, 24, 12)
        titles = [
            "Банк России сохранил ключевую ставку на уровне 14%",
            "ЦБ объяснил сценарии денежно-кредитной политики",
            "Аналитики предложили пересмотреть ставку по кредитам",
            "Ветеринарные службы опубликовали статистику",
        ]
        events = [classify(title, published=now.isoformat()) for title in titles]
        ranked = [
            {"relevance": relevance, "relevance_tier": 2, "score": relevance / 100, "recency_days": 0,
             "impact": "watch", "event": event, "reasons": []}
            for relevance, event in zip((70, 65, 60, 0), events)
        ]
        with (
            patch.object(feed, "all_events", return_value=events),
            patch.object(feed, "now_utc", return_value=now),
            patch.object(feed, "rank_events", return_value=ranked) as ranking,
            patch.object(feed, "diversify", wraps=diversify) as diversify_visible,
            patch.object(feed, "assess_risk", return_value={}),
        ):
            result = feed.company_feed(uid, "cfo", "week", feedback_prefs={"hidden_events": {events[2]["id"]}})
        self.assertFalse(ranking.call_args.kwargs["diverse"])
        self.assertEqual(result["selection"]["stories_merged"], 1)
        self.assertEqual([x["event"]["id"] for x in diversify_visible.call_args.args[0]], [events[0]["id"]])

    def test_semantic_ties_have_the_same_percentile(self):
        from backend.src.core import semantic

        sims = {str(i): float(i // 2) for i in range(semantic.MIN_POOL + 2)}
        forward = semantic.standardize(sims)
        reverse = semantic.standardize(dict(reversed(list(sims.items()))))
        self.assertEqual(forward["0"]["pct"], forward["1"]["pct"])
        self.assertEqual(forward["0"]["pct"], reverse["0"]["pct"])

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
        from datetime import datetime, timedelta, timezone
        from backend.src.core import periods
        now_naive = lambda: datetime.now(timezone.utc).replace(tzinfo=None)
        old = periods._latest["news"]
        try:
            periods.set_latest_news(now_naive() - timedelta(days=10))
            self.assertLess(now_naive() - periods.now_utc(), timedelta(days=11))
            self.assertGreater(now_naive() - periods.now_utc(), timedelta(days=9))
            periods.set_latest_news(now_naive() - timedelta(hours=2))  # свежие новости — обычные часы
            self.assertIsNone(periods.news_as_of())
            self.assertLess(now_naive() - periods.now_utc(), timedelta(seconds=5))
        finally:
            periods.set_latest_news(old)

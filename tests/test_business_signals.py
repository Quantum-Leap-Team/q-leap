import unittest
from datetime import date, datetime
from unittest.mock import Mock, patch

from backend.src.agent import headline
from backend.src.core import bank_view, feed
from backend.src.core.business_signals import business_signal, regulatory_dates, risk_explanation
from backend.src.core.ranking import score_event


TODAY = date(2026, 11, 28)
NOTICE = {
    "id": "notice",
    "title": "Для торговли с Китаем вводят проверку платёжных документов",
    "published": "2026-11-25T15:00:00",
    "verified_notice": {
        "country": "Китай",
        "effective_date": "2026-12-05",
        "process": "ваши расчёты с Китаем",
    },
    "effective_dates": ["2026-12-05"],
}


def context(country="Китай", has_fts=True):
    return {
        "company": {
            "fts_countries": [country],
            "profile_flags": {"has_fts": has_fts, "has_credit": True},
        },
        "role": "cfo",
        "exposures": [],
        "counterparties": {},
    }


class BusinessSignalTests(unittest.TestCase):
    def test_verified_notice_requires_matching_company_activity(self):
        ctx = context()
        signal = business_signal(ctx, {"event": NOTICE}, TODAY)
        self.assertEqual(signal["effective_date"], "2026-12-05")
        self.assertEqual(signal["applicability"], "confirmed")
        self.assertIn("С 5 декабря", signal["headline"])
        self.assertIn("ваши расчёты с Китаем", signal["headline"])
        self.assertIn("ваши расчёты с Китаем", signal["effect"])
        for unrelated in [context("Казахстан"), context(has_fts=False)]:
            self.assertIsNone(business_signal(unrelated, {"event": NOTICE}, TODAY))
            self.assertEqual(score_event(unrelated, NOTICE)["relevance"], 0)

    def test_uncertain_legal_date_is_not_an_obligation(self):
        self.assertEqual(regulatory_dates({
            "title": "Внесён законопроект, требования могут вступить в силу",
            "effective_dates": ["2026-12-05"],
        }), [])

    def test_severe_bank_payment_disruption_requires_a_company_channel_and_a_consequence(self):
        event = {"title": "Китайские банки ужесточили проверку платежей", "countries": ["Китай"]}
        for detail, severity in (
            ("Импортёры столкнулись с задержками расчётов до 15 рабочих дней.", "high"),
            ("Импортёры сообщили о задержке критичных платежей.", "high"),
            ("Импортёры сообщили о задержке платежей на два дня.", "risk"),
            ("Импортёры не столкнулись с задержкой критичных платежей.", "risk"),
        ):
            with self.subTest(detail=detail):
                item = {"event": {**event, "summary": detail}, "impact": "risk", "relevance": 99}
                assessment = risk_explanation(item, business_signal(context(), item, TODAY), TODAY)
                self.assertEqual(assessment["severity"], severity)
                self.assertEqual(assessment["applicability"], "conditional")
                if severity == "high":
                    self.assertIn("проходят ли ближайшие платежи через эти банки", assessment["summary"])
                    self.assertEqual(assessment["severity_basis"], detail)
                    self.assertIn("Китай", assessment["applicability_basis"])
                unmatched = business_signal(context("Казахстан"), item, TODAY)
                self.assertEqual(risk_explanation(item, unmatched, TODAY)["severity"], "risk")

    def test_confirmed_deadline_is_not_high_severity_by_itself(self):
        item = {"event": NOTICE, "impact": "risk", "relevance": 99}
        assessment = risk_explanation(item, business_signal(context(), item, TODAY), TODAY)
        self.assertEqual(assessment["severity"], "risk")
        self.assertEqual(assessment["applicability"], "confirmed")
        self.assertTrue(assessment["summary"].startswith("Через 7 дней "))
        self.assertIsNone(assessment["check"])

    def test_reported_supply_disruption_is_high_when_company_exposure_is_confirmed(self):
        ctx = context()
        ctx["exposures"] = [{"factor": "logistics", "channels": [
            {"kind": "product", "evidence": ["FTS_COUNTRY_NAME"], "polarity": -1, "text": "Есть поставки из Китая"},
        ]}]
        item = {"event": {"title": "На границе с Китаем остановка поставок", "countries": ["Китай"],
                          "factors": [{"factor": "logistics", "direction": 1}]},
                "impact": "risk", "reasons": [{"factor": "logistics", "impact": "risk"}]}
        assessment = risk_explanation(item, business_signal(ctx, item, TODAY), TODAY)
        self.assertEqual(assessment["severity"], "high")
        self.assertEqual(assessment["applicability"], "confirmed")
        self.assertIsNone(assessment["check"])

    def test_foreign_rate_cannot_be_personalized_as_russian_borrowing_risk(self):
        ctx = context()
        ctx["exposures"] = [{"factor": "key_rate", "channels": [
            {"kind": "product", "evidence": ["CL_PRODUCT_LOA_MARK"], "polarity": -1, "text": "Есть кредит"},
        ]}]
        event = {
            "title": "Центральный банк Мексики повысил ключевую ставку",
            "factors": [{"factor": "key_rate", "direction": 1}],
        }
        item = {"event": event, "reasons": [{"factor": "key_rate", "impact": "risk"}]}
        self.assertIsNone(business_signal(ctx, item, TODAY))

    def test_confirmed_risk_precedes_an_unverified_item_before_feed_limit(self):
        ctx = context()
        general = {"id": "general", "title": "Общие ожидания рынка", "published": "2026-11-28T08:00:00"}
        ordinary = {**score_event(ctx, general), "event": general, "relevance": 95, "score": 2}
        risk = {**score_event(ctx, NOTICE), "event": NOTICE}
        self.assertLess(risk["score"], ordinary["score"])
        with (
            patch.object(feed, "all_events", return_value=[general, NOTICE]),
            patch.object(feed, "build_context", return_value=ctx),
            patch.object(feed, "rank_events", return_value=[ordinary, risk]),
            patch.object(feed, "now_utc", return_value=datetime(2026, 11, 28, 12)),
        ):
            result = feed.company_feed("company", "cfo", "week", limit=1, use_reranker=False, use_ltr=False)
        self.assertEqual(result["items"][0]["event"]["id"], "notice")
        self.assertTrue(result["items"][0]["priority_risk"])

    def test_calendar_confirms_date_only_for_matching_company(self):
        for ctx, expected in [(context(), True), (context("Казахстан"), False)]:
            with (
                patch.object(bank_view, "all_events", return_value=[NOTICE]),
                patch.object(bank_view, "build_context", return_value=ctx),
            ):
                dates = bank_view._norm_dates("company", TODAY.isoformat(), "2026-12-31", True)
            self.assertEqual(any(item["applicability_confirmed"] for item in dates), expected)

    def test_ai_fallback_only_generates_for_items_without_a_grounded_headline(self):
        general = {"id": "general", "title": "Общие ожидания рынка"}
        trusted = {"event": NOTICE, "business_signal": business_signal(context(), {"event": NOTICE}, TODAY)}
        ordinary = {"event": general}
        llm = Mock(available=True)
        llm.json_call.return_value = (
            {"items": [{"idx": 0, "headline": general["title"]}]},
            {},
        )
        with (
            patch.object(headline, "headlines_enabled", return_value=True),
            patch.object(headline.triage_store, "headline_for", return_value=None) as cached,
            patch.object(headline.triage_store, "save_headlines"),
        ):
            items, pending = headline.apply_headlines(context(), [trusted, ordinary], llm=llm)
        self.assertFalse(pending)
        self.assertEqual(items[0], trusted)
        self.assertIn("ai_headline", items[1])
        self.assertEqual(cached.call_count, 1)
        self.assertEqual(cached.call_args.args[1], general["id"])
        self.assertNotIn(NOTICE["title"], llm.json_call.call_args.args[1])

    def test_headline_rejects_wrong_event_profile_claims_and_unverified_cache(self):
        event = {"id": "reg", "title": "Внесён проект закона о маркировке обуви"}
        item = {"event": event}
        bad = "Закон о маркировке принят и затронет поставки вашей компании"
        llm = Mock(available=True)
        llm.json_call.return_value = ({"items": [{"idx": 0, "headline": bad}]}, {})
        with (
            patch.object(headline, "headlines_enabled", return_value=True),
            patch.object(headline.triage_store, "headline_for", return_value=bad),
            patch.object(headline.triage_store, "save_headlines") as save,
        ):
            items, pending = headline.apply_headlines(context(), [item], llm=llm)
        self.assertFalse(pending)
        self.assertEqual(items, [item])
        save.assert_not_called()

    def test_generated_headlines_fall_back_when_batch_or_existing_titles_repeat(self):
        shared = "Рост издержек давит на маржу"
        raw = [
            {"event": {"id": "a", "title": "Инфляция в октябре ускорилась до 6,87%"}},
            {"event": {"id": "b", "title": "Годовая инфляция в России ускорилась до 7,17%"}},
            {"event": {"id": "c", "title": "Правила маркировки обуви изменились"}},
            {"event": {"id": "d", "title": "Правила маркировки шин изменились"}},
            {"event": {"id": "e", "title": "Изменился порядок расчёта пошлин"}},
        ]
        generated = {
            "a": shared,
            "b": "РОСТ ИЗДЕРЖЕК — давит на маржу.",
            "c": raw[3]["event"]["title"],
            "e": raw[4]["event"]["title"],
        }
        with (
            patch.object(headline, "headlines_enabled", return_value=True),
            patch.object(headline.triage_store, "headline_for", side_effect=lambda _, event_id: generated.get(event_id)),
        ):
            items, _ = headline.apply_headlines(context(), raw, llm=Mock(available=False))

        self.assertEqual(items[:4], raw[:4])
        self.assertEqual(items[4]["ai_headline"], generated["e"])

    def test_valid_source_headline_cannot_repeat_another_events_business_signal(self):
        title = "Банк меняет условия расчётов"
        items = [
            {"event": {"id": "a", "title": title}},
            {"event": {"id": "b", "title": "Изменился порядок переводов"},
             "business_signal": {"headline": "Банк меняет условия расчётов."}},
        ]
        with (
            patch.object(headline, "headlines_enabled", return_value=True),
            patch.object(headline.triage_store, "headline_for", return_value=title),
        ):
            result, _ = headline.apply_headlines(context(), items, llm=Mock(available=False))
        self.assertNotIn("ai_headline", result[0])

"""Портфельные сигналы, отрасли, дедлайны и периметр доступа."""

from datetime import datetime
import unittest
from unittest.mock import patch

import helpers

from backend.src.api.routes.v2 import companies
from backend.src.api.routes.v2.deps import CURRENT_USER
from backend.src.core import feed
from backend.src.core.taxonomy import SECTION_NAMES


NOW = datetime(2026, 11, 28, 12)
COMPANIES = [{"id": cid, "demo_label": label} for cid, label in (
    ("trade", "Торговая компания"), ("build", "Застройщик"), ("energy", "Энергокомпания"), ("unknown", "Без ОКВЭД"),
)]


def event(eid, title, *, dates=(), published="2026-11-27T18:00:00"):
    return {"id": eid, "title": title, "summary": "", "published": published,
            "factors": [{"factor": "fx_regulation", "direction": 1}], "effective_dates": list(dates)}


def ranked(ev, relevance, impact, factor_impact=None):
    return {"event": ev, "relevance": relevance, "relevance_tier": 2,
            "impact": impact, "score_breakdown": {"feedback_factor": 1.0},
            "why": "В профиле отмечены трансграничные операции",
            "reasons": [{"type": "factor", "factor": "fx_regulation",
                         "text": "В профиле отмечены трансграничные операции", "impact": factor_impact or impact}]}


def context(cid, role):
    section = {"trade": "G", "build": "F", "energy": "D"}.get(cid)
    return {"company": {"id": cid, "section": section, "section_name": SECTION_NAMES.get(section)}, "exposures": []}


class PortfolioOverviewTests(unittest.TestCase):
    def setUp(self):
        feed.invalidate_portfolio_cache()
        self.addCleanup(feed.invalidate_portfolio_cache)

    def snapshot(self, events, hits):
        def rank(ctx, in_window, **kwargs):
            selected = {ev["id"] for ev in in_window}
            return [hit for hit in hits.get(ctx["company"]["id"], []) if hit["event"]["id"] in selected]

        for name, options in (
            ("all_events", {"return_value": events}),
            ("now_utc", {"return_value": NOW}),
            ("utc_now", {"return_value": NOW}),
            ("build_context", {"side_effect": context}),
            ("assess_risk", {"return_value": {"index": 0, "level": "low", "calibrated": True,
                                             "attention": {"risk": 0, "opportunity": 0}}}),
        ):
            self.enterContext(patch.object(feed, name, **options))
        return self.enterContext(patch.object(feed, "rank_events", side_effect=rank))

    def test_priority_uses_full_window_counts_once_and_preserves_both_impacts(self):
        watch = event("watch", "Обсуждение рынков")
        overdue = event("old", "Ограничения действуют", dates=["2026-11-27"])
        near = event("near", "Срок расчётов меняется", dates=["2026-12-05"])
        first = event("first", "Новые сроки валютного контроля", dates=["2026-11-30"])
        older = event("outside", "Более ранняя новость", published="2026-11-17T18:00:00")
        rumor = event("proposal", "Предлагается новый валютный контроль", dates=["2026-11-29"])
        rank = self.snapshot([watch, overdue, near, first, older, rumor], {
            "trade": [ranked(watch, 97, "watch"), ranked(near, 58, "risk"), ranked(overdue, 62, "risk"),
                      ranked(first, 45, "risk"), ranked(rumor, 80, "risk"), ranked(older, 95, "risk")],
            "build": [ranked(watch, 96, "watch"), ranked(first, 47, "opportunity")],
        })
        result = feed.portfolio_feed("demo", COMPANIES, "owner", "week", limit=1)
        self.assertEqual([item["event"]["id"] for item in result["items"]], ["watch"])
        self.assertEqual(result["total"], 5)
        self.assertEqual(result["multi"], 2)
        first_signal, second_signal, third_signal = result["priority_signals"]
        self.assertEqual([first_signal["event_id"], second_signal["event_id"], third_signal["event_id"]],
                         ["first", "near", "proposal"])
        self.assertEqual(first_signal["effective_date"], "2026-11-30")
        self.assertTrue(second_signal["deadline_soon"])
        self.assertIsNone(third_signal["effective_date"])
        self.assertEqual(first_signal["lead_company_id"], "trade")
        self.assertEqual({c["impact"] for c in first_signal["item"]["companies"]}, {"risk", "opportunity"})
        self.assertEqual(first_signal["item"]["strong"], 2)
        self.assertEqual([c["id"] for c in first_signal["risk_companies"]], ["trade"])
        self.assertEqual(first_signal["risk_companies"][0]["applicability"], "conditional")
        self.assertEqual(result["company_risks"], {
            "trade": {"event_id": "proposal", "headline": "Предлагается новый валютный контроль"},
        })
        directions = {group["section"]: group for group in result["directions"]}
        self.assertEqual(directions["G"]["risk"]["event_id"], directions["F"]["opportunity"]["event_id"])
        self.assertEqual(directions["D"]["status"], "no_signals")
        self.assertEqual(directions[None]["status"], "no_data")

        matrix = feed.portfolio_matrix("demo", COMPANIES, "owner", "week", max_events=1)
        self.assertEqual(rank.call_count, len(COMPANIES))
        self.assertEqual(matrix["period"], result["period"])
        self.assertEqual(matrix["factor_cells"]["trade"]["fx_regulation"]["impact"], "risk")
        self.assertEqual(matrix["factor_cells"]["build"]["fx_regulation"]["impact"], "opportunity")
        self.assertTrue(matrix["factor_cells"]["trade"]["fx_regulation"]["why"])
        self.assertEqual(matrix["event_cells"]["build"]["first"]["impact"], "opportunity")

    def test_relevance_orders_non_urgent_risks_before_company_count_breaks_ties(self):
        a = event("a", "Один риск", dates=["2026-12-06"])
        b = event("b", "Несколько компаний")
        c = event("c", "Связь с одной компанией")
        watch = event("watch", "Наблюдение по нескольким юрлицам")
        self.snapshot([a, b, c, watch, a], {
            "trade": [ranked(a, 95, "risk"), ranked(b, 60, "risk"), ranked(c, 60, "risk"), ranked(watch, 99, "watch")],
            "energy": [ranked(b, 45, "opportunity"), ranked(watch, 99, "watch")],
        })
        result = feed.portfolio_feed("demo", COMPANIES, "owner", "week")
        self.assertEqual([signal["event_id"] for signal in result["priority_signals"]], ["a", "b", "c"])
        self.assertFalse(result["priority_signals"][0]["deadline_soon"])

    def test_factor_impact_is_scoped_to_factor_and_weak_risk_is_not_a_priority(self):
        card = event("one", "Условия платежей")
        self.snapshot([card], {"trade": [ranked(card, 44, "risk", "opportunity")]})
        portfolio = feed.portfolio_feed("demo", COMPANIES, "owner", "week")
        self.assertEqual(portfolio["status"], "ready")
        self.assertEqual(portfolio["priority_signals"], [])
        self.assertEqual(portfolio["directions"][0]["status"], "no_signals")

        matrix = feed.portfolio_matrix("demo", COMPANIES, "owner", "week")
        self.assertEqual(matrix["event_cells"]["trade"]["one"]["impact"], "risk")
        self.assertEqual(matrix["factor_cells"]["trade"]["fx_regulation"]["impact"], "opportunity")

    def test_empty_window_is_no_data(self):
        self.snapshot([], {})
        portfolio = feed.portfolio_feed("demo", COMPANIES, "owner", "week")
        self.assertEqual(portfolio["status"], "no_data")
        self.assertTrue(all(group["status"] == "no_data" for group in portfolio["directions"]))
        matrix = feed.portfolio_matrix("demo", COMPANIES, "owner", "week")
        self.assertEqual(matrix["factors"], [])
        self.assertEqual(matrix["events"], [])

    def test_routes_preserve_the_company_perimeter(self):
        account = CURRENT_USER.set("petrova")
        self.addCleanup(CURRENT_USER.reset, account)
        self.snapshot([], {})
        with patch.object(companies, "_portfolio_feedback", return_value={}):
            portfolio = helpers.run(companies.portfolio(period="week", limit=1))
            matrix = helpers.run(companies.portfolio_risk_matrix(period="week", max_events=6, max_factors=6))
        visible = {c["id"] for c in companies.user_companies()}
        self.assertEqual({c["id"] for c in portfolio["companies"]}, visible)
        self.assertEqual({cid for d in portfolio["directions"] for cid in d["company_ids"]}, visible)
        self.assertEqual({c["id"] for c in matrix["companies"]}, visible)

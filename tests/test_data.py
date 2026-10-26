"""Данные кейса: профили компаний, контекст компании, изоляция синтетических событий."""

import unittest

import helpers

helpers.setup_env()

from backend.src.core.context import build_context
from backend.src.core.data import LARGE_BUSINESS_REVENUE, get_store
from backend.src.core.news_service import all_events


class DataTests(unittest.TestCase):
    def test_large_business_threshold(self):
        df = get_store().profiles
        self.assertEqual(LARGE_BUSINESS_REVENUE, 15_000_000_000)
        big = df[df["is_large_business"]]
        self.assertTrue(((big["REVENUE_COMPANY"].fillna(0) >= 15e9) | (big["group_revenue"].fillna(0) >= 15e9)).all())

    def test_no_self_loops_and_fts_not_product(self):
        s = get_store()
        for uid, sup in list(s.suppliers.items())[:500]:
            self.assertNotIn(uid, [c for c, _, _ in sup])
        for prods in s.profiles["bank_products"].head(500):
            self.assertFalse(any("ВЭД" in p for p in prods))


class ContextTests(unittest.TestCase):
    def test_exposures_have_evidence(self):
        uid = get_store().profiles.index[0]
        ctx = build_context(uid, role="cfo")
        self.assertTrue(ctx["exposures"])
        for e in ctx["exposures"]:
            self.assertTrue(0 < e["weight"] <= 1)
            for ch in e["channels"]:
                self.assertTrue(ch["evidence"], ch)

    def test_credit_product_creates_rate_exposure(self):
        df = get_store().profiles
        uid = df[df["CL_PRODUCT_LOA_MARK"] == 1].index[0]
        ctx = build_context(uid)
        kr = next(e for e in ctx["exposures"] if e["factor"] == "key_rate")
        self.assertTrue(any("CL_PRODUCT_LOA_MARK" in ch["evidence"] for ch in kr["channels"]))


class SyntheticIsolationTests(unittest.TestCase):
    def test_related_events_exclude_demo_for_real_news(self):
        from backend.src.agent.tools import find_related_events
        real = next(e for e in all_events() if e.get("kind") == "rss" and e["factors"])
        ctx = build_context(get_store().profiles.index[0])
        rel = find_related_events(real, ctx, k=10)
        self.assertFalse(any(r["event"].get("is_synthetic") for r in rel))

"""Тесты продуктовых фич Q-Leap: Holding Risk Matrix, Peer Benchmark, Counterparty Drilldown,
History Search & Filters, Historical Precedents и OpenAPI-категории."""

from datetime import datetime, timedelta, timezone
import unittest
from unittest.mock import patch

import helpers

helpers.setup_env()

from backend.src.agent.insight_agent import InsightAgent
from backend.src.agent.tools import REGISTRY, find_historical_precedents
from backend.src.api.main import app
from backend.src.api.routes.v2 import assistant as api_assistant, companies as api_companies, reports as api_reports
from backend.src.core.companies import build_context, counterparty_detail, sector_benchmark
from backend.src.core.feed import portfolio_matrix
from backend.src.core.news_service import all_events
from backend.src.core.users import demo_users


class HoldingMatrixTests(unittest.TestCase):
    def test_portfolio_matrix_structure_and_money_at_risk(self):
        user = demo_users()[0]
        comps = user["companies"]
        res = portfolio_matrix(user["login"], comps, user["role"], period="all", demo=True, max_events=6, max_factors=6)
        self.assertEqual(len(res["companies"]), len(comps))
        self.assertGreater(len(res["factors"]), 0)
        self.assertGreater(len(res["events"]), 0)
        for c in res["companies"]:
            self.assertIn(c["id"], res["factor_cells"])
            self.assertIn(c["id"], res["event_cells"])
            self.assertGreaterEqual(c["total_at_risk_rub_m"], 0.0)
        # API route wrapper
        api_res = helpers.run(api_companies.portfolio_risk_matrix(period="all", demo=True, max_events=6, max_factors=6))
        self.assertEqual(len(api_res["companies"]), len(comps))


class BenchmarkAndCounterpartyTests(unittest.TestCase):
    def test_sector_benchmark_returns_peers_and_percentile(self):
        uid = demo_users()[0]["companies"][0]["id"]
        b = sector_benchmark(uid)
        self.assertEqual(b["company_id"], uid)
        self.assertGreater(b["peer_count"], 0)
        self.assertGreaterEqual(b["revenue_percentile"], 0)
        self.assertLessEqual(b["revenue_percentile"], 100)
        self.assertIsInstance(b["product_benchmarks"], list)
        self.assertGreater(len(b["product_benchmarks"]), 0)
        # API route
        api_b = helpers.run(api_companies.company_benchmark(uid))
        self.assertEqual(api_b["company_id"], uid)

    def test_counterparty_detail_valid_and_missing(self):
        from fastapi import HTTPException

        uid = demo_users()[0]["companies"][0]["id"]
        ctx = build_context(uid)
        candidates = (
            ctx["counterparties"]["suppliers"]
            + ctx["counterparties"]["customers"]
            + ctx["company"]["group"]["members"]
        )
        self.assertGreater(len(candidates), 0, "Expected at least one counterparty or group member for demo company")
        cp_id = candidates[0]["id"]

        detail = counterparty_detail(uid, cp_id, period="all", demo=True)
        self.assertIsNotNone(detail)
        self.assertEqual(detail["id"], cp_id)
        self.assertIn(detail["concentration"], {"high", "medium", "normal"})
        self.assertIsInstance(detail["exposed_factors"], list)
        self.assertIsInstance(detail["recent_events"], list)

        # Missing counterparty returns None / 404
        self.assertIsNone(counterparty_detail(uid, "U_NON_EXISTENT_999999"))
        with self.assertRaises(HTTPException) as cm:
            helpers.run(api_companies.company_counterparty_detail(uid, "U_NON_EXISTENT_999999"))
        self.assertEqual(cm.exception.status_code, 404)


class HistorySearchAndFiltersTests(unittest.TestCase):
    def _sample_data(self):
        now = datetime.now(timezone.utc)
        uid = demo_users()[0]["companies"][0]["id"]
        uid2 = demo_users()[0]["companies"][1]["id"]
        insights = [
            {
                "id": "ins_1",
                "company_id": uid,
                "created_at": (now - timedelta(days=1)).isoformat(),
                "headline": "Повышение ключевой ставки ЦБ увеличит стоимость долга",
                "impact": "risk",
                "role_label": "Финансовый директор",
                "mode": "llm",
                "event": {"title": "Банк России повысил ключевую ставку до 21%", "source_tag": "ЦБ РФ", "link": ""},
            },
            {
                "id": "ins_2",
                "company_id": uid,
                "created_at": (now - timedelta(days=12)).isoformat(),
                "headline": "Субсидии на модернизацию производства открывают окно возможностей",
                "impact": "opportunity",
                "role_label": "Генеральный директор",
                "mode": "deterministic",
                "event": {"title": "Минпромторг расширил льготные программы", "source_tag": "Интерфакс", "link": ""},
            },
            {
                "id": "ins_3",
                "company_id": uid2,
                "created_at": (now - timedelta(days=45)).isoformat(),
                "headline": "Смешанный эффект ослабления юаня на импорт",
                "impact": "mixed",
                "role_label": "Казначей",
                "mode": "llm",
                "event": {"title": "Курс юаня изменился на торгах", "source_tag": "Прайм", "link": ""},
            },
        ]
        briefs = [
            {
                "type": "brief",
                "id": "br_1",
                "company_id": uid,
                "created_at": (now - timedelta(days=2)).isoformat(),
                "title": "Недельная сводка: ключевая ставка и импорт",
                "period": "week",
                "period_label": "Неделя",
                "events": 5,
                "mode": "llm",
            },
        ]
        return uid, uid2, insights, briefs

    def test_history_search_and_filters(self):
        uid, uid2, insights, briefs = self._sample_data()
        from backend.src.agent import report_history

        with (
            patch.object(report_history, "iter_insights", return_value=insights),
            patch.object(report_history, "iter_briefs", return_value=briefs),
            patch.object(api_reports, "visible_companies", return_value={uid, uid2}),
        ):
            all_res = helpers.run(api_reports.history(limit=50))
            self.assertEqual(all_res["total"], 4)
            self.assertEqual(all_res["total_all"], 4)
            self.assertEqual(all_res["counts"], {"all": 4, "insight": 3, "brief": 1})

            # Multi-word search across headline + source
            q_res = helpers.run(api_reports.history(q="ключевой цб", limit=50))
            self.assertEqual([x["id"] for x in q_res["items"]], ["ins_1"])
            self.assertEqual(q_res["total_all"], 4)

            # Kind filter preserves counts across types
            br_res = helpers.run(api_reports.history(kind="brief", limit=50))
            self.assertEqual([x["id"] for x in br_res["items"]], ["br_1"])
            self.assertEqual(br_res["counts"], {"all": 4, "insight": 3, "brief": 1})

            # Impact=risk includes both risk and mixed
            risk_res = helpers.run(api_reports.history(impact="risk", limit=50))
            self.assertEqual({x["id"] for x in risk_res["items"]}, {"ins_1", "ins_3"})

            # Mode filter
            det_res = helpers.run(api_reports.history(mode="deterministic", limit=50))
            self.assertEqual([x["id"] for x in det_res["items"]], ["ins_2"])

            # Days filter (last 7 days -> ins_1 and br_1)
            d7_res = helpers.run(api_reports.history(days=7, limit=50))
            self.assertEqual({x["id"] for x in d7_res["items"]}, {"ins_1", "br_1"})

            # Company filter
            c2_res = helpers.run(api_reports.history(company_id=uid2, limit=50))
            self.assertEqual([x["id"] for x in c2_res["items"]], ["ins_3"])

    def test_assist_works_without_bound_company(self):
        res = helpers.run(
            api_assistant.assist(
                api_assistant.AssistIn(company_id=None, question="Что банк ожидает по курсу рубля?")
            )
        )
        self.assertIsNone(res["company_id"])
        self.assertIn("answer", res)
        self.assertGreater(len(res["sources"]), 0)

    def test_assistant_uses_session_role_even_when_request_specifies_another(self):
        with patch.object(api_assistant, "assist_answer", return_value={}) as answer:
            helpers.run(api_assistant.assist(api_assistant.AssistIn(question="Какие ставки сейчас?", role="owner")))
        self.assertEqual(answer.call_args.kwargs["role"], demo_users()[0]["role"])


class HistoricalPrecedentsAndOpenAPITests(unittest.TestCase):
    def test_find_historical_precedents_tool_registered_and_runs(self):
        self.assertIn("find_historical_precedents", REGISTRY.tools)
        res = find_historical_precedents(["key_rate", "fx_rub"], k=2)
        self.assertIsInstance(res, list)
        self.assertLessEqual(len(res), 2)
        for item in res:
            self.assertIn("title", item)
            self.assertIn("excerpt", item)
            self.assertGreater(len(item["excerpt"]), 20)

    def test_insight_contains_historical_precedents_field(self):
        uid = demo_users()[0]["companies"][0]["id"]
        ev = next(e for e in all_events(include_demo=True) if e.get("factors"))
        out = InsightAgent().run(uid, ev["id"], role="cfo")
        self.assertIn("historical_precedents", out)
        self.assertIsInstance(out["historical_precedents"], list)

    def test_openapi_excludes_alerts_and_exposes_history_filters(self):
        schema = app.openapi()
        tags = {t["name"] for t in schema.get("tags", [])}
        self.assertNotIn("Alerts & Watchlists", tags)
        self.assertNotIn("/api/v2/alerts/rules", schema["paths"])
        self.assertNotIn("/api/v2/alerts/evaluate", schema["paths"])
        self.assertIn("/api/v2/portfolio/matrix", schema["paths"])
        self.assertIn("/api/v2/companies/{uid}/benchmark", schema["paths"])
        self.assertIn("/api/v2/companies/{uid}/counterparty/{cp_id}", schema["paths"])
        self.assertIn("/api/v2/companies/{uid}/profile-overrides", schema["paths"])
        hist_params = {p["name"] for p in schema["paths"]["/api/v2/history"]["get"].get("parameters", [])}
        for param in ("q", "kind", "impact", "mode", "days", "company_id"):
            self.assertIn(param, hist_params)

    def test_profile_overrides_update_context_and_flags(self):
        import tempfile
        from pathlib import Path
        from unittest import mock
        from backend.src.core import context as core_context

        uid = demo_users()[0]["companies"][0]["id"]
        with tempfile.TemporaryDirectory() as d:
            tmp_file = Path(d) / "overrides.json"
            core_context.reset_overrides_cache()
            with mock.patch.object(core_context, "OVERRIDES_FILE", tmp_file):
                core_context.save_profile_overrides(uid, {
                    "has_credit": True,
                    "floating_rate": True,
                    "has_fts": True,
                    "has_china_fts": True,
                    "import_share_pct": 45,
                    "key_costs": ["logistics", "energy_fuel"],
                })
                ctx = core_context.build_context(uid)
                flags = ctx["company"]["profile_flags"]
                self.assertTrue(ctx["company"]["has_user_overrides"])
                self.assertTrue(flags["has_credit"])
                self.assertTrue(flags["floating_rate"])
                self.assertTrue(flags["has_fts"])
                self.assertTrue(flags["has_china_fts"])
                exp_factors = {e["factor"] for e in ctx["exposures"]}
                self.assertIn("fx_cny", exp_factors)
                self.assertIn("logistics", exp_factors)
                core_context.save_profile_overrides(uid, {})
                ctx_clean = core_context.build_context(uid)
                self.assertFalse(ctx_clean["company"]["has_user_overrides"])
            core_context.reset_overrides_cache()

    def test_living_stories_group_unfolding_events(self):
        from backend.src.core.feed import collapse_living_stories

        items = [
            {
                "relevance": 78,
                "impact": "risk",
                "event": {
                    "id": "e1",
                    "title": "ЦБ РФ сохранил ключевую ставку на уровне 16%",
                    "published": "2026-11-22T10:00:00",
                    "source_tag": "ЦБ РФ",
                    "factors": [{"factor": "key_rate", "label": "Ставка"}],
                },
            },
            {
                "relevance": 64,
                "impact": "risk",
                "event": {
                    "id": "e2",
                    "title": "Банк России допустил повышение ключевой ставки в декабре",
                    "published": "2026-11-23T14:00:00",
                    "source_tag": "РБК",
                    "factors": [{"factor": "key_rate", "label": "Ставка"}],
                },
            },
            {
                "relevance": 55,
                "impact": "opportunity",
                "event": {
                    "id": "e3",
                    "title": "Цены на нефть Brent поднялись выше 82 долларов",
                    "published": "2026-11-23T12:00:00",
                    "source_tag": "Интерфакс",
                    "factors": [{"factor": "oil_gas", "label": "Нефть/газ"}],
                },
            },
        ]
        grouped, merged = collapse_living_stories(items)
        self.assertEqual(merged, 1)
        self.assertEqual(len(grouped), 2)
        self.assertIn("story", grouped[0])
        self.assertEqual(grouped[0]["story"]["count"], 2)
        self.assertEqual(grouped[0]["story"]["updates"][0]["id"], "e2")

        # Не склеиваем: демо + реал, зарубежный ЦБ + ЦБ РФ, общие слова («товаров и услуг»)
        noisy = [
            {
                "relevance": 80,
                "impact": "risk",
                "event": {
                    "id": "ru_cbr",
                    "title": "Банк России сохранил ключевую ставку на уровне 14%",
                    "published": "2026-10-23T10:30:00",
                    "factors": [{"factor": "key_rate"}],
                },
            },
            {
                "relevance": 60,
                "impact": "watch",
                "event": {
                    "id": "tr_cbr",
                    "title": "Центробанк Турции снизил ключевую ставку до 36%",
                    "published": "2026-10-22T11:20:00",
                    "factors": [{"factor": "key_rate"}],
                },
            },
            {
                "relevance": 70,
                "impact": "risk",
                "event": {
                    "id": "demo_cny",
                    "title": "Курс юаня превысил 12,5 рубля",
                    "published": "2026-10-21T15:30:00",
                    "is_synthetic": True,
                    "factors": [{"factor": "fx_cny"}],
                },
            },
            {
                "relevance": 65,
                "impact": "watch",
                "event": {
                    "id": "real_cny",
                    "title": "Вмененная ставка валютного свопа овернайт в юанях",
                    "published": "2026-10-23T14:00:00",
                    "is_synthetic": False,
                    "factors": [{"factor": "fx_cny"}],
                },
            },
            {
                "relevance": 50,
                "impact": "watch",
                "event": {
                    "id": "mp_1",
                    "title": "Комитет СФ обсудит проблему некачественных товаров и услуг на маркетплейсах",
                    "published": "2026-10-24T08:50:00",
                    "factors": [{"factor": "competition"}],
                },
            },
            {
                "relevance": 48,
                "impact": "watch",
                "event": {
                    "id": "ai_2",
                    "title": "Названо число россиян, доверяющих нейросетям при выборе товаров и услуг",
                    "published": "2026-10-24T10:07:00",
                    "factors": [{"factor": "competition"}],
                },
            },
        ]
        g_noisy, m_noisy = collapse_living_stories(noisy)
        self.assertEqual(m_noisy, 0)
        self.assertEqual(len(g_noisy), 6)

        older_decision = {**noisy[0], "event": {**noisy[0]["event"], "id": "prior_cbr",
                                               "published": "2026-09-11T10:30:00"}}
        self.assertEqual(collapse_living_stories([noisy[0], older_decision])[1], 0)

    def test_taxonomy_upgrades_domains_cyber_compliance_fuel_and_countries(self):
        from backend.src.core.events import classify
        from backend.src.core.ranking import score_event
        from backend.src.core.taxonomy import FACTOR_DOMAINS, FACTORS

        # 1. Двухуровневая иерархия доменов
        self.assertGreaterEqual(len(FACTOR_DOMAINS), 5)
        for fid, meta in FACTORS.items():
            self.assertIn(meta.get("domain"), FACTOR_DOMAINS, f"Фактор {fid} без корректного domain")

        # 2. Кибератака/утечка — это cyber_risk (риск), а не digital (возможность!)
        ev_cyber = classify("Массовая кибератака и утечка персональных данных грозит оборотным штрафом")
        cyber_factors = [f["factor"] for f in ev_cyber["factors"]]
        self.assertIn("cyber_risk", cyber_factors)
        self.assertNotIn("digital", cyber_factors)

        # 3. Комплаенс и маркировка «Честный ЗНАК»
        ev_comp = classify("В России вводится обязательная маркировка товаров Честный ЗНАК для новой категории")
        self.assertIn("compliance_legal", [f["factor"] for f in ev_comp["factors"]])

        # 4. Дизельное топливо не задваивает oil_gas
        ev_fuel = classify("Цены на дизельное топливо и бензин на бирже выросли на 9%")
        fuel_factors = [f["factor"] for f in ev_fuel["factors"]]
        self.assertIn("energy_fuel", fuel_factors)
        self.assertNotIn("oil_gas", fuel_factors)

        # 5. Динамическое сопоставление любой страны ВЭД (например, Турция)
        ev_tr = classify("Банки Турции ужесточили проверки трансграничных платежей за импорт")
        self.assertIn("Турция", ev_tr["countries"])
        mock_ctx = {
            "company": {
                "id": "U_TR",
                "okved_code": "46.90",
                "okved": "Оптовая торговля",
                "section": "G",
                "fts_countries": ["Турция"],
                "group": {"members": []},
            },
            "exposures": [],
            "counterparties": {"suppliers": [], "customers": []},
        }
        sc = score_event(mock_ctx, ev_tr)
        self.assertTrue(any(r["type"] == "country" for r in sc["reasons"]))
        self.assertTrue(sc["specific"])

    def test_p0_pdf_disclaimer_portfolio_role_and_group_revenue(self):
        from backend.src.core.bank_view import rate_view
        from backend.src.core.context import build_context
        from backend.src.core.feed import portfolio_feed
        from backend.src.core.pdf_report import insight_pdf

        uid = demo_users()[0]["companies"][0]["id"]
        ctx = build_context(uid, role="ceo")
        self.assertIn("effective_revenue", ctx["company"])
        self.assertGreater(ctx["company"]["effective_revenue"], 0)

        pf_ceo = portfolio_feed("ivanov", demo_users()[0]["companies"][:2], "ceo", "week", demo=True, limit=10)
        pf_acc = portfolio_feed("ivanov", demo_users()[0]["companies"][:2], "accountant", "week", demo=True, limit=10)
        self.assertEqual(pf_ceo["companies"][0]["role"], "ceo")
        self.assertEqual(pf_acc["companies"][0]["role"], "accountant")

        rv = rate_view()
        if rv:
            self.assertIn("Позиция ЦМИ Альфа-Банка", rv)

        ev = next(e for e in all_events(include_demo=True) if e.get("factors"))
        ins = InsightAgent().run(uid, ev["id"], role="cfo")
        pdf_bytes = insight_pdf(ins)
        self.assertTrue(pdf_bytes.startswith(b"%PDF"))

    def test_p1_role_divergence_and_fx_revenue_override(self):
        import tempfile
        from pathlib import Path
        from unittest import mock
        from backend.src.core import context as core_context
        from backend.src.core.ranking import score_event

        uid = demo_users()[0]["companies"][0]["id"]
        fx_ev = next(
            e
            for e in all_events(include_demo=True)
            if any(f.get("factor") in ("fx_rub", "fx_cny") for f in (e.get("factors") or []))
        )
        with tempfile.TemporaryDirectory() as d:
            tmp_file = Path(d) / "overrides.json"
            core_context.reset_overrides_cache()
            with mock.patch.object(core_context, "OVERRIDES_FILE", tmp_file):
                core_context.save_profile_overrides(
                    uid,
                    {
                        "trade_mode": "export",
                        "currencies": ["CNY", "USD"],
                        "fx_revenue_share_pct": 40,
                    },
                )
                ctx = core_context.build_context(uid, role="treasurer")
                self.assertEqual(
                    ctx["company"]["user_overrides"]["fx_revenue_share_pct"], 40
                )
                ins_tr = InsightAgent().run(uid, fx_ev["id"], role="treasurer")
                self.assertNotIn(
                    "Какая доля выручки валютная?",
                    ins_tr.get("open_questions") or [],
                )
                non_prod = [a for a in ins_tr.get("actions", []) if not a.get("product")]
                if any(a.get("owner_role") == "treasurer" for a in non_prod):
                    self.assertEqual(non_prod[0].get("owner_role"), "treasurer")
            core_context.reset_overrides_cache()

        # Проверяем веса на двух фиксированных событиях до фильтрации и объединения карточек.
        demo_events = {event["id"]: event for event in all_events() if event["kind"] == "demo"}
        fx_event = demo_events["ev_648f394db5"]
        retail_event = demo_events["ev_6f9d06d42a"]
        acc = core_context.build_context(uid, role="accountant")
        tr = core_context.build_context(uid, role="treasurer")

        def role_weight(ctx, event):
            return score_event(ctx, event)["score_breakdown"]["role_channel_raw"]

        self.assertGreater(role_weight(tr, fx_event), role_weight(acc, fx_event))
        # Импортёр из демо-набора может работать вне торговли: тогда розничная
        # новость неприменима к нему и оба веса закономерно равны нулю.
        retail_uid = helpers.pick_company(("47",))
        self.assertIsNotNone(retail_uid, "Для проверки розничного спроса нужна торговая компания")
        retail_acc = core_context.build_context(retail_uid, role="accountant")
        retail_tr = core_context.build_context(retail_uid, role="treasurer")
        self.assertGreater(role_weight(retail_tr, retail_event), 0)
        self.assertGreater(role_weight(retail_acc, retail_event), role_weight(retail_tr, retail_event))


if __name__ == "__main__":
    unittest.main()

"""Привязка утверждений к источникам: несуществующие ссылки, числа без опоры, позиция банка без отчёта ЦМИ."""

import unittest

import helpers

helpers.setup_env()

from backend.src.agent.grounding import check_claims, meta_text, numbers

REGISTRY = {
    "N1": {"type": "news", "title": "ЦБ сохранил ставку", "text": "Банк России сохранил ключевую ставку 14,00%."},
    "B1": {"type": "bank_research", "title": "Ключевая ставка", "date": "2026-09-11", "text": "Ожидаем паузу до конца года."},
    "R1": {"type": "related_news", "title": "Инфляция", "text": "Годовая инфляция замедлилась до 6,8%."},
}


def claim(text, evidence):
    return {"text": text, "evidence": list(evidence)}


class GroundingTests(unittest.TestCase):
    def test_numbers_are_canonical_and_skip_years_and_small_counts(self):
        self.assertEqual(numbers("ставка 14,0% на 2 месяца в 2026 году"), {"14"})
        self.assertIn("11.09", numbers(meta_text(REGISTRY["B1"])))

    def test_unknown_reference_is_dropped(self):
        x = claim("Ставка сохранена.", ["N1", "B99"])
        issues, _ = check_claims([("why_it_matters", [x])], REGISTRY)
        self.assertEqual(x["evidence"], ["N1"])
        self.assertIn("BAD_EVIDENCE_ID", [i["code"] for i in issues])

    def test_claim_without_sources(self):
        issues, stats = check_claims([("why_it_matters", [claim("Что-то важное.", ["X9"])])], REGISTRY)
        self.assertIn("NO_EVIDENCE", [i["code"] for i in issues])
        self.assertEqual(stats["supported"], 0)

    def test_unsupported_number_is_marked(self):
        x = claim("Ставка выросла до 21%.", ["N1"])
        issues, _ = check_claims([("consequences", [x])], REGISTRY)
        self.assertTrue(x.get("_unsupported"))
        self.assertEqual(issues[0]["code"], "UNSUPPORTED_NUMBER")

    def test_number_from_another_source_adds_the_reference(self):
        x = claim("Инфляция 6,8% поддерживает паузу.", ["N1"])
        issues, stats = check_claims([("why_it_matters", [x])], REGISTRY)
        self.assertIn("R1", x["evidence"])
        self.assertEqual((issues, stats["supported"]), ([], 1))

    def test_bank_view_must_cite_bank_research(self):
        issues, _ = check_claims([("bank_view", [claim("Банк ждёт паузу.", ["N1"])])], REGISTRY)
        self.assertIn("BANK_ORIGIN", [i["code"] for i in issues])

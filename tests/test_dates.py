"""Гибридные даты начала действия (задача хаба #37): правила → косинус → валидатор → только подтверждённые."""

import unittest
from unittest import mock

import helpers

helpers.setup_env()

from backend.src.core import dates


class StrongRuleTests(unittest.TestCase):
    def test_strong_marker_confirms_any_date_in_sentence(self):
        with mock.patch.object(dates, "_sim_ready", return_value=False):
            confirmed, review = dates.extract_effective("Закон вступит в силу 1 марта 2027 года.", "2026-11-01")
        self.assertEqual(confirmed, ["2027-03-01"])
        self.assertEqual(review, [])

    def test_plain_meeting_date_is_not_a_candidate(self):
        with mock.patch.object(dates, "_sim_ready", return_value=False):
            confirmed, review = dates.extract_effective("Заседание совета директоров пройдёт 1 марта 2027.", "2026-11-01")
        self.assertEqual((confirmed, review), ([], []))


class WeakCandidateTests(unittest.TestCase):
    TEXT = "Регулятор повышает тарифы с 1 марта."
    PUBLISHED = "2026-11-01"  # год не указан → ближайший март после публикации = 2027

    def test_semantic_unavailable_keeps_candidate_for_llm(self):
        with mock.patch.object(dates, "_sim_ready", return_value=False):
            confirmed, review = dates.extract_effective(self.TEXT, self.PUBLISHED)
        self.assertEqual(confirmed, [])
        self.assertEqual(review, ["2027-03-01"])

    def test_similarity_above_threshold_confirms(self):
        with mock.patch.object(dates, "_sim_ready", return_value=True), \
                mock.patch.object(dates, "_cosine", return_value=dates.SIM_HI + 0.01):
            confirmed, review = dates.extract_effective(self.TEXT, self.PUBLISHED)
        self.assertEqual(confirmed, ["2027-03-01"])
        self.assertEqual(review, [])

    def test_similarity_below_threshold_rejects(self):
        with mock.patch.object(dates, "_sim_ready", return_value=True), \
                mock.patch.object(dates, "_cosine", return_value=dates.SIM_LO - 0.01):
            confirmed, review = dates.extract_effective(self.TEXT, self.PUBLISHED)
        self.assertEqual((confirmed, review), ([], []))

    def test_gray_zone_goes_to_review(self):
        with mock.patch.object(dates, "_sim_ready", return_value=True), \
                mock.patch.object(dates, "_cosine", return_value=(dates.SIM_LO + dates.SIM_HI) / 2):
            confirmed, review = dates.extract_effective(self.TEXT, self.PUBLISHED)
        self.assertEqual(confirmed, [])
        self.assertEqual(review, ["2027-03-01"])

    def test_env_switch_disables_semantics(self):
        import os
        with mock.patch.dict(os.environ, {"QLEAP_DATE_SIM": "0"}), \
                mock.patch.object(dates, "_cosine") as cosine:
            confirmed, review = dates.extract_effective(self.TEXT, self.PUBLISHED)
        self.assertEqual(review, ["2027-03-01"])
        cosine.assert_not_called()


class ValidatorTests(unittest.TestCase):
    def test_past_date_is_discarded(self):
        with mock.patch.object(dates, "_sim_ready", return_value=True), \
                mock.patch.object(dates, "_cosine", return_value=1.0):
            confirmed, review = dates.extract_effective("Тарифы повышают с 1 марта 2019.", "2026-11-01")
        self.assertEqual((confirmed, review), ([], []))

    def test_horizon_two_years_is_kept_and_beyond_discarded(self):
        with mock.patch.object(dates, "_sim_ready", return_value=True), \
                mock.patch.object(dates, "_cosine", return_value=1.0):
            confirmed, _ = dates.extract_effective("Ставки повышают с 1 марта 2028.", "2026-11-01")
            beyond, _ = dates.extract_effective("Ставки повышают с 1 марта 2029.", "2026-11-01")
        self.assertEqual(confirmed, ["2028-03-01"])  # ~1.4 года — в горизонте
        self.assertEqual(beyond, [])               # ~2.3 года — за горизонтом

    def test_at_most_three_dates(self):
        text = ("Тарифы повышают с 1 марта 2027 и с 1 апреля 2027, налоги повышают с 1 мая 2027, "
                "сборы повышают с 1 июня 2027.")
        with mock.patch.object(dates, "_sim_ready", return_value=True), \
                mock.patch.object(dates, "_cosine", return_value=dates.SIM_HI + 0.01):
            confirmed, _ = dates.extract_effective(text, "2026-11-01")
        self.assertEqual(confirmed, ["2027-03-01", "2027-04-01", "2027-05-01"])

    def test_legacy_api_returns_confirmed_only(self):
        with mock.patch.object(dates, "_sim_ready", return_value=False):
            self.assertEqual(dates.effective_dates("Закон вступит в силу 1 марта 2027.", "2026-11-01"),
                             ["2027-03-01"])


if __name__ == "__main__":
    unittest.main()

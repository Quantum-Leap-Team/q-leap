"""Тесты русской морфологии (pymorphy3), Natasha NER, матрицы 546 ОКВЭД и семантических факторов BGE-M3."""

import unittest
import numpy as np

import helpers

helpers.setup_env()

from backend.src.core import semantic
from backend.src.core.dedup import cluster
from backend.src.core.events import classify
from backend.src.core.ranking import score_event
from backend.src.core.ru_nlp import canonical_org, extract_entities, lemmatize_word, resolve_regions_and_countries
from backend.src.core.tokenizer import _tokens


class Pymorphy3AndNatashaTests(unittest.TestCase):
    def test_pymorphy3_lemmatizes_irregular_russian_forms(self):
        self.assertEqual(lemmatize_word("судов"), "судно")
        self.assertEqual(lemmatize_word("льда"), "лед")
        self.assertEqual(lemmatize_word("займов"), "заем")
        self.assertEqual(lemmatize_word("ключевую"), "ключевой")
        # Проектные проектировщики/проектирование и однокоренные пары в _tokens
        self.assertIn("молоко", _tokens("Производители молочной продукции"))
        self.assertIn("нефть", _tokens("Модернизация нефтепереработки"))
        self.assertIn("переработка", _tokens("Модернизация нефтепереработки"))

    def test_natasha_ner_extracts_organizations_regions_and_countries(self):
        known_regions = ("Республика Татарстан", "Свердловская область", "Кемеровская область", "Москва", "Московская область")
        text = (
            "ПАО «Северсталь» и Минфин обсудили экспорт проката через порты Турции, "
            "а предприятия в Кузбассе и под Екатеринбургом получат субсидии."
        )
        ent = extract_entities(text)
        self.assertIn("северсталь", ent["orgs"])
        self.assertEqual(canonical_org("ПАО «Северсталь»"), "северсталь")

        regs, countries, _ = resolve_regions_and_countries(text, text, known_regions)
        self.assertIn("Кемеровская область", regs)
        self.assertIn("Свердловская область", regs)
        self.assertIn("Турция", countries)

        card = classify(
            "Предприятия в Татарстане нарастили экспорт продукции в Казахстан",
            "Отгрузки выросли на 18%.",
            regions=known_regions,
        )
        self.assertIn("Республика Татарстан", card["regions"])
        self.assertIn("Казахстан", card["countries"])

    def test_natasha_org_conflict_prevents_false_dedup_merge(self):
        a = classify("ПАО «Северсталь» увеличило выпуск металлопроката на 10%", "")
        b = classify("ПАО «НЛМК» увеличило выпуск металлопроката на 10%", "")
        a["id"], b["id"] = "e_sev", "e_nlmk"
        cluster([a, b])
        self.assertIsNone(b.get("duplicate_of"))


class BgeOkvedMatrixAndSemanticFactorsTests(unittest.TestCase):
    def test_okved_546_matrix_matches_top_okveds_and_boosts_ranking(self):
        ev = classify("Вендоры корпоративного софта повысили цены на лицензии на 15%", "")
        key = semantic._key(semantic.event_text(ev))

        prev_okved = dict(semantic._okved_index)
        try:
            # Искусственная матрица (546-подобная выборка из 20 кодов с единичным направлением у 62.01)
            entries = [(f"{10 + i:02d}.10", f"Отрасль {i}", f"отрасль {i}") for i in range(19)]
            entries.append(("62.01", "Разработка компьютерного программного обеспечения", "компьютерного программного обеспечения"))
            mat = np.zeros((20, 8), dtype=np.float32)
            mat[:, 0] = 0.2
            mat[-1] = np.array([1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], dtype=np.float32)

            semantic._okved_index["entries"] = entries
            semantic._okved_index["matrix"] = mat
            semantic._okved_index["code_to_idx"] = {c: idx for idx, (c, _, _) in enumerate(entries)}
            semantic._event_vecs[key] = np.array([1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], dtype=np.float32)

            hits = semantic.top_okveds_for_event(ev)
            self.assertTrue(any(h["code"] == "62.01" for h in hits))
            ev["semantic_okveds"] = hits

            # Проверим, что ranking.py подхватывает semantic_okveds без совпадения слов
            ctx = {
                "company": {"okved_code": "62.01", "okved": "Нестандартное описание профиля без общих слов"},
                "exposures": [],
                "counterparties": {},
            }
            scored = score_event(ctx, ev)
            self.assertGreaterEqual(scored["relevance"], 40)
            self.assertTrue(any(r["type"] == "subsector" for r in scored["reasons"]))
        finally:
            semantic._okved_index.update(prev_okved)
            semantic._event_vecs.pop(key, None)

    def test_semantic_factors_catch_paraphrased_factor_missed_by_regex(self):
        ev = classify("Персонал промышленных заводов массово переходит на вахту с доплатами", "")
        self.assertEqual(ev["factors"], [])  # регулярки не сработали
        key = semantic._key(semantic.event_text(ev))

        prev_fac = dict(semantic._factor_index)
        try:
            fids = list(semantic.FACTOR_PROTOTYPES.keys())
            mat = np.zeros((len(fids), 8), dtype=np.float32)
            mat[:, 0] = 0.15
            labor_idx = fids.index("labor")
            mat[labor_idx] = np.array([1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], dtype=np.float32)

            semantic._factor_index["factors"] = fids
            semantic._factor_index["matrix"] = mat
            semantic._event_vecs[key] = np.array([1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], dtype=np.float32)

            semantic.enrich_events_semantic([ev])
            self.assertTrue(any(f["factor"] == "labor" and f.get("by_embedding") for f in ev["factors"]))
        finally:
            semantic._factor_index.update(prev_fac)
            semantic._event_vecs.pop(key, None)


if __name__ == "__main__":
    unittest.main()

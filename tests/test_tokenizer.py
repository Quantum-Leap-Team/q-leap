"""Тесты улучшенного русского Snowball-стеммера, составных слов и сопоставления деятельности ОКВЭД."""

import pathlib
import re
import unittest

import helpers

helpers.setup_env()

from backend.src.core.activity import matches_activity_name, strip_okved_exclusions
from backend.src.core.events import classify
from backend.src.core.ranking import score_event
from backend.src.core.tokenizer import _stem, _tokens


class StemmerAndTokenizerTests(unittest.TestCase):
    def test_snowball_stemmer_distinguishes_false_prefix_friends_and_unifies_roots(self):
        # Раньше t[:6] склеивал совершенно разные слова с общим префиксом
        self.assertNotEqual(_stem("автомобильный"), _stem("автомойка"))
        self.assertNotEqual(_stem("электроэнергия"), _stem("электроника"))
        self.assertNotEqual(_stem("нефтепровод"), _stem("нефтепереработка"))
        self.assertNotEqual(_stem("лесозаготовка"), _stem("лесозащита"))

        # Однокоренные слова с суффиксами и чередованиями сходятся к единому корню
        self.assertEqual(_stem("молочной"), _stem("молоко"))
        self.assertEqual(_stem("металлургический"), _stem("металлургия"))
        self.assertEqual(_stem("строительный"), _stem("строительство"))
        self.assertEqual(_stem("электронный"), _stem("электроника"))
        self.assertEqual(_stem("программного"), _stem("программа"))

    def test_compound_words_emit_both_whole_stem_and_parts(self):
        comp = set(_tokens("Модернизация нефтепереработки"))
        phrase = set(_tokens("Переработка нефти выросла"))
        self.assertIn("нефтеперераб", comp)
        self.assertTrue({"нефт", "переработ"} <= comp)
        self.assertTrue({"нефт", "переработ"} <= phrase)

    def test_rice_commodity_preserved_while_figure_reference_stripped(self):
        self.assertIn("рис", _tokens("Экспорт риса из Краснодарского края вырос"))
        self.assertEqual(_tokens("график рис. 2: см. выше"), ["график", "выш"])

    def test_slashes_hyphens_and_domain_abbreviations_normalized(self):
        toks = set(_tokens("ж/д тарифы на с/х грузы, e-commerce и b2b-сегмент"))
        self.assertIn("жд", toks)
        self.assertIn("железнодорож", toks)
        self.assertIn("сельск", toks)
        self.assertIn("маркетплейс", toks)
        self.assertIn("b2b", toks)

    def test_no_duplicate_cyrillic_tokenizers_in_backend(self):
        src_dir = pathlib.Path(__file__).resolve().parent.parent / "backend" / "src"
        pattern = re.compile(r"findall\(r\"?\[a-zа-яё0-9\]")
        offenders = [
            str(p.relative_to(src_dir.parent.parent))
            for p in src_dir.rglob("*.py")
            if p.name != "tokenizer.py" and pattern.search(p.read_text(encoding="utf-8"))
        ]
        self.assertEqual(offenders, [])


class OkvedActivityMatchingTests(unittest.TestCase):
    def test_exclusions_after_krome_do_not_produce_false_matches(self):
        name = "Деятельность по финансовой аренде (лизингу/сублизингу) в прочих областях, кроме племенных животных"
        self.assertNotIn("племен", strip_okved_exclusions(name).lower())
        self.assertFalse(
            matches_activity_name(
                name, "64.91.2",
                "Субсидии на разведение племенных животных увеличат на 2 млрд рублей",
                "Минсельхоз расширит поддержку хозяйств с племенными животными.",
                title_context=True, lead_context=True,
            )
        )

    def test_trade_divisions_do_not_dilute_product_anchors(self):
        # «напитки» и «программное обеспечение» встречаются и в производстве, и в 46/47 торговле —
        # раньше они теряли статус якоря из-за breadth > 3
        self.assertTrue(
            matches_activity_name(
                "Торговля оптовая напитками", "46.34",
                "Производители напитков предупредили о росте логистических издержек",
                "Производители напитков пересматривают отпускные цены.",
                title_context=True, lead_context=True,
            )
        )
        self.assertTrue(
            matches_activity_name(
                "Разработка компьютерного программного обеспечения", "62.01",
                "Реестр отечественного софта пополнился 40 корпоративными решениями",
                "Разработчики программного обеспечения получили налоговые льготы.",
                title_context=True, lead_context=True,
            )
        )

    def test_media_slang_and_short_roots_match_official_okved_names(self):
        cases = [
            ("19.20", "Производство нефтепродуктов", "Модернизация НПЗ ускорится в следующем году"),
            ("01.12", "Выращивание риса", "Пошлины на вывоз риса повысили до конца года"),
            ("56.10", "Деятельность ресторанов и услуги по доставке продуктов питания", "Оборот общепита в крупных городах вырос на 12%"),
            ("41.20", "Строительство жилых и нежилых зданий", "Застройщики сократили запуск новостроек в регионах"),
        ]
        for code, okved, title in cases:
            with self.subTest(code=code):
                ctx = {"company": {"okved_code": code, "okved": okved}, "exposures": [], "counterparties": {}}
                ev = classify(title, title)
                scored = score_event(ctx, ev)
                self.assertGreaterEqual(scored["relevance"], 40)

        # Обратная проверка для 01.11 «Выращивание зерновых (кроме риса)...»: новость только про рис НЕ должна матчиться!
        grain_no_rice = "Выращивание зерновых (кроме риса), зернобобовых культур и семян масличных культур"
        self.assertNotIn("рис", strip_okved_exclusions(grain_no_rice).lower())
        ev_rice = classify("Пошлины на вывоз риса повысили до конца года", "Пошлины на вывоз риса повысили до конца года")
        self.assertEqual(
            score_event({"company": {"okved_code": "01.11", "okved": grain_no_rice}, "exposures": [], "counterparties": {}}, ev_rice)["relevance"],
            0,
        )


if __name__ == "__main__":
    unittest.main()

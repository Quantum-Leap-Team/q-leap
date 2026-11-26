"""Контракт общей токенизации: русский Snowball (доработка задачи хаба #35) — поведение зафиксировано тестами."""

import pathlib
import re
import unittest

import helpers

helpers.setup_env()

from backend.src.core.tokenizer import _stem, _tokens


class StemmerContractTests(unittest.TestCase):
    def test_snowball_russian_endings(self):
        self.assertEqual(_stem("ключевую"), "ключев")
        self.assertEqual(_stem("ставку"), "ставк")
        self.assertEqual(_stem("повысил"), "повыс")
        self.assertEqual(_stem("ёмкости"), "емкост")  # Snowball не обрезает до 6 символов
        self.assertEqual(_stem("выше"), "выш")
        self.assertEqual(_stem("прогнозирования"), "прогнозирован")  # полная лексема, не «прогно»

    def test_digits_and_short_latin_pass_through(self):
        self.assertEqual(_stem("14,0"), "14,0")
        self.assertEqual(_stem("офз"), "офз")
        self.assertEqual(_stem("ржд"), "ржд")


class TokensContractTests(unittest.TestCase):
    def test_stop_words_filtered_numbers_kept(self):
        self.assertEqual(
            _tokens("ЦБ сохранил ключевую ставку 14,0% годовых"),
            ["цб", "сохран", "ключев", "ставк", "14,0", "годов"],
        )
        self.assertEqual(_tokens("Мы ожидаем рост ОФЗ и инфляции"), ["ожида", "рост", "офз", "инфляц"])

    def test_yo_normalized_and_short_tokens_dropped(self):
        self.assertEqual(_tokens("ставки повысили до 21% ёмкости"), ["ставк", "повыс", "21", "емкост"])
        self.assertEqual(_tokens("график рис. 2: см. выше"), ["график", "выш"])  # «рис», «см» — стоп-слова
        self.assertEqual(_tokens(""), [])


class SingleImplementationTests(unittest.TestCase):
    def test_no_duplicate_tokenizers_in_backend(self):
        """Кириллическая регэксп-токенизация живёт только в core/tokenizer.py (задача хаба #35)."""
        src_dir = pathlib.Path(__file__).resolve().parent.parent / "backend" / "src"
        pattern = re.compile(r"findall\(r\"?\[a-zа-яё0-9\]")
        offenders = [
            str(p.relative_to(src_dir.parent.parent))
            for p in src_dir.rglob("*.py")
            if p.name != "tokenizer.py" and pattern.search(p.read_text(encoding="utf-8"))
        ]
        self.assertEqual(offenders, [])


if __name__ == "__main__":
    unittest.main()

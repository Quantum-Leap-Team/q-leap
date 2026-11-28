"""
Общие утилиты очистки текста, цитат из OCR, стемминга и дедупликации фактов.

Вынесены в единый слой core/text_utils.py, чтобы устранить дублирование между
agent/insight_agent.py, agent/period_brief.py, agent/assist.py, agent/grounding.py
и agent/article_summary.py.
"""

from __future__ import annotations

import re

NUM_RE = re.compile(r"\d+(?:[.,]\d+)?")

_CMI_BOILERPLATE_RE = re.compile(
    r"данный материал предназначен|"
    r"для распространения в российской федерации|"
    r"не является индивидуальной инвестиционной|"
    r"не является (?:публичной )?офертой|"
    r"информация,\s*содержащаяся в (?:данном|настоящем)|"
    r"настоящий (?:документ|отч[её]т|материал) подготовлен|"
    r"ао\s*[«\"]?альфа-банк[»\"]?\s*\(далее|"
    r"копирование и распространение|"
    r"все права защищены|"
    r"отказ от ответственности|"
    r"не несет ответственности за|"
    r"информация носит исключительно информационный характер",
    re.IGNORECASE,
)


def is_cmi_boilerplate(text: str) -> bool:
    """Отсекает юридические дисклеймеры и колонтитулы из PDF-отчётов ЦМИ."""
    return bool(_CMI_BOILERPLATE_RE.search(text or ""))


def tidy_quote(q: str) -> str:
    """Подрезает цитату из OCR-отчёта до целых предложений, убирая обрывки и артефакты."""
    q = re.sub(r"\s+", " ", q or "").strip()
    q = re.sub(r"^[•\-—–©®]+\s*", "", q)
    q = re.sub(r"^[А-ЯЁA-Z]\s+(?=[А-ЯЁ])", "", q)  # одиночная буква-артефакт OCR перед предложением
    # Случайная точка OCR в середине предложения перед строчной буквой («инфляционного. давления»)
    q = re.sub(r"([а-яё])\.\s+([а-яё])", r"\1 \2", q)
    q = re.sub(r"\s+([.,;:!?])", r"\1", q)
    parts = re.split(r"(?<=[.!?])\s+", q)
    if len(parts) > 1 and not re.match(r"[«\"A-ZА-ЯЁ0-9]", parts[0]):
        parts = parts[1:]  # обрывок предложения в начале
    if parts and not re.search(r"[.!?»\"]$", parts[-1]):
        if len(parts) > 1:
            parts = parts[:-1]  # обрывок в конце
        else:
            cut = max(parts[0].rfind(c) for c in ",;:")
            parts = [parts[0][:cut].rstrip() + "…"] if cut > 40 else parts
    out = " ".join(parts).strip()
    return out if len(out) > 40 else q


def is_readable_prose(text: str, min_letter_ratio: float = 0.6) -> bool:
    """Отсекает OCR-мусор из подписей графиков, таблиц и юридических дисклеймеров PDF."""
    t = (text or "").strip()
    if not t or not re.match(r"[«\"А-ЯA-Zа-яa-z0-9]", t):
        return False
    if is_cmi_boilerplate(t):
        return False
    letters = sum(ch.isalpha() for ch in t)
    if letters / max(len(t), 1) <= min_letter_ratio:
        return False
    if re.search(r"[-.+—]{3,}", t) or re.search(r"(\w)\1{3,}", t):
        return False
    return True


def word_stems(text: str) -> set[str]:
    """Нормализованные основы слов (длина >= 4, префикс 6 символов) для быстрого сравнения текстов."""
    return {w[:6] for w in re.findall(r"[а-яёa-z0-9]{4,}", (text or "").lower())}


def dedupe_facts(facts: list[dict], seen_texts: list[str], overlap: float = 0.7) -> list[dict]:
    """Убирает факты, которые повторяют заголовок, краткое содержание или друг друга."""
    seen = [word_stems(t) for t in seen_texts if t]
    out: list[dict] = []
    for f in facts:
        w = word_stems(f.get("text", ""))
        if not w or any(len(w & s) / len(w) >= overlap for s in seen):
            continue
        out.append(f)
        seen.append(w)
    return out


def extract_canonical_numbers(text: str, *, skip_small_and_years: bool = False) -> set[str]:
    """Извлекает числа в каноническом виде («14,0» -> «14»)."""
    out: set[str] = set()
    for m in NUM_RE.findall(text or ""):
        n = m.replace(",", ".")
        if "." in n:
            n = n.rstrip("0").rstrip(".")
        if skip_small_and_years:
            try:
                v = float(n)
            except ValueError:
                continue
            if v < 4 and "." not in n:  # «1–3 месяца», «2 недели» — не факты
                continue
            if 1990 <= v <= 2035 and "." not in n:  # годы
                continue
        out.add(n)
    return out


def plural_ru(n: int, one: str, few: str, many: str) -> str:
    """Склонение существительных в русском языке."""
    m, k = abs(n) % 100, abs(n) % 10
    if 11 <= m <= 19:
        return many
    if k == 1:
        return one
    if 2 <= k <= 4:
        return few
    return many

"""
Склейка дублей: одно событие, о котором пишут несколько источников
(решение ЦБ по ставке → ЦБ, Коммерсантъ, Ведомости, Интерфакс…), показывается
одной карточкой с перечнем источников.

Сходство: доля общих основ слов заголовка (Жаккар) или общие факторы + общие
числа; только для новостей, вышедших в пределах 3 суток. Главная карточка —
официальный источник (ЦБ, Правительство, рыночные данные), иначе самая ранняя.
"""

from __future__ import annotations

from datetime import datetime

from .events import parse_date
from .research import _tokens

OFFICIAL = ("cbr", "government", "minfin", "economy", "rosstat", "fas", "regulation", "moex")
WINDOW_H = 72


SYNONYMS = [(r"банк\w* росси\w*|центробанк\w*|центральн\w* банк\w*", "ЦБ"),
            (r"правительств\w* рф|кабмин\w*", "правительство"), (r"\bрф\b|россии|российск\w*", "")]


def _sig(card: dict) -> set[str]:
    import re
    title = card.get("title", "")
    for pat, rep in SYNONYMS:
        title = re.sub(pat, rep, title, flags=re.IGNORECASE)
    out = set()
    for t in _tokens(title):
        if t[0].isdigit():
            t = t.replace(",", ".")
            t = t.rstrip("0").rstrip(".") if "." in t else t
            if len(t) >= 6:  # даты вида 23.10.2026 — не признак сюжета
                continue
        if len(t) > 1:
            out.add(t)
    return out


def _jacc(a: set, b: set) -> float:
    return len(a & b) / len(a | b) if a and b else 0.0


def _rank(card: dict) -> tuple:
    official = any(str(card.get("source", "")).startswith(o) for o in OFFICIAL)
    d = parse_date(card.get("published")) or datetime.max
    return (0 if official else 1, d)


def cluster(cards: list[dict]) -> None:
    pool = [c for c in cards if not c.get("is_noise") and c.get("kind") in ("rss", "market")]
    for c in cards:
        c.pop("duplicate_of", None)
        c["also_reported_by"] = []
    sigs = {c["id"]: _sig(c) for c in pool}
    facs = {c["id"]: {f["factor"] for f in c.get("factors", [])} for c in pool}
    nums = {c["id"]: set(c.get("numbers", [])) for c in pool}
    heads: list[dict] = []
    for c in sorted(pool, key=_rank):
        dc = parse_date(c.get("published"))
        match = None
        for h in heads:
            dh = parse_date(h.get("published"))
            if dc and dh and abs((dc - dh).total_seconds()) > WINDOW_H * 3600:
                continue
            j = _jacc(sigs[c["id"]], sigs[h["id"]])
            same_facts = bool(facs[c["id"]] & facs[h["id"]]) and bool(nums[c["id"]] & nums[h["id"]])
            if j >= 0.4 or (j >= 0.2 and same_facts):
                match = h
                break
        if match is None:
            heads.append(c)
        else:
            c["duplicate_of"] = match["id"]
            match["also_reported_by"].append({"id": c["id"], "source_tag": c.get("source_tag"),
                                              "title": c.get("title"), "link": c.get("link")})
    for h in heads:
        n = len(h["also_reported_by"])
        if n:
            # Широко освещаемое событие чуть важнее — но не перекрывает специфичность для компании.
            h["importance"] = round(min(1.0, h.get("importance", 0.5) + 0.04 * min(n, 4)), 2)

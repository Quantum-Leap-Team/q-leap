"""
Склейка дублей: одно событие, о котором пишут несколько источников
(решение ЦБ по ставке → ЦБ, Коммерсантъ, Ведомости, Интерфакс…), показывается
одной карточкой с перечнем источников.

Сходство: доля общих основ слов заголовка (Жаккар) или общие факторы + общие
числа; только для новостей, вышедших в пределах 3 суток. Похожие заголовки не склеиваются,
если противоречат друг другу: разные числа («ставка 16%» и «ставка 15%») или отрицание только
в одном из них («снизил ставку» и «не стал снижать ставку»).

Смысловая ступень: пересказ с другими словами в заголовке (лексическое сходство 0,15–0,4) склеивается,
если у новостей общий фактор и косинус векторов «заголовок + лид» не ниже 0,92. Векторы берутся только
готовые (их считает фон, см. semantic.py) — склейка не ждёт модель и без неё работает по словам. Главная карточка —
официальный источник (ЦБ, Правительство, рыночные данные), иначе самая ранняя.
"""

from __future__ import annotations

import re
from datetime import datetime
from typing import Optional
from urllib.parse import parse_qsl, urlsplit

from .events import parse_date
from .tokenizer import _tokens
from .semantic import cached_similarity

OFFICIAL = ("cbr", "government", "minfin", "economy", "minpromtorg", "mcx", "rosstat", "fas", "regulation", "moex")
WINDOW_H = 72
LEXICAL_SAME = 0.4      # доля общих основ заголовка: тот же сюжет
LEXICAL_FACTS = 0.2     # …или меньше, но общие факторы и общие числа
LEXICAL_SEMANTIC = 0.15  # …или ещё меньше, но общий фактор и близкие векторы
SEMANTIC_SAME = 0.92


SYNONYMS = [(r"банк\w* росси\w*|центробанк\w*|центральн\w* банк\w*", "ЦБ"),
            (r"правительств\w* рф|кабмин\w*", "правительство"), (r"\bрф\b|россии|российск\w*", "")]

# Синонимичные названия одного и того же госрегулятора (не считать конфликтом разных компаний)
_ORG_SYNONYMS = {
    "банк": "цб",
    "центробанк": "цб",
    "центральный банк": "цб",
    "кабмин": "правительство",
    "кабинет министр": "правительство",
    "минфин": "минфин",
}


def _orgs_conflict(a: dict, b: dict) -> bool:
    """Если Natasha NER нашла конкретные организации в заголовках обеих новостей, и они не пересекаются
    («Северсталь снизила выпуск стали» vs «НЛМК снизил выпуск стали») — это разные события."""
    oa = {_ORG_SYNONYMS.get(x, x) for x in (a.get("title_organizations") or []) if x}
    ob = {_ORG_SYNONYMS.get(x, x) for x in (b.get("title_organizations") or []) if x}
    return bool(oa and ob and not (oa & ob))


def _sig(card: dict) -> set[str]:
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


NEGATION = re.compile(r"(?:^|\s)(?:не|нет|без|отказ\w*|отмен\w*)(?=\s|$)", re.IGNORECASE)


def _numbers(sig: set[str]) -> set[str]:
    return {t for t in sig if t[0].isdigit()}


def _conflict(a: dict, b: dict, sa: set[str], sb: set[str]) -> bool:
    """Заголовки похожи, но описывают разное: разные числа или отрицание только в одном."""
    na, nb = _numbers(sa), _numbers(sb)
    if na and nb and not (na <= nb or nb <= na):
        return True
    return bool(NEGATION.search(a.get("title", ""))) != bool(NEGATION.search(b.get("title", "")))


def _jacc(a: set, b: set) -> float:
    return len(a & b) / len(a | b) if a and b else 0.0


def _rank(card: dict) -> tuple:
    official = any(str(card.get("source", "")).startswith(o) for o in OFFICIAL)
    d = parse_date(card.get("published")) or datetime.max
    return (0 if official else 1, d)


def _article_url(card: dict) -> Optional[tuple]:
    if card.get("kind") != "rss" or not card.get("link"):
        return None
    try:
        url = urlsplit(card["link"])
    except ValueError:
        return None
    path = url.path.rstrip("/")
    query = tuple(sorted((k, v) for k, v in parse_qsl(url.query, keep_blank_values=True)
                         if not k.lower().startswith("utm_") and k.lower() not in {"fbclid", "gclid", "yclid"}))
    if url.scheme not in ("http", "https") or not url.hostname or not (path or query):
        return None
    return url.hostname, path, query


def facts_conflict(a: dict, b: dict) -> bool:
    return _conflict(a, b, _sig(a), _sig(b))


def _same_story(c: dict, h: dict, sigs: dict, facs: dict, nums: dict, same_url: bool = False) -> bool:
    j = _jacc(sigs[c["id"]], sigs[h["id"]])
    if not same_url and j < LEXICAL_SEMANTIC:
        return False
    if _conflict(c, h, sigs[c["id"]], sigs[h["id"]]) or _orgs_conflict(c, h):
        return False
    sc, sh = set(c.get("countries") or []), set(h.get("countries") or [])
    if sc and sh and not sc & sh:
        return False
    if same_url:
        return True
    common_factor = bool(facs[c["id"]] & facs[h["id"]])
    if j >= LEXICAL_SAME or (j >= LEXICAL_FACTS and common_factor and nums[c["id"]] & nums[h["id"]]):
        return True
    if j >= LEXICAL_SEMANTIC and common_factor:
        sim = cached_similarity(c, h)
        return sim is not None and sim >= SEMANTIC_SAME
    return False


def cluster(cards: list[dict]) -> None:
    pool = [c for c in cards if c.get("kind") in ("rss", "market")]
    for c in cards:
        c.pop("duplicate_of", None)
        c["also_reported_by"] = []
    sigs = {c["id"]: _sig(c) for c in pool}
    facs = {c["id"]: {f["factor"] for f in c.get("factors", [])} for c in pool}
    nums = {c["id"]: set(c.get("numbers", [])) for c in pool}
    urls = {c["id"]: _article_url(c) for c in pool}
    heads: list[dict] = []
    for c in sorted(pool, key=_rank):
        dc = parse_date(c.get("published"))
        match = None
        for h in heads:
            dh = parse_date(h.get("published"))
            if dc and dh and abs((dc - dh).total_seconds()) > WINDOW_H * 3600:
                continue
            same_url = bool(urls[c["id"]] and urls[c["id"]] == urls[h["id"]])
            if _same_story(c, h, sigs, facs, nums, same_url):
                match = h
                break
        if match is None:
            heads.append(c)
        else:
            c["duplicate_of"] = match["id"]
            match["also_reported_by"].append({"id": c["id"], "source_tag": c.get("source_tag"),
                                              "title": c.get("title"), "link": c.get("link")})


def find_duplicate(card: dict, pool: list[dict]) -> Optional[dict]:
    """Главная карточка того же сюжета для одной новой новости (живой поток, сценарий эксперта)."""
    dc = parse_date(card.get("published"))
    heads = [h for h in pool if not h.get("duplicate_of") and h["id"] != card["id"]]
    sigs = {c["id"]: _sig(c) for c in heads + [card]}
    facs = {c["id"]: {f["factor"] for f in c.get("factors", [])} for c in heads + [card]}
    nums = {c["id"]: set(c.get("numbers", [])) for c in heads + [card]}
    url = _article_url(card)
    for h in sorted(heads, key=_rank):
        dh = parse_date(h.get("published"))
        if dc and dh and abs((dc - dh).total_seconds()) > WINDOW_H * 3600:
            continue
        if _same_story(card, h, sigs, facs, nums, bool(url and url == _article_url(h))):
            return h
    return None

"""
Склейка дублей: одно событие, о котором пишут несколько источников
(решение ЦБ по ставке → ЦБ, Коммерсантъ, Ведомости, Интерфакс…), показывается
одной карточкой с перечнем источников.

Многоступенчатая схема без задержки выдачи:
  1. Жёсткие фильтры (окно ≤72 ч, конфликт чисел или отрицания, разные страны) — никогда не обходятся.
  2. Лексическая и фактологическая ступень: совпадение канонического URL, Жаккар основ заголовка ≥0,40
     либо Жаккар ≥0,20 + общий фактор + общие числа.
  3. Векторная ступень (BGE-M3 / MiniLM, косинус из предрассчитанного кеша semantic.py):
     косинус ≥0,94 при общем факторе (чистый перефраз без общих слов в заголовке) или ≥0,90 при Жаккаре ≥0,12.
     Модель в пути запроса не вызывается; когда фоновый прогрев досчитывает векторы, кеш перекластеризуется.
  4. Модельная ступень (LLM-верификатор пограничных пар): для «серой зоны» (косинус 0,78–0,90 или Жаккар 0,18–0,40
     при общем факторе в окне ≤48 ч) фоновый батч в agent/triage.py уточняет, одно ли это событие, и пишет вердикт
     в triage_store; cluster() читает готовые вердикты за O(1) без сетевых вызовов.

Главная карточка — официальный источник (ЦБ, Правительство, рыночные данные), иначе самая ранняя.
"""

from __future__ import annotations

import re
from datetime import datetime
from typing import Optional
from urllib.parse import parse_qsl, urlsplit

from .events import parse_date
from .semantic import cached_similarity
from .tokenizer import _tokens
from .triage_store import dedup_for

OFFICIAL = ("cbr", "government", "minfin", "economy", "minpromtorg", "mcx", "rosstat", "fas", "regulation", "moex")
WINDOW_H = 72
LLM_WINDOW_H = 48
LEXICAL_SAME = 0.4        # доля общих основ заголовка: тот же сюжет
LEXICAL_FACTS = 0.2       # …или меньше, но общие факторы и общие числа
LEXICAL_SEMANTIC = 0.12   # минимальное пересечение слов для порога SEMANTIC_SAME
LEXICAL_LLM_MIN = 0.18    # нижняя граница лексической «серой зоны» для фоновой проверки LLM
SEMANTIC_STRONG = 0.94    # очень близкие векторы BGE-M3/MiniLM склеивают чистый перефраз при общем факторе
SEMANTIC_SAME = 0.90      # близкие векторы + минимальная лексическая опора
SEMANTIC_BORDERLINE = 0.78  # нижняя граница векторной «серой зоны» для фоновой проверки LLM


SYNONYMS = [
    (r"банк\w* росси\w*|центробанк\w*|центральн\w* банк\w*", "ЦБ"),
    (r"правительств\w* рф|кабмин\w*|кабинет\w* министр\w*", "правительство"),
    (r"совет\w* федераци\w*|совфед\w*|(?-i:\bСФ\b)", "совфед"),
    (r"государственн\w* дум\w*|госдум\w*|(?-i:\bГД\b)", "госдума"),
    (r"министерств\w* финанс\w*|минфин\w*", "минфин"),
    (r"федеральн\w* налогов\w* служб\w*", "фнс"),
    (r"ключев\w* ставк\w*|ставк\w* цб", "ключставк"),
    (r"\bрф\b|россии|российск\w*", ""),
]

# Синонимичные названия одного и того же госрегулятора (не считать конфликтом разных компаний)
_ORG_SYNONYMS = {
    "банк": "цб",
    "центробанк": "цб",
    "центральный банк": "цб",
    "кабмин": "правительство",
    "кабинет министр": "правительство",
    "минфин": "минфин",
    "совет федерация": "совфед",
    "сф": "совфед",
    "государственный дума": "госдума",
    "гд": "госдума",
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


def _countries_conflict(a: dict, b: dict) -> bool:
    sa, sb = set(a.get("countries") or []), set(b.get("countries") or [])
    return bool(sa and sb and not (sa & sb))


def _same_story(c: dict, h: dict, sigs: dict, facs: dict, nums: dict, same_url: bool = False) -> bool:
    if _conflict(c, h, sigs[c["id"]], sigs[h["id"]]) or _countries_conflict(c, h) or _orgs_conflict(c, h):
        return False
    if same_url:
        return True
    j = _jacc(sigs[c["id"]], sigs[h["id"]])
    common_factor = bool(facs[c["id"]] & facs[h["id"]])
    common_nums = bool(nums[c["id"]] & nums[h["id"]])
    if j >= LEXICAL_SAME or (j >= LEXICAL_FACTS and common_factor and common_nums):
        return True
    if common_factor:
        sim = cached_similarity(c, h)
        if sim is not None and (sim >= SEMANTIC_STRONG or (j >= LEXICAL_SEMANTIC and sim >= SEMANTIC_SAME)):
            return True
    verdict = dedup_for(c["id"], h["id"])
    if verdict is not None and not verdict.get("rejected"):
        return bool(verdict.get("same_event"))
    return False


def ambiguous_pairs(cards: list[dict], limit: int = 12) -> list[tuple[dict, dict, dict]]:
    """Кандидаты в «серой зоне» (векторной или лексической) для фоновой батч-проверки через быструю LLM.

    Возвращает список кортежей (card, head, meta) для ещё не оценённых пар, отсортированный по близости."""
    pool = [c for c in cards if c.get("kind") in ("rss", "market")]
    heads = [c for c in pool if not c.get("duplicate_of")]
    if len(heads) < 2:
        return []
    sigs = {c["id"]: _sig(c) for c in heads}
    facs = {c["id"]: {f["factor"] for f in c.get("factors", [])} for c in heads}
    nums = {c["id"]: set(c.get("numbers", [])) for c in heads}
    ordered = sorted(heads, key=_rank)
    dates = {c["id"]: parse_date(c.get("published")) for c in ordered}

    candidates: list[tuple[float, dict, dict, dict]] = []
    seen_keys: set[tuple[str, str]] = set()
    for idx, c in enumerate(ordered):
        dc = dates[c["id"]]
        for h in ordered[:idx]:
            dh = dates[h["id"]]
            if dc and dh:
                gap_h = abs((dc - dh).total_seconds()) / 3600.0
                if gap_h > LLM_WINDOW_H:
                    continue
            else:
                gap_h = 0.0
            if c.get("source") and c.get("source") == h.get("source"):
                continue  # один и тот же источник редко публикует перефраз самого себя как дубль
            pair = (c["id"], h["id"]) if c["id"] <= h["id"] else (h["id"], c["id"])
            if pair in seen_keys or dedup_for(c["id"], h["id"]) is not None:
                continue
            if _conflict(c, h, sigs[c["id"]], sigs[h["id"]]) or _countries_conflict(c, h) or _orgs_conflict(c, h):
                continue
            common_facs = facs[c["id"]] & facs[h["id"]]
            if not common_facs:
                continue
            j = _jacc(sigs[c["id"]], sigs[h["id"]])
            common_nums = bool(nums[c["id"]] & nums[h["id"]])
            sim = cached_similarity(c, h)
            in_vec_band = sim is not None and SEMANTIC_BORDERLINE <= sim < SEMANTIC_SAME
            in_lex_band = (sim is None and LEXICAL_LLM_MIN <= j < LEXICAL_SAME) or (
                sim is None and j >= LEXICAL_SEMANTIC and common_nums
            )
            if not (in_vec_band or in_lex_band):
                continue
            seen_keys.add(pair)
            priority = (sim if sim is not None else 0.72 + j * 0.4) + (0.04 if common_nums else 0.0)
            candidates.append((
                priority,
                c,
                h,
                {"jaccard": round(j, 3), "cosine": round(sim, 3) if sim is not None else None,
                 "gap_hours": round(gap_h, 1), "factors": sorted(common_facs)},
            ))
    candidates.sort(key=lambda item: -item[0])
    return [(c, h, meta) for _, c, h, meta in candidates[:limit]]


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

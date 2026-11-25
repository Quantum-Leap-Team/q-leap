"""
Единый поиск по корпусу: новости и аналитика Альфа-Банка (отчёты ЦМИ).
Лексический BM25 с основами слов; сниппет — предложение с наибольшим числом совпавших слов запроса.
"""

from __future__ import annotations

import re
from html import unescape

from .news_service import all_events
from .research import BM25, _tokens, get_research


def snippet(text: str, query_tokens: list[str], limit: int = 260) -> str:
    sents = [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", text or "") if len(s.strip()) > 25]
    if not sents:
        return (text or "")[:limit]
    qs = set(query_tokens)
    best = max(sents, key=lambda s: len(qs & set(_tokens(s))))
    return best if len(best) <= limit else best[: limit - 1].rstrip() + "…"


def search_corpus(q: str, kind: str = "all", limit: int = 15, include_demo: bool = False) -> dict:
    toks = _tokens(q)
    out: dict = {"query": q, "news": [], "bank": []}
    if not toks:
        return out
    if kind in ("all", "news"):
        events = [e for e in all_events(include_demo=include_demo) if not e.get("duplicate_of")]
        titles = [
            [unescape(e["title"]), *(unescape(str(alias.get("title") or "")) for alias in e.get("also_reported_by") or [])]
            for e in events
        ]
        docs = [_tokens(" ".join((*names, unescape(e.get("summary") or "")))) for e, names in zip(events, titles)]
        if docs:
            scores = BM25(docs).scores(toks)
            phrase = " ".join(unescape(q).casefold().replace("ё", "е").split())

            def title_match(names: list[str]) -> int:
                normalized = [" ".join(name.casefold().replace("ё", "е").split()) for name in names]
                if phrase in normalized:
                    return 2
                return int(any(phrase in name for name in normalized))

            order = sorted(range(len(events)), key=lambda i: (title_match(titles[i]), scores[i]), reverse=True)
            for i in order[:limit]:
                if scores[i] <= 0 and not title_match(titles[i]):
                    break
                e = events[i]
                out["news"].append({
                    "type": "news", "id": e["id"], "title": e["title"], "source": e.get("source_tag"),
                    "date": e.get("published"), "link": e.get("link"), "synthetic": bool(e.get("is_synthetic")),
                    "snippet": snippet(f"{e['title']}. {e.get('summary') or ''}", toks), "score": round(float(scores[i]), 2)})
    if kind in ("all", "bank"):
        for h in get_research().search(q, k=min(limit, 8)):
            out["bank"].append({
                "type": "bank", "id": h["id"], "title": h["title"], "source": "Альфа-Банк, ЦМИ", "date": h["date"],
                "stale": bool(h.get("stale")), "has_view": bool(h.get("has_view")),
                "snippet": (h.get("view_quotes") or [snippet(h["text"], toks)])[0], "text": h["text"][:1400], "score": h["score"]})
    return out

"""
Вопрос к корпусу на уровне компании («как повлияет рост ставки на нас?»).

Поиск по всем новостям и всем отчётам банка по смыслу вопроса (слова и факторы вопроса), профиль компании —
второй ключ сортировки → короткий ответ с нумерованными ссылками [1] [2].
Ссылки проверяются: номера вне списка источников удаляются. Если LLM недоступен, возвращается
найденное (режим «retrieval»): релевантные события и позиция банка без связного синтеза.
"""

from __future__ import annotations

import re
from typing import Optional

from ..core.context import build_context
from ..core.news_service import all_events
from ..core.events import classify
from ..core.periods import in_window, now_utc
from ..core.ranking import score_event
from ..core.research import VIEW_RE, get_research
from ..core.tokenizer import _tokens
from ..core.search import search_corpus, snippet
from ..core.text_utils import is_readable_prose
from .llm import AgentLLM, sanitize_external
from .prompts import ASSIST_SYSTEM as SYSTEM


NEWS_K, BANK_K = 6, 5
BANK_VIEW_Q = re.compile(r"банк\w*|альф|ожида|прогноз|позици|мнени|оценива|считает", re.I)


# Слова формы вопроса, а не его темы: по ним поиск находил «ЦБ ожидает…» и «ЕС хочет повлиять…» на любой вопрос.
QUESTION_WORDS = re.compile(r"\b(?:что|как|какой|какая|какие|каким|чем|почему|зачем|ли|нас|наш\w*|мы|нам|нашей|"
                            r"банк\w*|альфа\w*|ожида\w*|прогноз\w*|позици\w*|мнени\w*|думает|считает|оценива\w*|"
                            r"повлия\w*|влия\w*|скаж\w*|будет|стоит|ли)\b", re.I)


def _topic(question: str) -> str:
    """Тема вопроса без служебных слов: «Что банк ожидает по курсу рубля?» → «по курсу рубля»."""
    rest = re.sub(r"\s+", " ", QUESTION_WORDS.sub(" ", question)).strip(" ?!.,")
    return rest if _tokens(rest) else question


def _question_factors(question: str) -> list[str]:
    """Факторы, о которых спрашивают («курс рубля» → fx_rub): те же правила, что для новостей."""
    return [f["factor"] for f in classify(question, "")["factors"]]


def _coverage(topic_toks: list[str], text: str) -> float:
    """Доля слов темы вопроса, которые есть в тексте."""
    if not topic_toks:
        return 0.0
    have = set(_tokens(text))
    return sum(t in have for t in set(topic_toks)) / len(set(topic_toks))


def _news_sources(ctx: Optional[dict], question: str, toks: list[str], factors: list[str], period: str) -> list[dict]:
    """Новости по вопросу из всей базы. Кандидат — новость с фактором вопроса или с большей частью слов темы;
    порядок: фактор и слова темы, затем свежесть (окно периода) и только потом близость к компании —
    чтобы вопрос «про рубль» не тонул в новостях «про отрасль компании»."""
    found = {h["id"]: h["score"] for h in search_corpus(_topic(question), kind="news", limit=60)["news"]}
    top_bm = max(found.values(), default=1.0) or 1.0
    now = now_utc()
    window = {e["id"] for e in in_window(all_events(include_demo=False), period, now)}
    cands = []
    for e in all_events(include_demo=False):
        if e.get("duplicate_of"):
            continue
        own = any(f["factor"] in factors and f.get("in_focus", f.get("in_title", True)) and not f.get("by_model")
                  for f in e.get("factors", []))
        cov = _coverage(toks, f"{e['title']} {e.get('summary') or ''}")
        if (own or cov >= 0.66) and (own or e["id"] in found):
            cands.append((e, own, cov))
    # если новостей прямо по словам темы достаточно, новости только «по фактору» без этих слов не берём
    exact = sum(cov >= 0.66 for _, _, cov in cands) >= 2
    scored = []
    for e, own, cov in cands:
        if exact and cov == 0:
            continue
        relevance = score_event(ctx, e, now=now)["relevance"] if ctx else 0
        score = 1.5 * cov + 0.7 * own + 0.5 * found.get(e["id"], 0.0) / top_bm + 0.3 * (e["id"] in window) + relevance / 400
        scored.append((score, e))
    scored.sort(key=lambda x: str(x[1].get("published") or ""), reverse=True)  # при равном счёте — свежее
    scored.sort(key=lambda x: -x[0])
    return [{"type": "news", "title": e["title"], "source": e.get("source_tag"), "date": e.get("published"),
             "link": e.get("link"), "event_id": e["id"], "quote": snippet(f"{e['title']}. {e.get('summary') or ''}", toks)}
            for _, e in scored[:NEWS_K]]


def _prose(sentence: str) -> bool:
    """Предложение, а не подпись графика или таблица из PDF («350 -.+-- Курс … (пр.шк) 110»)."""
    return is_readable_prose(sentence, min_letter_ratio=0.65)


def _bank_sources(question: str, toks: list[str], factors: list[str]) -> list[dict]:
    """Отчёты ЦМИ по вопросу: из каждого фрагмента берётся предложение именно про тему вопроса;
    если спрашивают о позиции банка — сначала предложения с позицией («мы ожидаем», «наш прогноз»)."""
    view_first = bool(BANK_VIEW_Q.search(question))
    picked = []
    for h in get_research().search(_topic(question), k=BANK_K * 4, factors=factors, prefer_view=True):
        sents = [x.strip() for x in re.split(r"(?<=[.!?])\s+", h["text"]) if 30 < len(x.strip()) < 500 and _prose(x)]
        if not sents:
            continue
        best = max(sents, key=lambda x: (_coverage(toks, x), bool(VIEW_RE.search(x))), default=h["text"][:400])
        cov = _coverage(toks, best)
        picked.append(((cov < 0.5, bool(h.get("stale")), view_first and not VIEW_RE.search(best), -h["score"]),
                       {"type": "bank", "title": h["title"], "source": "Альфа-Банк, ЦМИ", "date": h["date"],
                        "quote": best, "stale": bool(h.get("stale"))}))
    picked.sort(key=lambda x: x[0])
    out, seen = [], set()
    for _, src in picked:
        if src["quote"] not in seen:
            seen.add(src["quote"])
            out.append(src)
    return out[:BANK_K]


def answer(company_id: Optional[str], question: str, role: str = "cfo", period: str = "month",
           llm: Optional[AgentLLM] = None) -> dict:
    llm = llm or AgentLLM()
    cid = (company_id or "").strip() or None
    ctx = build_context(cid, role=role) if cid else None
    toks = _tokens(_topic(question))
    factors = _question_factors(question)
    window = period if period in ("week", "month") else "month"
    sources = _news_sources(ctx, question, toks, factors, window) + _bank_sources(question, toks, factors)
    for n, s in enumerate(sources, 1):
        s["n"] = n
    base = {"question": question, "company_id": cid, "sources": sources, "mode": "retrieval",
            "usage": {"model": None, "cost_rub": 0.0}}
    if not sources:
        return {**base, "answer": "По вашему вопросу в новостях и аналитике банка ничего не найдено. Уточните формулировку.",
                "caveats": []}

    data, meta = None, {}
    if llm.available:
        q_clean, _ = sanitize_external(question, 400)
        lines = [f"[{s['n']}] <src>{sanitize_external(s['title'], 200)[0]} ({s['source']}, {str(s['date'] or '')[:10]}): "
                 f"{sanitize_external(s['quote'], 420)[0]}</src>" for s in sources]
        if ctx:
            c = ctx["company"]
            context_prefix = (
                f"Компания: {c['okved']}, регион {c.get('region') or '—'}, выручка {c['revenue_fmt']}, "
                f"продукты банка: {', '.join(c['products']) or 'нет'}, ВЭД: {', '.join(c['fts_countries']) or 'нет'}.\n"
            )
            tail = "Ответь на вопрос применительно к этой компании."
        else:
            context_prefix = "Контекст: общий вопрос по макроэкономике, новостям и аналитике Альфа-Банка (конкретная компания не выбрана).\n"
            tail = "Ответь на вопрос по существу на основе приведённых источников, не придумывая профиль компании."
        prompt = (f"{context_prefix}"
                  f"Вопрос: {q_clean}\n\nИсточники:\n" + "\n".join(lines) +
                  f"\n\n{tail} Каждое утверждение подтверждай номерами источников "
                  "в квадратных скобках, например [1][3]; ссылайся только на номера из списка. "
                  "Если данных мало — скажи об этом в caveats. Формат: "
                  '{"answer": "3–5 предложений со ссылками [n]", "caveats": ["..."]}')
        data, meta = llm.json_call("assist", prompt, SYSTEM, max_tokens=900, temperature=0.2)
    if isinstance(data, dict) and data.get("answer"):
        valid = {s["n"] for s in sources}
        text = re.sub(r"\[(\d+)\]", lambda m: m.group(0) if int(m.group(1)) in valid else "", str(data["answer"]))
        return {**base, "answer": text, "caveats": [str(x) for x in (data.get("caveats") or [])][:3], "mode": "llm",
                "usage": {"model": meta.get("model"), "cost_rub": meta.get("cost_rub_est", 0.0)}}
    # без LLM: показываем, что нашли
    bullets = []
    for s in sources[:4]:
        bullets.append(f"{s['quote']} [{s['n']}]")
    return {**base, "answer": "LLM недоступен, показываю найденное по вашему вопросу:\n" + "\n".join(f"• {b}" for b in bullets),
            "caveats": ["Связный ответ формируется языковой моделью; сейчас показаны только найденные фрагменты."]}

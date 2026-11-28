"""
Сервис уточняющих вопросов по готовому инсайту (Follow-up Q&A).

Работает с локальной копией реестра доказательств, не мутируя кешированный инсайт в памяти.
"""

from __future__ import annotations

import re
from typing import Optional

from ..core.taxonomy import FACTORS
from .llm import AgentLLM, sanitize_external
from .prompts import ANALYST_SYSTEM
from .tools import REGISTRY


def answer_insight_question(insight: dict, question: str, llm: Optional[AgentLLM] = None) -> dict:
    """Отвечает на уточняющий вопрос по готовому инсайту без мутации исходного объекта."""
    llm = llm or AgentLLM()
    q, flagged = sanitize_external(question, 500)
    ql = q.lower()
    trace: list = []
    # Копируем словарь ссылок на доказательства, чтобы временные Q1..Q3 не загрязняли _STORE.
    evidence_view = dict(insight.get("evidence") or {})

    # Маршрутизация намерений без LLM (быстро и бесплатно).
    if re.search(r"контрагент|поставщик|покупател|цепочк", ql):
        hits = insight.get("counterparty_impact", [])
        if hits:
            lines = [
                f"• {h['relation'].capitalize()} {h['id']} — {h.get('okved')} ({h.get('section_name')})"
                + (f", доля потока {h['share']:.0%}" if h.get("share") else "")
                + (": " + ", ".join(FACTORS[f["factor"]]["short"] for f in h["factors"]) if h["factors"] else "")
                for h in hits
            ]
            return {
                "answer": "Событие затрагивает контрагентов компании:\n" + "\n".join(lines),
                "origin": "ai",
                "evidence": [f"C:{h['id']}" for h in hits if f"C:{h['id']}" in evidence_view],
                "intent": "counterparties",
            }
        return {
            "answer": "Среди ключевых контрагентов компании нет тех, чья отрасль напрямую затронута событием.",
            "origin": "ai",
            "evidence": [],
            "intent": "counterparties",
        }

    if re.search(r"источник|первоисточник|откуда|ссылк", ql):
        used = [(k, v) for k, v in evidence_view.items() if v.get("used")]
        lines = [
            f"• [{k}] {v['title']}"
            + (f" ({v['date']})" if v.get("date") else "")
            + (f" — {v['link']}" if v.get("link") else "")
            for k, v in used
        ]
        return {
            "answer": "Выводы опираются на:\n" + "\n".join(lines),
            "origin": "fact",
            "evidence": [k for k, _ in used],
            "intent": "sources",
        }

    # Дополнительный поиск по аналитике банка под вопрос.
    extra = REGISTRY.call("search_bank_research", {"query": q, "k": 3}, trace=trace, role=insight["role"])
    ev_lines = [f"[{k}] {v['title']}: {v['text'][:400]}" for k, v in evidence_view.items() if v.get("used")][:10]
    for i, b in enumerate(extra, 1):
        key = f"Q{i}"
        evidence_view.setdefault(
            key,
            {
                "type": "bank_research",
                "title": b["title"],
                "date": b["date"],
                "stale": b["stale"],
                "text": b["text"],
                "chunk_id": b["id"],
                "view_quotes": b.get("view_quotes", []),
            },
        )
        ev_lines.append(f"[{key}] {b['title']} ({b['date']}): {b['text'][:500]}")

    if llm.available:
        prompt = (
            f"Инсайт: {insight['headline']}\nКомпания: {insight['company']['okved']}, роль пользователя: "
            f"{insight['role_label']}.\n\nДоказательства:\n"
            + "\n".join(ev_lines)
            + f"\n\n<question>{q}</question>\n"
            "Ответь кратко (3-6 предложений) по-русски, опираясь ТОЛЬКО на доказательства; "
            "отдели позицию банка от собственных выводов. Верни JSON: "
            '{"answer": "...", "evidence": ["id"], "bank_based": true/false}'
        )
        data, meta = llm.json_call("ask", prompt, ANALYST_SYSTEM, max_tokens=600)
        if isinstance(data, dict) and data.get("answer"):
            ids = [e for e in data.get("evidence", []) if e in evidence_view]
            return {
                "answer": data["answer"],
                "origin": "bank" if data.get("bank_based") else "ai",
                "evidence": ids,
                "answer_sources": {k: evidence_view[k] for k in ids},
                "intent": "free",
                "cost_rub": meta.get("cost_rub_est"),
                "injection_flag": flagged,
            }

    if re.search(r"для компании|для бизнеса|риск|что измен|что делать|какой срок|что значит", ql):
        signal = insight.get("business_signal")
        claims = (insight.get("why_it_matters") or []) + (insight.get("consequences", {}).get("risks") or [])
        supported = [claim for claim in claims if any(key in evidence_view for key in claim.get("evidence", []))]
        if signal or supported:
            lines = [signal["headline"], signal["basis"]] if signal else [supported[0]["text"]]
            ids = [key for key in (supported[0].get("evidence", []) if supported else []) if key in evidence_view]
            return {"answer": "\n".join(lines), "origin": "ai", "evidence": ids, "intent": "business_impact"}

    # Детерминированный ответ: лучшие фрагменты аналитики банка.
    if extra:
        b = extra[0]
        quote = (b.get("view_quotes") or [b["text"][:350]])[0]
        return {
            "answer": f"По аналитике Альфа-Банка («{b['title']}», {b['date']}): {quote}",
            "origin": "bank",
            "evidence": ["Q1"],
            "answer_sources": {"Q1": evidence_view["Q1"]},
            "intent": "search",
            "injection_flag": flagged,
        }

    return {
        "answer": "В материалах банка нет информации для ответа на этот вопрос.",
        "origin": "ai",
        "evidence": [],
        "intent": "search",
        "injection_flag": flagged,
    }

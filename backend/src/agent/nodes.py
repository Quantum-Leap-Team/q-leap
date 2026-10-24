"""
Узлы агентного графа для генерации инсайтов.

Каждый узел принимает state-словарь и возвращает словарь с обновлениями.
Узлы НЕ вызывают LLM напрямую — только через LLMClient, чтобы сохранялся
mock-режим и кеш.

Узлы:
  1. retrieve       — Retriever.search → cmi_chunks + similar_companies
  2. filter         — отсечь нерелевантные чанки (score < 0.4) и дубликаты
  3. generate       — LLM-генерация чернового инсайта
  4. verify         — LLM-проверка на противоречия с CMI
  5. match_product  — подобрать продукт Альфа-Банка под инсайт

Состояние (State):
  {
    company_id:      str,           # SYNTHETIC_U
    event_text:      Optional[str], # внешняя новость (если есть)
    retrieval:       RetrievalResult,
    filtered_chunks: list[dict],
    draft_insight:   str,
    verification:    dict,          # {is_consistent, contradiction_text, confidence}
    final_insight:   str,           # финальный текст с учётом проверки
    recommended_product: dict,      # {name, reason, priority}
    llm_calls:       list[dict],    # лог всех LLM-вызовов (для аналитики бюджета)
    errors:          list[str],
  }
"""

from __future__ import annotations

import time
from typing import Any, Optional

from ..rag.retriever import Retriever, RetrievalResult
from .llm_client import LLMClient

# Минимальный порог cosine-сходства для CMI-чанков.
RELEVANCE_THRESHOLD = 0.40


# --------------------------------------------------------------------------- #
# State-тип (typed dict для читаемости)
# --------------------------------------------------------------------------- #

AgentState = dict[str, Any]


def new_state(company_id: str, event_text: Optional[str] = None) -> AgentState:
    return {
        "company_id": company_id,
        "event_text": event_text,
        "retrieval": None,
        "filtered_chunks": [],
        "draft_insight": "",
        "verification": {},
        "final_insight": "",
        "recommended_product": {},
        "llm_calls": [],
        "errors": [],
        "started_at": time.time(),
    }


# --------------------------------------------------------------------------- #
# Node 1: RETRIEVE
# --------------------------------------------------------------------------- #

def retrieve(state: AgentState, retriever: Retriever) -> AgentState:
    """Шаг 1: загрузка enriched-профиля + retrieval CMI и похожих компаний."""
    try:
        result = retriever.retrieve_for_company(
            state["company_id"],
            event_text=state.get("event_text"),
            k_cmi=5,
            k_similar=3,
        )
        state["retrieval"] = result
        print(f"  [retrieve] CMI по профилю: {len(result.cmi_chunks)}, "
              f"по событию: {len(result.cmi_chunks_for_event)}, "
              f"похожих: {len(result.similar_companies)}")
    except Exception as exc:
        state["errors"].append(f"retrieve: {exc}")
        print(f"  [retrieve] ERROR: {exc}")
    return state


# --------------------------------------------------------------------------- #
# Node 2: FILTER
# --------------------------------------------------------------------------- #

def filter_chunks(state: AgentState) -> AgentState:
    """Шаг 2: отсечь нерелевантные и дубликаты. Без LLM."""
    retrieval: Optional[RetrievalResult] = state.get("retrieval")
    if retrieval is None:
        return state

    seen_text = set()
    filtered = []
    # Приоритет — чанки по событию (если есть событие), потом по профилю.
    candidates = list(retrieval.cmi_chunks_for_event) + list(retrieval.cmi_chunks)
    for chunk in candidates:
        score = chunk.get("score", 0)
        if score < RELEVANCE_THRESHOLD:
            continue
        # Дедупликация по первым 200 символам (чанки из одного отчёта могут пересекаться).
        key = chunk["text"][:200]
        if key in seen_text:
            continue
        seen_text.add(key)
        filtered.append(chunk)

    state["filtered_chunks"] = filtered[:5]  # ограничиваем top-5 для контекста
    print(f"  [filter] Отфильтровано: {len(filtered)} → top-{len(state['filtered_chunks'])}")
    return state


# --------------------------------------------------------------------------- #
# Node 3: GENERATE (LLM call)
# --------------------------------------------------------------------------- #

GENERATE_SYSTEM = (
    "Ты — финансовый аналитик Альфа-Банка. Твоя задача — сгенерировать ОДИН "
    "короткий бизнес-инсайт для клиента банка на основе его профиля и "
    "релевантной макроаналитики. Инсайт должен:\n"
    "1. Объяснять, ПОЧЕМУ конкретное событие важно именно для этой компании.\n"
    "2. Указывать, какой риск или возможность создаётся.\n"
    "3. Предлагать КОНКРЕТНОЕ действие для ЛПР (CFO/казначей/гендир).\n"
    "4. Не превышать 4-5 предложений.\n"
    "5. Избегать общих фраз вроде 'необходимо следить за ситуацией'.\n"
    "Пиши на русском языке, деловым стилем."
)


def generate(state: AgentState, llm: LLMClient) -> AgentState:
    """Шаг 3: генерация чернового инсайта через LLM."""
    retrieval: Optional[RetrievalResult] = state.get("retrieval")
    if retrieval is None:
        state["errors"].append("generate: нет retrieval-данных")
        return state

    # Готовим контекст. Берём ТОЛЬКО отфильтрованные чанки, не весь retrieval.
    # Подменяем в RetrievalResult списки на отфильтрованные.
    filtered = state.get("filtered_chunks", [])
    # Делаем копию и подменяем
    from copy import copy
    r2 = copy(retrieval)
    r2.cmi_chunks = [c for c in filtered if c not in retrieval.cmi_chunks_for_event] or retrieval.cmi_chunks
    r2.cmi_chunks_for_event = [c for c in filtered if c in retrieval.cmi_chunks_for_event] or retrieval.cmi_chunks_for_event
    context = r2.to_prompt_context()

    prompt = (
        f"{context}\n\n"
        "=== ЗАДАНИЕ ===\n"
        "Сгенерируй ОДИН бизнес-инсайт для клиента. Формат:\n"
        "СОБЫТИЕ: <что произошло>\n"
        "ПОЧЕМУ ВАЖНО: <почему это влияет на эту компанию>\n"
        "РИСК/ВОЗМОЖНОСТЬ: <конкретный риск или возможность>\n"
        "РЕКОМЕНДАЦИЯ: <что делать ЛПР>\n"
    )

    result = llm.chat(prompt, system=GENERATE_SYSTEM, max_tokens=500, temperature=0.4)
    state["draft_insight"] = result["content"]
    state["llm_calls"].append({
        "node": "generate",
        "model": result["model"],
        "usage": result["usage"],
        "cost_rub_est": result["cost_rub_est"],
        "mock": result["mock"],
        "cached": result["cached"],
        "elapsed_sec": result["elapsed_sec"],
    })
    print(f"  [generate] mock={result['mock']} cached={result['cached']} "
          f"cost≈{result['cost_rub_est']} ₽")
    return state


# --------------------------------------------------------------------------- #
# Node 4: VERIFY (LLM call)
# --------------------------------------------------------------------------- #

VERIFY_SYSTEM = (
    "Ты — риск-менеджер Альфа-Банка. Проверяешь, согласуется ли предложенный "
    "инсайт с аналитикой банка. Если есть противоречие — укажи его явно. "
    "Если аналитика банка устарела или отсутствует — скажи об этом. "
    "Отвечай строго в формате JSON."
)


def verify(state: AgentState, llm: LLMClient) -> AgentState:
    """Шаг 4: проверка инсайта на противоречия с CMI."""
    if not state.get("draft_insight"):
        state["errors"].append("verify: нет draft_insight")
        return state

    retrieval: RetrievalResult = state["retrieval"]
    # Собираем CMI-цитаты для сверки.
    cmi_quotes = "\n\n".join(
        f"[{i+1}] {c.get('source_file', 'CMI')} (score={c['score']:.2f}):\n{c['text'][:500]}"
        for i, c in enumerate(state.get("filtered_chunks", [])[:3])
    )
    prompt = (
        f"=== ЧЕРНОВОЙ ИНСАЙТ ===\n{state['draft_insight']}\n\n"
        f"=== АНАЛИТИКА АЛЬФА-БАНКА ===\n{cmi_quotes or 'нет релевантной аналитики'}\n\n"
        "=== ЗАДАНИЕ ===\n"
        "Проверь, согласуется ли инсайт с аналитикой банка. "
        "Ответ строго в JSON:\n"
        "{\n"
        '  "is_consistent": true/false,\n'
        '  "confidence": "high|medium|low",\n'
        '  "contradiction_text": "<текст противоречия или null>",\n'
        '  "age_warning": "<если аналитика устарела — указать, или null>"\n'
        "}\n"
        "Только валидный JSON, без markdown-обёрток."
    )

    result = llm.chat(prompt, system=VERIFY_SYSTEM, max_tokens=300, temperature=0.2)
    state["llm_calls"].append({
        "node": "verify",
        "model": result["model"],
        "usage": result["usage"],
        "cost_rub_est": result["cost_rub_est"],
        "mock": result["mock"],
        "cached": result["cached"],
        "elapsed_sec": result["elapsed_sec"],
    })
    # Парсим JSON (с fallback на mock-структуру).
    verification = _parse_json_safe(result["content"])
    if not verification:
        verification = {
            "is_consistent": True,
            "confidence": "low",
            "contradiction_text": None,
            "age_warning": "не удалось распарсить ответ LLM",
            "_raw": result["content"][:200],
        }
    state["verification"] = verification
    print(f"  [verify] mock={result['mock']} consistent={verification.get('is_consistent')} "
          f"confidence={verification.get('confidence')}")

    # Финальный инсайт: если есть противоречие — добавляем оговорку.
    draft = state["draft_insight"]
    if verification.get("contradiction_text"):
        state["final_insight"] = (
            f"{draft}\n\n"
            f"⚠️ Внимание: {verification['contradiction_text']}"
        )
    elif verification.get("age_warning"):
        state["final_insight"] = (
            f"{draft}\n\n"
            f"ℹ️ {verification['age_warning']}"
        )
    else:
        state["final_insight"] = draft
    return state


def _parse_json_safe(text: str) -> Optional[dict]:
    """Безопасный парсинг JSON из ответа LLM (может быть с markdown-обёрткой)."""
    import json
    import re
    if not text:
        return None
    # Убираем ```json ... ``` обёртку.
    m = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.DOTALL)
    if m:
        text = m.group(1)
    # Пытаемся найти первый {...} блок.
    m = re.search(r"\{[^{}]*\}", text, re.DOTALL)
    if m and not text.strip().startswith("{"):
        text = m.group(0)
    try:
        return json.loads(text)
    except Exception:
        return None


# --------------------------------------------------------------------------- #
# Node 5: MATCH PRODUCT (LLM call)
# --------------------------------------------------------------------------- #

MATCH_PRODUCT_SYSTEM = (
    "Ты — продуктовый эксперт Альфа-Банка для крупного бизнеса. Подбираешь "
    "релевантный банковский продукт под конкретный инсайт. "
    "Используй только продукты из списка ниже. Отвечай строго в JSON."
)

# Каталог продуктов Альфа-Банка для крупного бизнеса (публичный сайт).
ALFA_PRODUCT_CATALOG = [
    "РКО (расчётно-кассовое обслуживание)",
    "Банковские гарантии",
    "Кредитование (оборотный капитал)",
    "Кредитование (инвестиционное)",
    "Лизинг",
    "Депозиты",
    "Зарплатный проект",
    "Факторинг",
    "ВЭД (валютно-обменные операции)",
    "Хеджирование (процентные/валютные свопы)",
]


def match_product(state: AgentState, llm: LLMClient) -> AgentState:
    """Шаг 5: подбор продукта Альфа-Банка под инсайт."""
    if not state.get("final_insight"):
        state["errors"].append("match_product: нет final_insight")
        return state

    retrieval: RetrievalResult = state["retrieval"]
    existing_products = ", ".join(retrieval.company_products) or "нет"

    prompt = (
        f"=== ИНСАЙТ ===\n{state['final_insight']}\n\n"
        f"=== ПРОДУКТЫ КЛИЕНТА УЖЕ ЕСТЬ ===\n{existing_products}\n\n"
        f"=== КАТАЛОГ ПРОДУКТОВ АЛЬФА-БАНКА ===\n"
        + "\n".join(f"- {p}" for p in ALFA_PRODUCT_CATALOG)
        + "\n\n=== ЗАДАНИЕ ===\n"
        "Подбери ОДИН продукт из каталога, который максимально релевантен "
        "инсайту. Если у клиента уже есть этот продукт — предложи другой. "
        "Ответ строго в JSON:\n"
        "{\n"
        '  "product": "<название из каталога>",\n'
        '  "reason": "<почему именно этот продукт>",\n'
        '  "priority": "high|medium|low",\n'
        '  "cross_sell": true/false\n'
        "}\n"
        "Только валидный JSON."
    )

    result = llm.chat(prompt, system=MATCH_PRODUCT_SYSTEM,
                      max_tokens=250, temperature=0.3)
    state["llm_calls"].append({
        "node": "match_product",
        "model": result["model"],
        "usage": result["usage"],
        "cost_rub_est": result["cost_rub_est"],
        "mock": result["mock"],
        "cached": result["cached"],
        "elapsed_sec": result["elapsed_sec"],
    })
    product = _parse_json_safe(result["content"])
    if not product:
        product = {
            "product": "Кредитование (оборотный капитал)",
            "reason": "универсальный ответ для торговых компаний",
            "priority": "medium",
            "cross_sell": True,
            "_raw": result["content"][:200],
        }
    state["recommended_product"] = product
    print(f"  [match_product] mock={result['mock']} "
          f"product={product.get('product')} priority={product.get('priority')}")
    return state


# --------------------------------------------------------------------------- #
# Сводка по cost
# --------------------------------------------------------------------------- #

def total_cost(state: AgentState) -> float:
    return round(sum(c.get("cost_rub_est", 0) for c in state.get("llm_calls", [])), 4)

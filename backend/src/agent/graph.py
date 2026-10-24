"""
LangGraph-пайплайн генерации инсайта.

Graph:
  START → retrieve → filter → generate → verify → match_product → END

Особенности:
- Узлы обёрнуты в functools.partial, чтобы передать им singleton-зависимости
  (Retriever, LLMClient) без глобального состояния.
- Если retrieval падает — граф всё равно доходит до END с errors в state.
- Каждый узел пишет в state['llm_calls'] лог LLM-запросов (для бюджет-контроля).

Запуск:
  python -m backend.src.agent.graph --company U_92
  python -m backend.src.agent.graph --company U_92 --event "ЦБ сохранил ставку 14%"
  python -m backend.src.agent.graph --company U_92 --api-key sk-xxx
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from functools import partial
from pathlib import Path
from typing import Any, Optional

from langgraph.graph import StateGraph, END

from ..rag.retriever import Retriever
from .llm_client import LLMClient, DEFAULT_MODEL
from . import nodes
from .nodes import AgentState, new_state


# --------------------------------------------------------------------------- #
# Сборка графа
# --------------------------------------------------------------------------- #

def build_insight_graph(retriever: Retriever, llm: LLMClient):
    """Возвращает скомпилированный LangGraph-пайплайн.

    Singleton-зависимости (retriever, llm) передаются через partial,
    чтобы узлы имели к ним доступ без глобального state.
    """
    g = StateGraph(dict)

    g.add_node("retrieve",       partial(nodes.retrieve, retriever=retriever))
    g.add_node("filter",         partial(nodes.filter_chunks))
    g.add_node("generate",       partial(nodes.generate, llm=llm))
    g.add_node("verify",         partial(nodes.verify, llm=llm))
    g.add_node("match_product",  partial(nodes.match_product, llm=llm))

    g.set_entry_point("retrieve")
    g.add_edge("retrieve",      "filter")
    g.add_edge("filter",        "generate")

    # Условный переход: если generate упал — в END, иначе в verify.
    def after_generate(state: AgentState) -> str:
        if state.get("errors") and not state.get("draft_insight"):
            return END
        return "verify"
    g.add_conditional_edges("generate", after_generate)

    g.add_edge("verify",        "match_product")
    g.add_edge("match_product", END)

    return g.compile()


# --------------------------------------------------------------------------- #
# High-level API
# --------------------------------------------------------------------------- #

def run_pipeline(company_id: str,
                 event_text: Optional[str] = None,
                 api_key: Optional[str] = None,
                 model: str = DEFAULT_MODEL,
                 use_cache: bool = True) -> AgentState:
    """Одна точка входа: запускает весь пайплайн для компании + события."""
    retriever = Retriever()
    llm = LLMClient(api_key=api_key, model=model, use_cache=use_cache)
    graph = build_insight_graph(retriever, llm)

    state = new_state(company_id, event_text)
    print(f"\n{'='*70}")
    print(f"Пайплайн для компании: {company_id}")
    if event_text:
        print(f"Событие:              {event_text[:80]}{'...' if len(event_text)>80 else ''}")
    print(f"LLM-режим:            {'MOCK' if llm.mock_mode else 'REAL (' + model + ')'}")
    print(f"{'='*70}\n")

    t0 = time.time()
    final_state = graph.invoke(state, config={"recursion_limit": 20})
    final_state["total_elapsed_sec"] = round(time.time() - t0, 1)
    final_state["total_cost_rub"] = nodes.total_cost(final_state)
    return final_state


# --------------------------------------------------------------------------- #
# Pretty-print результата
# --------------------------------------------------------------------------- #

def print_result(state: AgentState) -> None:
    print(f"\n{'='*70}")
    print("РЕЗУЛЬТАТ ПАЙПЛАЙНА")
    print(f"{'='*70}")
    print(f"Компания:          {state['company_id']}")
    print(f"Время:             {state.get('total_elapsed_sec', '?')} сек")
    print(f"Стоимость LLM:     {state.get('total_cost_rub', 0)} ₽")
    print(f"LLM-вызовов:       {len(state.get('llm_calls', []))}")
    print(f"Ошибок:            {len(state.get('errors', []))}")
    if state.get("errors"):
        for e in state["errors"]:
            print(f"  ! {e}")
    print()
    print("--- ИНСАЙТ ---")
    print(state.get("final_insight") or state.get("draft_insight") or "(пусто)")
    print()
    print("--- ПРОВЕРКА ---")
    v = state.get("verification", {})
    if v:
        print(f"  consistent:  {v.get('is_consistent')}")
        print(f"  confidence:  {v.get('confidence')}")
        if v.get("contradiction_text"):
            print(f"  contradiction: {v['contradiction_text']}")
        if v.get("age_warning"):
            print(f"  age_warning:  {v['age_warning']}")
    print()
    print("--- РЕКОМЕНДУЕМЫЙ ПРОДУКТ ---")
    p = state.get("recommended_product", {})
    if p:
        print(f"  product:   {p.get('product')}")
        print(f"  priority:  {p.get('priority')}")
        print(f"  cross_sell:{p.get('cross_sell')}")
        print(f"  reason:    {p.get('reason')}")
    print()
    print("--- ЛОГ LLM-ВЫЗОВОВ ---")
    for c in state.get("llm_calls", []):
        print(f"  {c['node']:<14} model={c['model']:<28} "
              f"mock={c['mock']!s:<5} cached={c['cached']!s:<5} "
              f"cost={c['cost_rub_est']} ₽")


# --------------------------------------------------------------------------- #
# CLI
# --------------------------------------------------------------------------- #

def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--company", required=True, help="SYNTHETIC_U компании")
    parser.add_argument("--event", default=None, help="Текст внешнего события")
    parser.add_argument("--api-key", default=None)
    parser.add_argument("--model", default=DEFAULT_MODEL)
    parser.add_argument("--no-cache", action="store_true")
    parser.add_argument("--save-json", default=None,
                        help="Путь для сохранения state в JSON")
    args = parser.parse_args()

    state = run_pipeline(
        company_id=args.company,
        event_text=args.event,
        api_key=args.api_key,
        model=args.model,
        use_cache=not args.no_cache,
    )
    print_result(state)

    if args.save_json:
        # Сериализуем с обработкой non-serializable полей.
        from copy import copy
        out = copy(state)
        # RetrievalResult → dict
        if out.get("retrieval") is not None:
            from dataclasses import asdict
            out["retrieval"] = asdict(out["retrieval"])
        Path(args.save_json).write_text(
            json.dumps(out, ensure_ascii=False, indent=2, default=str),
            encoding="utf-8",
        )
        print(f"\nСохранено в: {args.save_json}")
    return 0 if not state.get("errors") else 1


if __name__ == "__main__":
    sys.exit(main())

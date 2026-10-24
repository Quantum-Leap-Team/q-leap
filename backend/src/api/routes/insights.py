"""Роутер: генерация инсайтов через LangGraph пайплайн."""

from __future__ import annotations

import os
from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ...agent.graph import run_pipeline
from ...agent.llm_client import DEFAULT_MODEL

router = APIRouter()


class InsightRequest(BaseModel):
    company_id: str = Field(..., description="SYNTHETIC_U компании")
    event_text: Optional[str] = Field(None, description="Внешнее событие/новость")
    model: str = Field(DEFAULT_MODEL, description="Разрешённая LLM модель")
    use_cache: bool = Field(True, description="Использовать кеш LLM-ответов")


@router.post("")
@router.post("/")
def generate_insight(req: InsightRequest):
    """Запуск полного пайплайна: retrieve → filter → generate → verify → match_product."""
    api_key = os.environ.get("ALPHA_API_KEY") or os.environ.get("API_TOKEN")
    try:
        state = run_pipeline(
            company_id=req.company_id,
            event_text=req.event_text,
            api_key=api_key,
            model=req.model,
            use_cache=req.use_cache,
        )
    except ValueError as exc:
        raise HTTPException(404, str(exc))
    except Exception as exc:
        raise HTTPException(500, f"Пайплайн упал: {exc}")

    # Сериализация.
    from dataclasses import asdict
    retrieval_dict = None
    if state.get("retrieval") is not None:
        try:
            retrieval_dict = asdict(state["retrieval"])
        except Exception:
            retrieval_dict = None

    return {
        "company_id": state["company_id"],
        "event_text": state.get("event_text"),
        "insight": state.get("final_insight") or state.get("draft_insight", ""),
        "draft_insight": state.get("draft_insight", ""),
        "verification": state.get("verification", {}),
        "recommended_product": state.get("recommended_product", {}),
        "retrieval": retrieval_dict,
        "llm_calls": state.get("llm_calls", []),
        "errors": state.get("errors", []),
        "total_elapsed_sec": state.get("total_elapsed_sec"),
        "total_cost_rub": state.get("total_cost_rub", 0),
    }

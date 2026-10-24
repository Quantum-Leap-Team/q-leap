"""Роутер: статус LLM API ключа."""

from __future__ import annotations

import os

from fastapi import APIRouter

from ...agent.llm_client import LLMClient

router = APIRouter()


@router.get("/balance")
def get_balance():
    api_key = os.environ.get("ALPHA_API_KEY") or os.environ.get("API_TOKEN")
    client = LLMClient(api_key=api_key)
    info = client.check_key()
    info["active_model"] = client.model
    info["mock_mode"] = client.mock_mode
    return info


@router.get("/models")
def list_models():
    """Список разрешённых моделей с ценами."""
    from ...agent.llm_client import MODEL_PRICING

    return {
        "models": [
            {"id": mid, "price_in_per_1m": p_in, "price_out_per_1m": p_out}
            for mid, (p_in, p_out) in MODEL_PRICING.items()
        ]
    }

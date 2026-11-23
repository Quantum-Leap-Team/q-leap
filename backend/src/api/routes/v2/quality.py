"""Качество и прозрачность: статус, обратная связь, журнал использования, метрики, инструменты и аудит агента."""

from __future__ import annotations

import json
from typing import Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from ....agent import quality
from ....agent.llm import AgentLLM
from ....agent.tools import AUDIT_FILE, REGISTRY
from ....core import usage
from ....core.feed import invalidate_portfolio_cache
from ....core.data import get_store
from ....core.news_service import REFRESH_STATUS, all_events
from ....core.periods import news_as_of
from ....core.research import get_research
from ....core.semantic import mode as semantic_mode
from ....core.taxonomy import ROLE_LENSES
from .deps import current_user, in_thread

router = APIRouter()


@router.get("/status")
async def status():
    store, research = await in_thread(get_store), await in_thread(get_research)
    as_of = news_as_of()
    return {
        "llm": await in_thread(lambda: AgentLLM().status()),
        "profiles_source": store.source.split("/")[-1],
        "companies": int(len(store.profiles)),
        "large_business": int(store.profiles["is_large_business"].sum()),
        "graph_source": store.graph_source,
        "research_chunks": len(research.chunks),
        "research_mode": research.mode,
        "semantic_mode": semantic_mode(),
        "events": len(all_events()),
        "real_events": len(all_events(include_demo=False)),
        "news_refresh": REFRESH_STATUS,
        "news_as_of": as_of.isoformat(timespec="minutes") if as_of else None,  # нет свежих новостей
        "roles": {k: v["label"] for k, v in ROLE_LENSES.items()},
    }


class TrackIn(BaseModel):
    kind: str = Field(..., max_length=20)
    page: Optional[str] = Field(None, max_length=30)
    company_id: Optional[str] = Field(None, max_length=20)
    event_id: Optional[str] = Field(None, max_length=40)
    rank: Optional[int] = Field(None, ge=1, le=500)  # позиция события в ленте, если открыто из ленты


@router.post("/track")
async def track(body: TrackIn):
    """События интерфейса для продуктовых метрик — без текста и содержимого запросов."""
    try:
        await usage.record_usage(current_user()["login"], body.model_dump(exclude_none=True))
    except ValueError as exc:
        raise HTTPException(422, str(exc))
    if body.kind == "hide":
        invalidate_portfolio_cache()
    return {"ok": True}


class FeedbackIn(BaseModel):
    insight_id: Optional[str] = None
    company_id: Optional[str] = None
    event_id: Optional[str] = None
    rating: int = Field(..., ge=-1, le=1)
    section: Optional[str] = Field(None, max_length=50)
    comment: Optional[str] = Field(None, max_length=1000)
    role: Optional[str] = None


@router.post("/feedback")
async def feedback(body: FeedbackIn):
    await usage.record_feedback(body.model_dump())
    invalidate_portfolio_cache()
    return {"ok": True}


@router.get("/metrics")
async def metrics():
    """Метрики качества контента, персонализации и AI-компонентов, продуктовые метрики (docs/METRICS.md)."""
    return await quality.quality_metrics()


@router.get("/model/provenance")
async def model_provenance():
    """Откуда факторы и отраслевые веса — и как они проверены."""
    return await in_thread(quality.model_provenance)


@router.get("/agent/tools")
async def agent_tools():
    return {"tools": REGISTRY.describe(),
            "policy": "Только read-only инструменты из allowlist; вызовы журналируются; "
                      "в LLM передаются обезличенные идентификаторы и агрегаты"}


@router.get("/agent/audit")
async def agent_audit(limit: int = Query(50, ge=1, le=500)):
    return {"items": await in_thread(_audit_tail, limit)}


def _audit_tail(limit: int) -> list[dict]:
    if not AUDIT_FILE.exists():
        return []
    lines = AUDIT_FILE.read_text(encoding="utf-8").splitlines()[-limit:]
    return [json.loads(x) for x in reversed(lines) if x.strip()]

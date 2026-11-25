"""Качество и прозрачность: статус, обратная связь, журнал использования, метрики, инструменты и аудит агента."""

from __future__ import annotations

import json
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from ....agent import quality
from ....config import get_settings
from ....agent.llm import AgentLLM
from ....agent.tools import AUDIT_FILE, REGISTRY
from ....core import usage
from ....core.feed import invalidate_portfolio_cache
from ....core.data import get_store
from ....core.news_service import REFRESH_STATUS, all_events, get_event
from ....core.periods import news_as_of
from ....core.research import get_research
from ....core.semantic import mode as semantic_mode
from ....core.taxonomy import ROLE_LENSES
from ....core.users import DEMO_LOGINS, norm_role
from .deps import check_company, current_user, in_thread, require_demo_tools

router = APIRouter()


@router.get("/status")
async def status():
    as_of = news_as_of()
    demo_tools = get_settings().demo_tools
    llm = await in_thread(lambda: AgentLLM().status())
    common = {
        "status": "ok",
        "demo_tools": demo_tools,
        "llm": {"available": llm["available"]},
        "news_as_of": as_of.isoformat(timespec="minutes") if as_of else None,
        "roles": {k: v["label"] for k, v in ROLE_LENSES.items()},
    }
    if not demo_tools:
        return common
    store, research = await in_thread(get_store), await in_thread(get_research)
    return {
        **common,
        "llm": llm,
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
    }


class TrackIn(BaseModel):
    kind: str = Field(..., max_length=20)
    page: Optional[str] = Field(None, max_length=30)
    company_id: Optional[str] = Field(None, max_length=20)
    event_id: Optional[str] = Field(None, max_length=80)
    role: Optional[str] = Field(None, max_length=20)
    rank: Optional[int] = Field(None, ge=1, le=500)  # позиция события в ленте, если открыто из ленты


@router.post("/track")
async def track(body: TrackIn):
    """События интерфейса для продуктовых метрик — без текста и содержимого запросов."""
    if body.company_id:
        check_company(body.company_id)
    try:
        user = current_user()
        event = await in_thread(get_event, body.event_id) if body.event_id else None
        await usage.record_usage(user["login"], {
            **body.model_dump(exclude_none=True),
            "role": norm_role(body.role or user.get("role")),
            "is_demo": user["login"] in DEMO_LOGINS or bool((event or {}).get("is_synthetic")),
        })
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
    if body.company_id:
        check_company(body.company_id)
    await usage.record_feedback(body.model_dump())
    invalidate_portfolio_cache()
    return {"ok": True}


@router.get("/metrics", dependencies=[Depends(require_demo_tools)])
async def metrics():
    """Метрики качества контента, персонализации и AI-компонентов, продуктовые метрики (docs/METRICS.md)."""
    return await quality.quality_metrics()


@router.get("/model/provenance", dependencies=[Depends(require_demo_tools)])
async def model_provenance():
    """Откуда факторы и отраслевые веса — и как они проверены."""
    return await in_thread(quality.model_provenance)


@router.get("/agent/tools", dependencies=[Depends(require_demo_tools)])
async def agent_tools():
    return {"tools": REGISTRY.describe(),
            "policy": "Только read-only инструменты из allowlist; вызовы журналируются; "
                      "в LLM передаются обезличенные идентификаторы и агрегаты"}


@router.get("/agent/audit", dependencies=[Depends(require_demo_tools)])
async def agent_audit(limit: int = Query(50, ge=1, le=500)):
    return {"items": await in_thread(_audit_tail, limit)}


def _audit_tail(limit: int) -> list[dict]:
    if not AUDIT_FILE.exists():
        return []
    lines = AUDIT_FILE.read_text(encoding="utf-8").splitlines()[-limit:]
    return [json.loads(x) for x in reversed(lines) if x.strip()]

"""Качество и прозрачность: статус, обратная связь, журнал использования, метрики, инструменты и аудит агента."""

from __future__ import annotations

import json
import os

from fastapi import APIRouter, HTTPException, Query, Response

from ....agent import quality
from ....agent.llm import AgentLLM
from ....agent.reranker import reranker_enabled
from ....agent.tools import AUDIT_FILE, REGISTRY
from ....core import ltr, usage
from ....core.feed import invalidate_portfolio_cache
from ....core.data import get_store
from ....core.news_service import REFRESH_STATUS, event_counts
from ....core.periods import news_as_of
from ....core.research import get_research
from ....core.semantic import mode as semantic_mode
from ....core.taxonomy import ROLE_LENSES
from .deps import check_company, current_user, failed_request, in_thread
from .insights import visible_insight
from ..schemas import TrackIn, FeedbackIn

router = APIRouter()


@router.get("/status")
async def status():
    def _collect_status() -> dict:
        store = get_store()
        research = get_research()
        as_of = news_as_of()
        total_events, real_events = event_counts()
        return {
            "llm": AgentLLM().status(),
            "profiles_source": store.source.split("/")[-1],
            "companies": int(len(store.profiles)),
            "large_business": int(store.profiles["is_large_business"].sum()),
            "graph_source": store.graph_source,
            "research_chunks": len(research.chunks),
            "research_mode": research.mode,
            "semantic_mode": semantic_mode(),
            "reranker_enabled": reranker_enabled(),
            "ltr_model": (
                {"active": True, "samples": m["samples"], "pairs": m["pairs"], "trained_at": m.get("trained_at")}
                if (m := ltr.load_model()) else {"active": False}
            ),
            "events": total_events,
            "real_events": real_events,
            "news_refresh": REFRESH_STATUS,
            "news_as_of": as_of.isoformat(timespec="minutes") if as_of else None,
            "roles": {k: v["label"] for k, v in ROLE_LENSES.items()},
        }

    return await in_thread(_collect_status)


@router.post("/track")
async def track(body: TrackIn):
    """События интерфейса для продуктовых метрик — без текста и содержимого запросов."""
    if body.company_id:
        check_company(body.company_id)
    try:
        await usage.record_usage(current_user()["login"], body.model_dump(exclude_none=True))
    except ValueError as exc:
        raise failed_request(422, "Некорректное событие статистики", exc) from exc
    if body.kind == "hide":
        invalidate_portfolio_cache(body.company_id)
    return {"ok": True}


async def _feedback_insight(insight_id: str) -> tuple[str, dict]:
    user = current_user()
    login = user["login"]
    insight = await visible_insight(insight_id, own_company_only=True)
    return login, insight


@router.get("/feedback/{insight_id}")
async def read_feedback(insight_id: str, response: Response):
    login, _ = await _feedback_insight(insight_id)
    response.headers["Cache-Control"] = "no-store"
    return {"rating": await usage.feedback_rating(login, insight_id)}


@router.post("/feedback")
async def feedback(body: FeedbackIn):
    login, insight = await _feedback_insight(body.insight_id)
    if body.rating not in (-1, 1):
        raise HTTPException(422, "Оценка должна быть -1 или 1")
    details = {"company_id": insight["company_id"], "event_id": insight["event"]["id"], "role": insight["role"]}
    if any(getattr(body, k) is not None and getattr(body, k) != v for k, v in details.items()):
        raise HTTPException(422, "Оценка не соответствует указанному разбору")
    await usage.record_feedback(login, {"insight_id": body.insight_id, "rating": body.rating,
                                        "section": body.section, "comment": body.comment, **details})
    invalidate_portfolio_cache(insight["company_id"])
    return {"ok": True, "rating": body.rating}


@router.get("/metrics")
async def metrics():
    """Метрики качества контента, персонализации и AI-компонентов, продуктовые метрики (docs/METRICS.md)."""
    return await quality.quality_metrics()


@router.post("/quality/retrain-ltr")
async def retrain_ltr(days: int = Query(180, ge=7, le=365)):
    """Переобучить Stage 4 Pairwise LTR на накопленных оценках и скрытиях пользователей в БД."""
    rows = await usage.load_ltr_feedback_pairs(days=days)
    return await in_thread(ltr.retrain_from_feedback_rows, rows)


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
    try:
        chunk_bytes = max(65536, limit * 1024)
        with AUDIT_FILE.open("rb") as f:
            size = os.fstat(f.fileno()).st_size
            start = max(0, size - chunk_bytes)
            partial = False
            if start:
                f.seek(start - 1)
                partial = f.read(1) != b"\n"
            lines = f.read(min(size, chunk_bytes)).decode("utf-8", errors="replace").splitlines()
            if partial:
                lines = lines[1:]
    except OSError:
        return []
    out: list[dict] = []
    for line in reversed(lines):
        s = line.strip()
        if not s:
            continue
        try:
            item = json.loads(s)
        except json.JSONDecodeError:
            continue
        if isinstance(item, dict):
            out.append(item)
            if len(out) >= limit:
                break
    return out

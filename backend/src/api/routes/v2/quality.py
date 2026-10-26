"""Качество и прозрачность: статус, обратная связь, журнал использования, метрики, инструменты и аудит агента."""

from __future__ import annotations

import json
from collections import Counter
from datetime import datetime, timedelta
from typing import Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from ....agent.insight_agent import INSIGHTS_DIR
from ....agent.llm import AgentLLM
from ....agent.tools import AUDIT_FILE, REGISTRY
from ....core import actions as acts
from ....core.data import DATA_DIR, RUNTIME_DIR, get_store
from ....core.news_service import REFRESH_STATUS, all_events
from ....core.periods import news_as_of
from ....core.research import get_research
from ....core.semantic import mode as semantic_mode
from ....core.taxonomy import FACTORS, ROLE_LENSES
from .deps import current_user

router = APIRouter()


FEEDBACK_FILE = RUNTIME_DIR / "feedback" / "feedback.jsonl"


@router.get("/status")
def status():
    store = get_store()
    df = store.profiles
    research = get_research()
    return {
        "llm": AgentLLM().status(),
        "profiles_source": store.source.split("/")[-1],
        "companies": int(len(df)),
        "large_business": int(df["is_large_business"].sum()),
        "graph_source": store.graph_source,
        "research_chunks": len(research.chunks),
        "research_mode": research.mode,
        "semantic_mode": semantic_mode(),
        "events": len(all_events()),
        "real_events": len(all_events(include_demo=False)),
        "news_refresh": REFRESH_STATUS,
        "news_as_of": news_as_of().isoformat(timespec="minutes") if news_as_of() else None,  # нет свежих новостей
        "roles": {k: v["label"] for k, v in ROLE_LENSES.items()},
    }


class FeedbackIn(BaseModel):
    insight_id: Optional[str] = None
    company_id: Optional[str] = None
    event_id: Optional[str] = None
    rating: int = Field(..., ge=-1, le=1)
    section: Optional[str] = Field(None, max_length=50)
    comment: Optional[str] = Field(None, max_length=1000)
    role: Optional[str] = None


USAGE_FILE = RUNTIME_DIR / "usage" / "events.jsonl"


USAGE_KINDS = {"page", "insight_open", "brief_open", "hide", "pdf", "ask", "notify_on"}


class TrackIn(BaseModel):
    kind: str = Field(..., max_length=20)
    page: Optional[str] = Field(None, max_length=30)
    company_id: Optional[str] = Field(None, max_length=20)
    event_id: Optional[str] = Field(None, max_length=40)
    rank: Optional[int] = Field(None, ge=1, le=500)  # позиция события в ленте, если открыто из ленты


@router.post("/track")
def track(body: TrackIn):
    """События интерфейса для продуктовых метрик: тип, страница, компания, позиция в ленте. Без текста и без
    содержимого запросов; пользователь — логин демо-учётки (в банке — псевдоним клиента)."""
    if body.kind not in USAGE_KINDS:
        raise HTTPException(422, "Неизвестный тип события")
    USAGE_FILE.parent.mkdir(parents=True, exist_ok=True)
    rec = {"ts": datetime.now().isoformat(timespec="seconds"), "user": current_user()["login"],
           **body.model_dump(exclude_none=True)}
    with USAGE_FILE.open("a", encoding="utf-8") as f:
        f.write(json.dumps(rec, ensure_ascii=False) + "\n")
    return {"ok": True}


def product_metrics(days: int = 7) -> dict:
    """Продуктовые метрики за последние `days` дней. Формулы и как ими пользоваться — docs/METRICS.md."""
    since = (datetime.now() - timedelta(days=days)).isoformat()
    try:
        rows = [json.loads(x) for x in USAGE_FILE.read_text(encoding="utf-8").splitlines() if x.strip()]
    except OSError:
        rows = []
    rows = [r for r in rows if r["ts"] >= since]
    visits = {(r["user"], r["ts"][:10]) for r in rows}                       # визит = пользователь × день
    feed_visits = {(r["user"], r["ts"][:10]) for r in rows if r["kind"] == "page" and r.get("page") == "radar"}
    open_visits = {(r["user"], r["ts"][:10]) for r in rows if r["kind"] == "insight_open"}
    opens = [r for r in rows if r["kind"] == "insight_open"]
    ranks = sorted(r["rank"] for r in opens if r.get("rank"))
    users = {r["user"] for r in rows}
    first_day = {}
    for r in sorted(rows, key=lambda r: r["ts"]):
        first_day.setdefault(r["user"], r["ts"][:10])
    returned = {u for u, d in visits if d > first_day[u]}
    tasks = [t for t in acts.list_tasks() if t["created_at"] >= since]
    reqs = [x for x in acts.list_requests() if x["created_at"] >= since]
    opened_events = {r.get("event_id") for r in opens if r.get("event_id")}
    acted_events = {t["event_id"] for t in tasks if t.get("event_id")} | {x["event_id"] for x in reqs if x.get("event_id")}
    try:
        fb = [json.loads(x) for x in FEEDBACK_FILE.read_text(encoding="utf-8").splitlines() if x.strip()]
    except OSError:
        fb = []
    fb = [f for f in fb if f["ts"] >= since]
    share = lambda a, b: round(a / b, 3) if b else None  # noqa: E731
    return {
        "days": days, "events": len(rows),
        "active_users": len(users),
        "returning_share": share(len(returned), len(users)),
        "feed_to_insight": share(len(feed_visits & open_visits), len(feed_visits)),
        "median_open_rank": ranks[len(ranks) // 2] if ranks else None,
        "insights_opened": len(opens),
        "action_rate": share(len(opened_events & acted_events), len(opened_events)),
        "tasks_created": len(tasks), "tasks_done_share": share(sum(t["status"] == "done" for t in tasks), len(tasks)),
        "bank_requests": len(reqs),
        "hide_rate": share(sum(r["kind"] == "hide" for r in rows), len(opens) + sum(r["kind"] == "hide" for r in rows)),
        "useful_share": share(sum(f["rating"] > 0 for f in fb), len(fb)),
        "pdf_exports": sum(r["kind"] == "pdf" for r in rows),
    }


@router.post("/feedback")
def feedback(body: FeedbackIn):
    FEEDBACK_FILE.parent.mkdir(parents=True, exist_ok=True)
    rec = {"ts": datetime.now().isoformat(timespec="seconds"), **body.model_dump()}
    with FEEDBACK_FILE.open("a", encoding="utf-8") as f:
        f.write(json.dumps(rec, ensure_ascii=False) + "\n")
    return {"ok": True}


@router.get("/metrics")
def metrics():
    """Метрики качества контента, персонализации и AI-компонентов (критерий 08)."""
    ins = []
    if INSIGHTS_DIR.exists():
        for p in sorted(INSIGHTS_DIR.glob("ins_*.json"))[-500:]:
            try:
                ins.append(json.loads(p.read_text(encoding="utf-8")))
            except Exception:
                continue
    fb = []
    if FEEDBACK_FILE.exists():
        fb = [json.loads(line) for line in FEEDBACK_FILE.read_text(encoding="utf-8").splitlines() if line.strip()]

    def avg(xs):
        xs = [x for x in xs if x is not None]
        return round(sum(xs) / len(xs), 3) if xs else None

    issues = Counter(i["code"] for r in ins for i in r.get("checks", {}).get("issues", []))
    return {
        "insights": len(ins),
        "content_quality": {
            "grounding_ratio_avg": avg([r["confidence"].get("grounding_ratio") for r in ins]),
            "bank_view_coverage": avg([1.0 if r["bank_view"].get("available") else 0.0 for r in ins]),
            "confidence_high_share": avg([1.0 if r["confidence"]["level"] == "high" else 0.0 for r in ins]),
            "critic_issues": dict(issues.most_common()),
            "self_correction_rate": avg([1.0 if r["checks"]["iterations"] > 1 else 0.0 for r in ins]),
        },
        "ai_components": {
            "llm_share": avg([1.0 if r["mode"] == "llm" else 0.0 for r in ins]),
            "latency_sec_avg": avg([r["usage"]["elapsed_sec"] for r in ins]),
            "cost_rub_avg": avg([r["usage"]["cost_rub"] for r in ins]),
            "cost_rub_total": round(sum(r["usage"]["cost_rub"] for r in ins), 3),
        },
        "personalization": {
            "relevance_avg": avg([r["relevance"]["relevance"] for r in ins]),
            "distinct_companies": len({r["company_id"] for r in ins}),
            "roles": dict(Counter(r["role"] for r in ins)),
        },
        "feedback": {
            "total": len(fb),
            "positive_share": avg([1.0 if f["rating"] > 0 else 0.0 for f in fb]),
            "by_section": dict(Counter(f.get("section") or "общая" for f in fb if f["rating"] < 0)),
        },
        "product": product_metrics(7),
        "offline_eval": _read_json(DATA_DIR / "eval" / "baseline.json"),
        "judges": _judges_summary(),
    }


def _read_json(path) -> Optional[dict]:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def _judges_summary() -> Optional[dict]:
    """Итоги независимых LLM-судей (scripts/llm_judge.py), если их запускали."""
    j = _read_json(DATA_DIR / "eval" / "judges.json")
    if not j:
        return None
    return {k: j.get(k) for k in ("generated_at", "insights", "axes", "summary", "cost_rub")} | {
        "issues": [i for r in j.get("rows", []) for i in r.get("issues", [])][:8]}


@router.get("/model/provenance")
def model_provenance():
    """Откуда факторы и отраслевые веса — и как они проверены."""
    from ....core.taxonomy import sensitivity_source
    root = DATA_DIR
    def _j(path):
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return None
    fe = _j(root / "model" / "factor_evidence.json") or []
    return {
        "factors": {
            "total": len(FACTORS),
            "by_basis": dict(Counter(r["basis"] for r in fe)),
            "items": [{"factor": r["factor"], "label": r["label"], "basis": r["basis"],
                       "reports": len(r["reports"]), "bank_view_chunks": r["bank_view_chunks"]} for r in fe],
        },
        "sensitivity": sensitivity_source(),
        "relevance": {
            "method": "Каждое событие получает оценку связи с профилем компании (факторы, отрасль, "
                      "контрагенты, регион); в ленте остаются события с оценкой от 20 из 100.",
        },
    }


@router.get("/agent/tools")
def agent_tools():
    return {"tools": REGISTRY.describe(),
            "policy": "Только read-only инструменты из allowlist; вызовы журналируются; "
                      "в LLM передаются обезличенные идентификаторы и агрегаты"}


@router.get("/agent/audit")
def agent_audit(limit: int = Query(50, ge=1, le=500)):
    if not AUDIT_FILE.exists():
        return {"items": []}
    lines = AUDIT_FILE.read_text(encoding="utf-8").splitlines()[-limit:]
    return {"items": [json.loads(x) for x in reversed(lines) if x.strip()]}

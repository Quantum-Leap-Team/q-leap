"""
Метрики качества разборов и прозрачность модели: подтверждённость, самокоррекции, стоимость,
персонализация, отзывы, офлайн-оценка, LLM-судьи и происхождение факторов (docs/METRICS.md).
"""

from __future__ import annotations

import asyncio
import json
from collections import Counter
from typing import Optional

from ..core.data import DATA_DIR, RUNTIME_DIR
from ..core.taxonomy import FACTORS, sensitivity_source
from ..core.usage import load_feedback, product_metrics
from .insight_agent import list_insights


def _read_json(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def _offline_eval_summary() -> Optional[dict]:
    """Полная сводка офлайн-метрик персонализации (Hit@3, Hit@5, NDCG@5, MRR, Diversity, Coverage, Freshness).

    Берёт свежий eval_report.json (если прогонялся), дополняя базовой линией data/eval/baseline.json."""
    base = _read_json(DATA_DIR / "eval" / "baseline.json") or {}
    report = _read_json(RUNTIME_DIR / "eval_report.json") or _read_json(DATA_DIR / "eval" / "eval_report.json")
    if not base and not report:
        return None
    out = dict(base)
    if isinstance(report, dict):
        rk = report.get("ranking") or {}
        pers = report.get("personalization") or {}
        ag = report.get("agent") or {}
        for k in ("hit@3", "hit@5", "mrr", "ndcg@5"):
            if rk.get(k) is not None:
                out[k] = rk[k]
        for k in ("top5_overlap", "role_overlap", "diversity", "coverage", "freshness_days_median"):
            if pers.get(k) is not None:
                out[k] = pers[k]
        for k in ("completeness", "grounding", "bank_view_coverage", "time_to_insight_sec"):
            if ag.get(k) is not None:
                out[k] = ag[k]
    return out


def _avg(xs) -> Optional[float]:
    xs = [x for x in xs if x is not None]
    return round(sum(xs) / len(xs), 3) if xs else None


async def quality_metrics() -> dict:
    """Метрики качества контента, персонализации и AI-компонентов по последним 500 разборам."""
    ins = await asyncio.to_thread(list_insights, 500)
    fb = await load_feedback()
    issues = Counter(i["code"] for r in ins for i in r.get("checks", {}).get("issues", []))
    return {
        "insights": len(ins),
        "content_quality": {
            "grounding_ratio_avg": _avg([r["confidence"].get("grounding_ratio") for r in ins]),
            "bank_view_coverage": _avg([1.0 if r["bank_view"].get("available") else 0.0 for r in ins]),
            "confidence_high_share": _avg([1.0 if r["confidence"]["level"] == "high" else 0.0 for r in ins]),
            "critic_issues": dict(issues.most_common()),
            "self_correction_rate": _avg([1.0 if r["checks"]["iterations"] > 1 else 0.0 for r in ins]),
        },
        "ai_components": {
            "llm_share": _avg([1.0 if r["mode"] == "llm" else 0.0 for r in ins]),
            "latency_sec_avg": _avg([r["usage"]["elapsed_sec"] for r in ins]),
            "cost_rub_avg": _avg([r["usage"]["cost_rub"] for r in ins]),
            "cost_rub_total": round(sum(r["usage"]["cost_rub"] for r in ins), 3),
        },
        "personalization": {
            "relevance_avg": _avg([r["relevance"]["relevance"] for r in ins]),
            "distinct_companies": len({r["company_id"] for r in ins}),
            "roles": dict(Counter(r["role"] for r in ins)),
        },
        "feedback": {
            "total": len(fb),
            "positive_share": _avg([1.0 if f["rating"] > 0 else 0.0 for f in fb]),
            "by_section": dict(Counter(f.get("section") or "общая" for f in fb if f["rating"] < 0)),
        },
        "product": await product_metrics(7),
        "offline_eval": _offline_eval_summary(),
        "blind_eval": _read_json(DATA_DIR / "eval" / "blind_eval.json"),
        "judges": judges_summary(),
    }


def judges_summary() -> Optional[dict]:
    """Итоги независимых LLM-судей (scripts/llm_judge.py), если их запускали."""
    j = _read_json(DATA_DIR / "eval" / "judges.json")
    if not j:
        return None
    return {k: j.get(k) for k in ("generated_at", "insights", "axes", "summary", "cost_rub")} | {
        "issues": [i for r in j.get("rows", []) for i in r.get("issues", [])][:8]}


def model_provenance() -> dict:
    """Откуда факторы и отраслевые веса — и как они проверены."""
    fe = _read_json(DATA_DIR / "model" / "factor_evidence.json") or []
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

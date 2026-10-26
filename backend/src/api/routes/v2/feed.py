"""Лента и новости: персональная лента, тренды, поиск, своя новость, источники и обновление RSS."""

from __future__ import annotations

import time
from collections import Counter
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from ....core.context import build_context
from ....core.news_service import REFRESH_STATUS, add_user_event, all_events, refresh_rss
from ....core.periods import DEFAULT_PERIOD, counts as period_counts, in_window, normalize as norm_period, now_utc
from ....core.ranking import rank_events, score_event
from ....core.risk import assess as assess_risk
from ....core.search import search_corpus
from ....core.taxonomy import ROLE_LENSES
from ....core.trends import factor_trends
from .deps import WEAK_RELEVANCE, check_company, norm_role

router = APIRouter()


@router.get("/sources")
def news_sources():
    """Источники живого потока: уровень доверия, итог последнего опроса, сколько новостей пришло,
    сколько попало в ленту, сколько склеено как повторы и сколько ушло в шум."""
    from ....core.news_service import is_noise
    from ....news.rss_parser import RSS_FEEDS, feed_enabled, load_feed_health
    events = all_events(include_demo=False)
    live, dup, noise = Counter(), Counter(), Counter()
    for e in events:
        sid = e.get("source")
        (dup if e.get("duplicate_of") else live)[sid] += 1
        if is_noise(e) and not e.get("duplicate_of"):
            noise[sid] += 1
    health = load_feed_health()
    items = []
    for sid, cfg in RSS_FEEDS.items():
        h = health.get(sid) or {}
        on = feed_enabled(sid)
        items.append({"id": sid, "title": cfg["title"], "tag": cfg["tag"], "home": cfg.get("home"), "trust": cfg["trust"],
                      "lang": cfg.get("lang", "ru"), "enabled": on, "off_reason": None if on else cfg.get("off_reason"),
                      "status": "off" if not on else ("ok" if h.get("ok") else "error" if h else "wait"),
                      "error": h.get("error"), "polled_at": h.get("polled_at"), "ms": h.get("ms"),
                      "received": h.get("received"), "offtopic": h.get("offtopic"),
                      "events": live.get(sid, 0), "merged": dup.get(sid, 0), "noise": noise.get(sid, 0)})
    market = [e for e in events if e.get("kind") == "market"]
    demo = [e for e in all_events(include_demo=True) if e.get("is_synthetic")]
    return {"refresh": REFRESH_STATUS, "items": items, "market_events": len(market), "demo_events": len(demo),
            "live_events": sum(live.values()), "merged": sum(dup.values()), "noise": sum(noise.values())}


@router.get("/feed")
def feed(company_id: str, role: Optional[str] = None, limit: int = Query(20, ge=1, le=100),
         demo: bool = Query(True, description="Включать синтетические демо-события"),
         period: str = Query(DEFAULT_PERIOD, description="hour | day | week | month | all")):
    check_company(company_id)
    t0 = time.time()
    role = norm_role(role)
    period = norm_period(period)
    ctx = build_context(company_id, role=role)
    all_ev = all_events(include_demo=demo)
    now = now_utc()
    events = in_window(all_ev, period, now)
    ranked = rank_events(ctx, events, now=now if period != "all" else None)
    src = Counter(x["event"].get("source_tag") or "—" for x in ranked if x["relevance"] >= WEAK_RELEVANCE)
    top = ranked[:limit]
    impacts = Counter(x["impact"] for x in top[:10] if x["relevance"] >= 45)
    return {
        "company": ctx["company"],
        "role": role,
        "role_label": ROLE_LENSES[role]["label"],
        "exposures": ctx["exposures"][:8],
        "period": period,
        "period_counts": period_counts(all_ev, now),
        "sources": [{"name": k, "count": v} for k, v in src.most_common(12)],
        "risk": assess_risk(ranked, period, events, now),
        "refresh": REFRESH_STATUS,
        "summary": {
            "total_events": len(events),
            "weak": sum(1 for x in ranked if x["relevance"] < WEAK_RELEVANCE),
            "merged_duplicates": sum(1 for e in events if e.get("duplicate_of")),
            "relevant": sum(1 for x in ranked if x["relevance"] >= 45),
            "risks": impacts.get("risk", 0),
            "opportunities": impacts.get("opportunity", 0),
            "mixed": impacts.get("mixed", 0),
        },
        "items": [{**{k: v for k, v in x.items() if k != "event"},
                   "event": {k: x["event"].get(k) for k in
                             ("id", "title", "summary", "source_tag", "link", "published", "kind",
                              "is_synthetic", "category", "factors", "sectors", "importance", "numbers",
                              "also_reported_by", "effective_dates")}}
                  for x in top],
        "elapsed_ms": int((time.time() - t0) * 1000),
    }


@router.get("/trends")
def trends(company_id: str, period: str = Query("week"), demo: bool = False):
    check_company(company_id)
    period = norm_period(period)
    ctx = build_context(company_id)
    return {"period": period, "items": factor_trends(all_events(include_demo=demo), period, ctx["exposures"])}


@router.get("/search")
def search(q: str = Query(..., min_length=2, max_length=200), kind: str = Query("all", pattern="^(all|news|bank)$"),
           demo: bool = False):
    return search_corpus(q, kind=kind, include_demo=demo)


class EventIn(BaseModel):
    text: str = Field(..., min_length=10, max_length=4000, description="Текст новости или ссылка на статью")
    title: Optional[str] = Field(None, max_length=300)
    company_id: Optional[str] = None
    role: Optional[str] = None


@router.post("/events")
def create_event(body: EventIn):
    try:
        card = add_user_event(body.text, body.title)
    except ValueError as exc:
        raise HTTPException(422, str(exc))
    except Exception as exc:
        raise HTTPException(502, f"Не удалось загрузить новость: {exc}")
    out = {"event": card}
    if body.company_id:
        check_company(body.company_id)
        ctx = build_context(body.company_id, role=norm_role(body.role))
        out["score"] = score_event(ctx, card)
    return out


@router.post("/news/refresh")
def news_refresh():
    """Обновить RSS-кеш (источники с разрешённым автоматическим сбором)."""
    try:
        res = refresh_rss()
        REFRESH_STATUS.update(last_at=datetime.now().isoformat(timespec="seconds"),
                              last_fetched=res.get("fetched"), last_error=None)
        return {**res, "events": len(all_events()), "real_events": len(all_events(include_demo=False))}
    except Exception as exc:
        raise HTTPException(502, f"Не удалось обновить RSS: {exc}")

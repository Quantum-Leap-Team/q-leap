"""
Ленты: персональная лента компании, сводная лента по всем компаниям пользователя и отчёт по источникам.
"""

from __future__ import annotations

import time
from collections import Counter
from typing import Optional

from .context import build_context
from .news_service import REFRESH_STATUS, all_events, is_noise
from .periods import counts as period_counts, in_window, now_utc
from .ranking import rank_events
from .risk import assess as assess_risk
from .taxonomy import ROLE_LENSES
from .triage_store import importance_for

WEAK_RELEVANCE = 20    # ниже — слабая связь с профилем компании: в ленту не попадает
STRONG_RELEVANCE = 45  # «касается компании»: в счётчиках, дайджесте, сводке по портфелю

FEED_EVENT_FIELDS = ("id", "title", "summary", "source_tag", "link", "published", "kind", "is_synthetic", "category",
                     "factors", "sectors", "importance", "numbers", "also_reported_by", "effective_dates", "triage")
PORTFOLIO_EVENT_FIELDS = ("id", "title", "summary", "source_tag", "link", "published", "is_synthetic", "factors")


def company_feed(company_id: str, role: str, period: str, limit: int = 20, demo: bool = True) -> dict:
    """Лента компании за период: события по убыванию значимости, индикатор риска, сводные счётчики."""
    ctx = build_context(company_id, role=role)
    all_ev = all_events(include_demo=demo)
    now = now_utc()
    events = in_window(all_ev, period, now)
    ranked = rank_events(ctx, events, now=now if period != "all" else None)
    src = Counter(x["event"].get("source_tag") or "—" for x in ranked if x["relevance"] >= WEAK_RELEVANCE)
    top = ranked[:limit]
    impacts = Counter(x["impact"] for x in top[:10] if x["relevance"] >= STRONG_RELEVANCE)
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
            "relevant": sum(1 for x in ranked if x["relevance"] >= STRONG_RELEVANCE),
            "risks": impacts.get("risk", 0),
            "opportunities": impacts.get("opportunity", 0),
            "mixed": impacts.get("mixed", 0),
        },
        "items": [{**{k: v for k, v in x.items() if k != "event"},
                   "event": {k: x["event"].get(k) for k in FEED_EVENT_FIELDS},
                   "model_importance": _model_importance(company_id, x["event"]["id"])} for x in top],
    }


def _model_importance(company_id: str, event_id: str) -> Optional[dict]:
    """Важность от модели (agent/triage.py), если уже посчитана и прошла проверку."""
    r = importance_for(company_id, event_id)
    return r if r and not r.get("rejected") else None


_PF_CACHE: dict[tuple, tuple] = {}


def portfolio_feed(login: str, companies: list[dict], role: str, period: str, demo: bool = True, limit: int = 40) -> dict:
    """Сводная лента по компаниям пользователя: одно событие — один раз, с перечнем затронутых компаний."""
    events = in_window(all_events(include_demo=demo), period, now := now_utc())
    # 7 компаний × ранжирование ≈ 1,5 с: результат кешируем до обновления новостей (и не дольше 5 минут)
    ckey = (login, period, demo, limit, len(events), max((e.get("id") or "" for e in events), default=""))
    hit = _PF_CACHE.get(ckey)
    if hit and time.time() - hit[0] < 300:
        return {**hit[1], "cached": True}
    by_event: dict[str, dict] = {}
    summary = []
    for c in companies:
        ranked = rank_events(build_context(c["id"], role=role), events, now=now if period != "all" else None)
        rel = [x for x in ranked if x["relevance"] >= WEAK_RELEVANCE]
        r = assess_risk(ranked, period, events, now)
        summary.append({"id": c["id"], "label": c.get("demo_label") or c.get("okved"), "role": role,
                        "events": len(rel), "risks": r["attention"]["risk"],
                        "opportunities": r["attention"]["opportunity"], "risk": r})
        for x in rel:
            ev = x["event"]
            g = by_event.setdefault(ev["id"], {"event": {k: ev.get(k) for k in PORTFOLIO_EVENT_FIELDS}, "companies": []})
            g["companies"].append({"id": c["id"], "label": summary[-1]["label"], "role": role,
                                   "relevance": x["relevance"], "impact": x["impact"]})
    items = []
    for g in by_event.values():
        cs = sorted(g["companies"], key=lambda z: -z["relevance"])
        strong = [z for z in cs if z["relevance"] >= STRONG_RELEVANCE]
        sharp = [z for z in cs if z["relevance"] >= 60]
        worst = next((z["impact"] for z in cs if z["impact"] in ("risk", "mixed")), cs[0]["impact"])
        items.append({**g, "companies": cs, "relevance": cs[0]["relevance"], "impact": worst,
                      "strong": len(strong), "rank": cs[0]["relevance"] + 4 * max(0, len(sharp) - 1)})
    items.sort(key=lambda z: -z["rank"])
    # индикатор по портфелю: худшая компания задаёт уровень, как в светофоре риска
    worst = max(summary, key=lambda z: z["risk"]["index"])["risk"] if summary else None
    out = {"period": period, "companies": summary, "total": len(items), "risk": worst,
           "multi": sum(1 for z in items if z["strong"] >= 2), "items": items[:limit]}
    if all(c["risk"]["calibrated"] for c in summary):  # пока шкала риска калибруется — не кешируем
        if len(_PF_CACHE) > 8:
            _PF_CACHE.clear()
        _PF_CACHE[ckey] = (time.time(), out)
    return out


def sources_report() -> dict:
    """Источники живого потока: уровень доверия, итог последнего опроса, сколько новостей пришло,
    сколько попало в ленту, сколько склеено как повторы и сколько ушло в шум."""
    from ..news.rss_parser import RSS_FEEDS, feed_enabled, load_feed_health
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

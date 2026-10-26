"""Компании: каталог, демо-набор, контекст компании, сводная лента по всем компаниям пользователя, факторы."""

from __future__ import annotations

import time
from typing import Optional

from fastapi import APIRouter, Query

from ....core.context import build_context
from ....core.data import get_store
from ....core.news_service import all_events
from ....core.periods import DEFAULT_PERIOD, in_window, normalize as norm_period, now_utc
from ....core.ranking import rank_events
from ....core.risk import assess as assess_risk
from ....core.taxonomy import FACTORS
from .deps import DEMO_ROLE, WEAK_RELEVANCE, check_company, company_item, current_user, norm_role, user_companies

router = APIRouter()


@router.get("/companies")
def companies(segment: str = Query("large", description="large | all"),
              q: Optional[str] = None, size_band: Optional[str] = Query(None, description="large | medium | small"),
              limit: int = Query(40, ge=1, le=200), offset: int = Query(0, ge=0)):
    df = get_store().profiles
    if size_band == "large":
        df = df[df["is_large_business"]]
    elif size_band and "size_band" in df.columns:
        df = df[(df["size_band"] == size_band) & ~df["is_large_business"]]
    elif segment == "large":
        df = df[df["is_large_business"]]
    if q:
        ql = q.lower()
        mask = (df["SYNTHETIC_U"].str.lower().str.contains(ql, regex=False)
                | df["MAINOKVED_NAME"].fillna("").str.lower().str.contains(ql, regex=False)
                | df["REGION"].fillna("").str.lower().str.contains(ql, regex=False))
        df = df[mask]
    df = df.sort_values(["group_revenue", "is_group_head", "REVENUE_COMPANY"], ascending=False)
    return {"total": int(len(df)), "offset": offset, "items": [company_item(r) for _, r in df.iloc[offset:offset + limit].iterrows()]}


@router.get("/companies/demo")
def demo_companies():
    """Разнообразные крупные компании для демонстрации: лента у каждой своя."""
    return {"items": user_companies()}


_PF_CACHE: dict[tuple, tuple] = {}


@router.get("/portfolio")
def portfolio(period: str = Query(DEFAULT_PERIOD), demo: bool = True, limit: int = Query(40, ge=1, le=100)):
    """Сводная лента по всем компаниям пользователя: одно событие — один раз, с перечнем затронутых компаний."""
    t0 = time.time()
    period = norm_period(period)
    comps = user_companies()
    all_ev = all_events(include_demo=demo)
    now = now_utc()
    events = in_window(all_ev, period, now)
    # 7 компаний × ранжирование ≈ 1,5 с: результат кешируем до обновления новостей (и не дольше 5 минут)
    ckey = (current_user()["login"], period, demo, limit, len(events), max((e.get("id") or "" for e in events), default=""))
    hit = _PF_CACHE.get(ckey)
    if hit and time.time() - hit[0] < 300:
        return {**hit[1], "elapsed_ms": int((time.time() - t0) * 1000), "cached": True}
    by_event: dict[str, dict] = {}
    summary = []
    for c in comps:
        role = DEMO_ROLE
        ranked = rank_events(build_context(c["id"], role=role), events, now=now if period != "all" else None)
        rel = [x for x in ranked if x["relevance"] >= WEAK_RELEVANCE]
        r = assess_risk(ranked, period, events, now)
        summary.append({"id": c["id"], "label": c.get("demo_label") or c.get("okved"), "role": role,
                        "events": len(rel), "risks": r["attention"]["risk"],
                        "opportunities": r["attention"]["opportunity"], "risk": r})
        for x in rel:
            ev = x["event"]
            g = by_event.setdefault(ev["id"], {"event": {k: ev.get(k) for k in
                                                          ("id", "title", "summary", "source_tag", "link", "published",
                                                           "is_synthetic", "factors")}, "companies": []})
            g["companies"].append({"id": c["id"], "label": summary[-1]["label"], "role": role,
                                   "relevance": x["relevance"], "impact": x["impact"]})
    items = []
    for g in by_event.values():
        cs = sorted(g["companies"], key=lambda z: -z["relevance"])
        strong = [z for z in cs if z["relevance"] >= 45]
        sharp = [z for z in cs if z["relevance"] >= 60]
        worst = next((z["impact"] for z in cs if z["impact"] in ("risk", "mixed")), cs[0]["impact"])
        items.append({**g, "companies": cs, "relevance": cs[0]["relevance"], "impact": worst,
                      "strong": len(strong), "rank": cs[0]["relevance"] + 4 * max(0, len(sharp) - 1)})
    items.sort(key=lambda z: -z["rank"])
    # индикатор по портфелю: худшая компания задаёт уровень, как в светофоре риска
    worst = max(summary, key=lambda z: z["risk"]["index"])["risk"] if summary else None
    out = {"period": period, "companies": summary, "total": len(items), "risk": worst,
            "multi": sum(1 for z in items if z["strong"] >= 2), "items": items[:limit],
            "elapsed_ms": int((time.time() - t0) * 1000)}
    if all(c["risk"]["calibrated"] for c in summary):  # пока шкала риска калибруется — не кешируем
        if len(_PF_CACHE) > 8:
            _PF_CACHE.clear()
        _PF_CACHE[ckey] = (time.time(), out)
    return out


@router.get("/companies/{uid}/context")
def company_context(uid: str, role: Optional[str] = None):
    check_company(uid)
    return build_context(uid, role=norm_role(role))


@router.get("/factors")
def factors():
    return FACTORS

"""Сводки за период и история отчётов."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Annotated, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from ....agent.insight_agent import history_item, list_insights
from ....agent.period_brief import build_period_brief, list_briefs, load_brief
from ....core.news_service import can_view_event
from ....core.periods import PERIODS
from ....core.users import norm_role
from .deps import check_company, in_thread, include_demo, pdf_builder, pdf_response, visible_companies

router = APIRouter()


class BriefIn(BaseModel):
    company_id: str
    role: Optional[str] = None
    period: str = Field("week", description="hour | day | week | month")
    demo: bool = True
    refresh: bool = False
    sync: bool = Field(False, description="Дождаться AI-синтеза (без быстрого черновика)")


@router.post("/period-brief")
async def period_brief(body: BriefIn):
    """Сводка за период (LLM): объединяет значимые события окна в сюжеты для компании."""
    check_company(body.company_id)
    if body.period not in PERIODS:
        raise HTTPException(422, "period: hour | day | week | month")
    try:
        return await in_thread(build_period_brief, body.company_id, norm_role(body.role), body.period,
                                  include_demo=include_demo(body.demo), refresh=body.refresh, two_phase=not body.sync)
    except Exception as exc:
        raise HTTPException(500, f"Не удалось собрать сводку: {exc}")


@router.get("/briefs/{bid}")
async def get_brief(bid: str):
    res = await in_thread(load_brief, bid)
    if res is None:
        raise HTTPException(404, "Сводка не найдена")
    check_company(res["company_id"])
    return res


@router.get("/briefs/{bid}/pdf")
async def brief_pdf_file(bid: str):
    brief_pdf = pdf_builder("brief_pdf")
    res = await in_thread(load_brief, bid)
    if res is None:
        raise HTTPException(404, "Сводка не найдена")
    check_company(res["company_id"])
    return pdf_response(await in_thread(brief_pdf, res), f"Сводка_{res.get('company_id', '')}_{res.get('period', '')}.pdf")


def _parse_iso(raw: Optional[str]) -> Optional[datetime]:
    if not raw:
        return None
    s = str(raw).strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(s)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _matches_query(item: dict, tokens: list[str]) -> bool:
    if not tokens:
        return True
    haystack = " ".join(
        str(item.get(k) or "")
        for k in ("title", "event_title", "source_tag", "company_id", "role_label", "period_label")
    ).lower()
    return all(tok in haystack for tok in tokens)


@router.get("/history")
async def history(
    company_id: Optional[str] = None,
    q: Annotated[Optional[str], Query(max_length=200, description="Поиск по заголовку, новости, источнику, компании и роли")] = None,
    kind: Annotated[Optional[str], Query(pattern="^(all|insight|brief)$", description="Тип отчёта: all | insight | brief")] = None,
    impact: Annotated[Optional[str], Query(pattern="^(all|risk|opportunity|mixed|watch)$", description="Влияние: all | risk | opportunity | mixed | watch")] = None,
    mode: Annotated[Optional[str], Query(pattern="^(all|llm|deterministic)$", description="Режим генерации: all | llm | deterministic")] = None,
    days: Annotated[Optional[int], Query(ge=1, le=365, description="Только отчёты за последние N дней")] = None,
    limit: Annotated[int, Query(ge=1, le=300)] = 100,
):
    """История разборов и сводок с поиском и фильтрами: новые сверху."""
    items = await in_thread(lambda: list_briefs() + [history_item(d) for d in list_insights()
                                                                if can_view_event(d.get("event_id") or "")])
    if (mine := visible_companies()) is not None:
        items = [x for x in items if x["company_id"] in mine]
    total_all = len(items)

    if company_id:
        check_company(company_id)
        items = [x for x in items if x["company_id"] == company_id]

    tokens = [t for t in (q or "").strip().lower().split() if t]
    if tokens:
        items = [x for x in items if _matches_query(x, tokens)]

    if impact and impact != "all":
        if impact == "risk":
            items = [x for x in items if x.get("impact") in ("risk", "mixed")]
        else:
            items = [x for x in items if x.get("impact") == impact]

    if mode and mode != "all":
        items = [x for x in items if x.get("mode") == mode]

    if days is not None:
        cutoff = datetime.now(timezone.utc) - timedelta(days=days)
        items = [x for x in items if (dt := _parse_iso(x.get("created_at"))) is not None and dt >= cutoff]

    counts = {
        "all": len(items),
        "insight": sum(1 for x in items if x.get("type") == "insight"),
        "brief": sum(1 for x in items if x.get("type") == "brief"),
    }

    if kind and kind != "all":
        items = [x for x in items if x.get("type") == kind]

    items.sort(key=lambda x: x.get("created_at") or "", reverse=True)
    return {"total": len(items), "total_all": total_all, "counts": counts, "items": items[:limit]}

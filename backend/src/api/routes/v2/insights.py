"""Разборы событий: черновик сразу, уточнение AI в фоне, предзагрузка, вопросы по разбору, PDF."""

from __future__ import annotations

import threading
import uuid
from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ....agent.insight_agent import InsightAgent, ask, find_insight, find_snapshot, load_insight, save_insight
from ....agent.llm import AgentLLM
from ....core.news_service import get_event
from .deps import check_company, norm_role, pdf_builder, pdf_response

router = APIRouter()


@router.get("/insights/{iid}/pdf")
def insight_pdf_file(iid: str):
    insight_pdf = pdf_builder("insight_pdf")
    res = load_insight(iid)
    if res is None:
        raise HTTPException(404, "Инсайт не найден")
    check_company(res["company_id"])
    return pdf_response(insight_pdf(res), f"Разбор_{res.get('company_id', '')}_{iid[:8]}.pdf")


class InsightIn(BaseModel):
    company_id: str
    event_id: str
    role: Optional[str] = "cfo"
    offline: bool = Field(False, description="Принудительно без LLM (детерминированный аналитик)")
    refresh: bool = Field(False, description="Пересчитать, даже если свежий разбор уже есть")
    sync: bool = Field(False, description="Дождаться полного разбора с LLM (без быстрого черновика)")


_INFLIGHT: dict[tuple, str] = {}           # (компания, событие, роль) → id разбора, который уточняется сейчас


_INFLIGHT_LOCK = threading.Lock()


_LLM_SLOTS = threading.BoundedSemaphore(3)  # не больше трёх уточнений LLM одновременно


def _finish_insight(company_id: str, event_id: str, role: str, iid: str, draft: dict) -> None:
    """Фоновое уточнение разбора с LLM под тем же id; при сбое остаётся черновик на правилах."""
    try:
        with _LLM_SLOTS:
            InsightAgent(llm=AgentLLM()).run(company_id, event_id, role=role, session=iid, status="final")
    except Exception as exc:
        print(f"[insight] уточнение LLM не удалось: {exc}")
        save_insight({**draft, "status": "final", "ai_error": str(exc)[:200]})
    finally:
        with _INFLIGHT_LOCK:
            _INFLIGHT.pop((company_id, event_id, role), None)


@router.post("/insights")
def create_insight(body: InsightIn):
    check_company(body.company_id)
    if get_event(body.event_id) is None:
        raise HTTPException(404, "Событие не найдено")
    role = norm_role(body.role)
    if not body.refresh and not body.offline:
        cached = find_insight(body.company_id, body.event_id, role)
        if cached:
            return cached
    if not body.offline and not body.refresh and not AgentLLM().available:
        snap = find_snapshot(body.company_id, body.event_id, role)
        if snap:
            return snap
    if body.offline or body.sync or not AgentLLM().available:
        return InsightAgent(llm=AgentLLM(force_offline=body.offline)).run(
            body.company_id, body.event_id, role=role, status="final")
    # Двухэтапный разбор: сразу отдаём проверенный правилами черновик (≈1 с), AI доводит его в фоне.
    key = (body.company_id, body.event_id, role)
    with _INFLIGHT_LOCK:
        busy = _INFLIGHT.get(key)
    if busy and not body.refresh and load_insight(busy):
        return load_insight(busy)  # тот же разбор уже уточняется — не запускаем второй (повторный клик, две вкладки)
    iid = "ins_" + uuid.uuid4().hex[:10]
    with _INFLIGHT_LOCK:
        _INFLIGHT[key] = iid
    draft = InsightAgent(llm=AgentLLM(force_offline=True)).run(
        body.company_id, body.event_id, role=role, session=iid, fetch_article=False, status="draft")
    threading.Thread(target=_finish_insight, args=(body.company_id, body.event_id, role, iid, draft), daemon=True).start()
    return draft


class PrefetchIn(BaseModel):
    company_id: str
    event_ids: list[str] = Field(..., max_length=3)
    role: Optional[str] = "cfo"


@router.post("/insights/prefetch")
def prefetch_insights(body: PrefetchIn):
    """Заранее готовит разборы главных событий ленты (в фоне): к моменту клика AI-разбор уже готов.
    Повторно не считает — тот же кеш на сутки и защита от дублей, что у обычного разбора."""
    check_company(body.company_id)
    if not AgentLLM().available:
        return {"started": 0}
    role, todo = norm_role(body.role), []
    for eid in body.event_ids[:3]:
        if get_event(eid) is None or find_insight(body.company_id, eid, role):
            continue
        with _INFLIGHT_LOCK:
            if (body.company_id, eid, role) in _INFLIGHT:
                continue
        todo.append(eid)

    def work():
        for eid in todo:
            try:
                create_insight(InsightIn(company_id=body.company_id, event_id=eid, role=role))
            except Exception as exc:
                print(f"[prefetch] {eid}: {exc}")
    if todo:
        threading.Thread(target=work, daemon=True).start()
    return {"started": len(todo)}


@router.get("/insights/{iid}")
def get_insight(iid: str):
    res = load_insight(iid)
    if res is None:
        raise HTTPException(404, "Инсайт не найден")
    check_company(res["company_id"])
    return res


class AskIn(BaseModel):
    question: str = Field(..., min_length=2, max_length=500)


@router.post("/insights/{iid}/ask")
def ask_insight(iid: str, body: AskIn):
    res = load_insight(iid)
    if res is None:
        raise HTTPException(404, "Инсайт не найден")
    check_company(res["company_id"])
    return ask(res, body.question)

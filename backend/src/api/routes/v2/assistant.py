"""AI-ассистент: вопросы о компании со ссылками на источники."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ....agent.assist import answer as assist_answer
from ....core.periods import PERIODS
from ....core.users import norm_role
from .deps import check_company, in_thread

router = APIRouter()


class AssistIn(BaseModel):
    company_id: Optional[str] = None
    question: str = Field(..., min_length=5, max_length=400)
    role: Optional[str] = None
    period: str = "month"


@router.post("/assist")
async def assist(body: AssistIn):
    cid = (body.company_id or "").strip() or None
    if cid:
        check_company(cid)
    if body.period not in PERIODS:
        raise HTTPException(422, "period: hour | day | week | month")
    try:
        return await in_thread(assist_answer, cid, body.question, role=norm_role(body.role), period=body.period)
    except Exception as exc:
        raise HTTPException(500, f"Не удалось ответить на вопрос: {exc}")

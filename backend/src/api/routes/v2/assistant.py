"""AI-ассистент: вопросы о компании со ссылками на источники."""

from __future__ import annotations

from fastapi import APIRouter

from ....agent.assist import answer as assist_answer
from .deps import check_company, failed_request, role_for_view, in_thread
from ..schemas import AssistIn

router = APIRouter()


@router.post("/assist")
async def assist(body: AssistIn):
    cid = body.company_id
    if cid:
        check_company(cid)
    role = role_for_view(body.role)
    try:
        return await in_thread(assist_answer, cid, body.question, role=role, period=body.period)
    except Exception as exc:
        raise failed_request(500, "Не удалось ответить на вопрос", exc) from exc

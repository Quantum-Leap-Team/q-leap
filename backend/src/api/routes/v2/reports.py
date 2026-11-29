"""Сводки за период и история отчётов."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Annotated, Optional

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel, Field

from ....agent.brief_voice import BriefVoice, synthesize_brief
from ....agent.brief_signals import expand_saved_brief, legacy_summary
from ....agent.period_brief import build_period_brief, load_brief, weekly_brief
from ....agent.report_history import collect_history
from .deps import check_company, current_user, failed_request, role_for_view, in_thread, pdf_builder, pdf_response, visible_companies
from ..schemas import BriefIn

router = APIRouter()


class BriefAudioIn(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    voice: BriefVoice | None = None


def synthesize_local_brief(text: str) -> bytes:
    with TemporaryDirectory(prefix="qleap-brief-") as directory:
        script = Path(directory) / "brief.txt"
        script.write_text(text, encoding="utf-8")
        source = Path(directory) / "brief.aiff"
        output = Path(directory) / "brief.wav"
        subprocess.run(
            ["/usr/bin/say", "-v", "Milena (Russian (Russia))", "-r", "145", "-o", str(source), "-f", str(script)],
            capture_output=True, check=True, timeout=15,
        )
        subprocess.run(
            ["/usr/bin/afconvert", "-f", "WAVE", "-d", "LEI16", str(source), str(output)],
            capture_output=True, check=True, timeout=5,
        )
        return output.read_bytes()


@router.post("/brief-audio")
async def brief_audio(body: BriefAudioIn):
    current_user()
    if os.getenv("QLEAP_LOCAL_TTS") != "1":
        raise HTTPException(503, "Локальный голос недоступен")
    text = " ".join(body.text.split())
    if not text:
        raise HTTPException(422, "Текст брифинга пуст")
    model_path = os.getenv("QLEAP_SILERO_MODEL")
    if body.voice and not model_path:
        raise HTTPException(503, "Голоса Silero недоступны")
    if not body.voice and sys.platform != "darwin":
        raise HTTPException(503, "Локальный голос недоступен")
    try:
        if body.voice and model_path:
            wav = await in_thread(synthesize_brief, text, model_path, body.voice)
        else:
            wav = await in_thread(synthesize_local_brief, text)
    except (ImportError, OSError, RuntimeError, subprocess.SubprocessError) as exc:
        raise failed_request(503, "Не удалось озвучить брифинг", exc) from exc
    return Response(wav, media_type="audio/wav", headers={"Cache-Control": "no-store"})


@router.post("/period-brief")
async def period_brief(body: BriefIn):
    """Сводка за период (LLM): объединяет значимые события окна в сюжеты для компании."""
    check_company(body.company_id)
    role = role_for_view(body.role)
    try:
        if body.period == "week" and not body.sync:
            return await in_thread(weekly_brief, body.company_id, role, body.demo, refresh=body.refresh)
        return await in_thread(build_period_brief, body.company_id, role, body.period,
                                  include_demo=body.demo, refresh=body.refresh, two_phase=not body.sync)
    except Exception as exc:
        raise failed_request(500, "Не удалось собрать сводку", exc) from exc


@router.get("/briefs/{bid}")
async def get_brief(bid: str):
    res = await in_thread(load_brief, bid)
    if res is None:
        raise HTTPException(404, "Сводка не найдена")
    check_company(res["company_id"])
    if res.get("status") == "draft":
        return res
    if "executive" in res:
        return expand_saved_brief(res)
    return {**res, "executive": legacy_summary(res)}


@router.get("/briefs/{bid}/pdf")
async def brief_pdf_file(bid: str):
    res = await in_thread(load_brief, bid)
    if res is None:
        raise HTTPException(404, "Сводка не найдена")
    check_company(res["company_id"])
    if res.get("status") == "draft":
        raise HTTPException(409, "Сводка ещё готовится")
    return pdf_response(await in_thread(pdf_builder("brief_pdf"), expand_saved_brief(res)), f"Сводка_{res.get('company_id', '')}_{res.get('period', '')}.pdf")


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
    if company_id:
        check_company(company_id)
    return await in_thread(collect_history, visible=visible_companies(), company_id=company_id,
                           q=q, kind=kind, impact=impact, mode=mode, days=days, limit=limit)

"""Сценарий для эксперта: живой поток тестовых новостей через настоящий конвейер (agent/live_scenario.py)."""

from __future__ import annotations

from fastapi import APIRouter

from ....agent import live_scenario
from .deps import current_user, failed_request, in_thread
from ..schemas import ScenarioIn

router = APIRouter()


@router.post("/scenario/start")
async def scenario_start(body: ScenarioIn):
    """Запустить (или перезапустить) сценарий для компаний текущего пользователя."""
    user = current_user()
    try:
        return await in_thread(live_scenario.start, user["login"], user["companies"], body.role or user["role"])
    except Exception as exc:
        raise failed_request(503, "Не удалось запустить сценарий", exc) from exc


@router.get("/scenario")
async def scenario_state():
    return {"session": live_scenario.state(current_user()["login"])}


@router.post("/scenario/stop")
async def scenario_stop():
    live_scenario.stop(current_user()["login"])
    return {"ok": True}

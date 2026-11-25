"""Сценарий для эксперта: живой поток тестовых новостей через настоящий конвейер (agent/live_scenario.py)."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from ....agent import live_scenario
from ....core.users import norm_role
from .deps import require_demo_tools, current_user, in_thread, user_companies

router = APIRouter()


class ScenarioIn(BaseModel):
    role: Optional[str] = None


@router.post("/scenario/start", dependencies=[Depends(require_demo_tools)])
async def scenario_start(body: ScenarioIn):
    """Запустить (или перезапустить) сценарий для компаний текущего пользователя."""
    return await in_thread(live_scenario.start, current_user()["login"], user_companies(), norm_role(body.role))


@router.get("/scenario", dependencies=[Depends(require_demo_tools)])
async def scenario_state():
    return {"session": live_scenario.state(current_user()["login"])}


@router.post("/scenario/stop", dependencies=[Depends(require_demo_tools)])
async def scenario_stop():
    live_scenario.stop(current_user()["login"])
    return {"ok": True}

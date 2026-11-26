"""Вход по демо-учёткам и профиль пользователя."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException

from ....core.taxonomy import ROLE_LENSES
from ....core.users import DEMO_PASSWORD, authenticate, demo_users, make_token
from .deps import current_user
from ..schemas import DemoUsersOut, LoginIn, LoginOut, MeOut

router = APIRouter()

ROLES = {k: v["label"] for k, v in ROLE_LENSES.items()}


@router.get("/demo-users", response_model=DemoUsersOut)
async def list_demo_users():
    """Демо-учётки для экрана входа (пароль у всех один — см. README)."""
    return {"password_hint": DEMO_PASSWORD, "items": [
        {"login": u["login"], "name": u["name"], "initials": u["initials"], "role": u["role"], "role_label": u["role_label"],
         "companies": [c.get("demo_label") or c.get("okved") for c in u["companies"]]} for u in demo_users()],
        "roles": ROLES}


@router.post("/login", response_model=LoginOut)
async def login(body: LoginIn):
    """Вход демо-учёткой. В продукте вход выполняет интернет-банк; здесь — мок с подписанным токеном."""
    user = authenticate(body.login, body.password)
    if user is None:
        raise HTTPException(401, "Неверный логин или пароль")
    return {"token": make_token(user["login"]), "login": user["login"], "role": user["role"]}


@router.get("/me", response_model=MeOut)
async def me(u: Annotated[dict, Depends(current_user)]):
    """Профиль пользователя: физлицо и компании, к которым у него есть доступ (мок интернет-банка)."""
    return {"user": {"id": u["login"], "name": u["name"], "short": u["short"], "initials": u["initials"]},
            "auth": "Полномочия подтверждены при входе в интернет-банк Альфа-Бизнес",
            "role": u["role"], "role_label": u["role_label"], "companies": u["companies"], "roles": ROLES}

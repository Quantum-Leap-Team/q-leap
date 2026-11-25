"""Вход по демо-учёткам и профиль пользователя."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ....core.taxonomy import ROLE_LENSES
from ....core.users import authenticate, demo_users, has_shared_demo_password, make_token
from .deps import current_user

router = APIRouter()

ROLES = {k: v["label"] for k, v in ROLE_LENSES.items()}


@router.get("/demo-users")
async def list_demo_users():
    """Демо-учётки для экрана входа (пароль у всех один — см. README)."""
    return {"password_hint": "alfa2026" if has_shared_demo_password() else "", "items": [
        {"login": u["login"], "name": u["name"], "initials": u["initials"], "role": u["role"], "role_label": u["role_label"],
         "companies": [c.get("demo_label") or c.get("okved") for c in u["companies"]]} for u in demo_users()],
        "roles": ROLES}


class LoginIn(BaseModel):
    login: str = Field(..., max_length=40)
    password: str = Field(..., max_length=100)


@router.post("/login")
async def login(body: LoginIn):
    """Вход демо-учёткой. В продукте вход выполняет интернет-банк; здесь — мок с подписанным токеном."""
    user = authenticate(body.login, body.password)
    if user is None:
        raise HTTPException(401, "Неверный логин или пароль")
    return {"token": make_token(user["login"]), "login": user["login"], "role": user["role"]}


@router.get("/me")
async def me():
    """Профиль пользователя: физлицо и компании, к которым у него есть доступ (мок интернет-банка)."""
    u = current_user()
    return {"user": {"id": u["login"], "name": u["name"], "short": u["short"], "initials": u["initials"]},
            "auth": "Полномочия подтверждены при входе в интернет-банк Альфа-Бизнес",
            "role": u["role"], "role_label": u["role_label"], "companies": u["companies"], "roles": ROLES}

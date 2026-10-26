"""Вход по демо-учёткам и профиль пользователя."""

from __future__ import annotations

import hmac

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ....core.taxonomy import ROLE_LENSES
from .deps import DEMO_PASSWORD, current_user, demo_users, make_token

router = APIRouter()


@router.get("/demo-users")
def list_demo_users():
    """Демо-учётки для экрана входа (пароль у всех один — см. README)."""
    return {"password_hint": "alfa2026", "items": [
        {"login": u["login"], "name": u["name"], "initials": u["initials"], "role": u["role"], "role_label": u["role_label"],
         "companies": [c.get("demo_label") or c.get("okved") for c in u["companies"]]} for u in demo_users()],
        "roles": {k: v["label"] for k, v in ROLE_LENSES.items()}}


class LoginIn(BaseModel):
    login: str = Field(..., max_length=40)
    password: str = Field(..., max_length=100)


@router.post("/login")
def login(body: LoginIn):
    """Вход демо-учёткой. В продукте вход выполняет интернет-банк; здесь — мок с подписанным токеном."""
    user = next((u for u in demo_users() if u["login"] == body.login.strip().lower()), None)
    if user is None or not hmac.compare_digest(body.password, DEMO_PASSWORD):
        raise HTTPException(401, "Неверный логин или пароль")
    return {"token": make_token(user["login"]), "login": user["login"], "role": user["role"]}


@router.get("/me")
def me():
    """Профиль пользователя: физлицо и компании, к которым у него есть доступ (мок интернет-банка)."""
    u = current_user()
    return {"user": {"id": u["login"], "name": u["name"], "short": u["short"], "initials": u["initials"]},
            "auth": "Полномочия подтверждены при входе в интернет-банк Альфа-Бизнес",
            "role": u["role"], "role_label": u["role_label"], "companies": u["companies"],
            "roles": {k: v["label"] for k, v in ROLE_LENSES.items()}}

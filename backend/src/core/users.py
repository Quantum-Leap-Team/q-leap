"""
Демо-учётки интернет-банка и подписанный токен входа.

Пользователь — физическое лицо с доступом к нескольким компаниям. По условиям кейса полномочия уже
проверены при входе в интернет-банк; здесь — мок профилей (вымышленные физлица) и HMAC-токен.
"""

from __future__ import annotations

import functools
import hashlib
import hmac
import os
import secrets
from typing import Optional

from .companies import group_companies, pick_demo_companies
from .data import get_store
from .taxonomy import ROLE_LENSES

DEMO_PASSWORD = os.environ.get("QLEAP_DEMO_PASSWORD", "alfa2026")
DEFAULT_LOGIN = "ivanov"
DEMO_ROLE = "cfo"
_SECRET = (os.environ.get("QLEAP_SECRET") or secrets.token_hex(16)).encode()

USER_SPECS = [
    # логин, ФИО, роль по умолчанию, какие компании видит
    ("ivanov", "Иванов Виктор Петрович", "cfo", ("demo", None)),
    ("petrova", "Петрова Анна Сергеевна", "owner", ("group", "Импорт из Китая")),
    ("smirnov", "Смирнов Дмитрий Олегович", "treasurer", ("group", "Металлургия / сырьё")),
    ("orlov", "Орлов Максим Андреевич", "ceo", ("one", "Транспорт и логистика")),
    ("kuznetsova", "Кузнецова Елена Игоревна", "accountant", ("one", "Ритейл")),
]

DEMO_LOGINS = frozenset(spec[0] for spec in USER_SPECS)


def _initials(name: str) -> str:
    p = name.split()
    return (p[0][:1] + (p[1][:1] if len(p) > 1 else "")).upper()


@functools.lru_cache(maxsize=1)
def _users_cached(source: str) -> tuple:
    demo = pick_demo_companies()
    by_label = {x["demo_label"]: x for x in demo}
    out = []
    for login, name, role, (kind, label) in USER_SPECS:
        if kind == "demo":
            comps = demo
        elif kind == "one":
            comps = [by_label[label]] if label in by_label else demo[:1]
        else:
            head = by_label.get(label) or demo[0]
            comps = group_companies(head, head["demo_label"])
        short_name = f"{name.split()[0]} {name.split()[1][0]}. {name.split()[2][0]}."
        out.append({"login": login, "name": name, "short": short_name, "initials": _initials(name), "role": role,
                    "role_label": ROLE_LENSES[role]["label"], "companies": comps})
    return tuple(out)


def demo_users() -> list[dict]:
    return [dict(u, companies=[dict(c) for c in u["companies"]]) for u in _users_cached(get_store().source)]


def find_user(login: Optional[str]) -> dict:
    """Учётка по логину; неизвестный или пустой логин — учётка по умолчанию."""
    users = demo_users()
    login = login or DEFAULT_LOGIN
    return next((u for u in users if u["login"] == login), users[0])


def has_shared_demo_password() -> bool:
    return hmac.compare_digest(DEMO_PASSWORD, "alfa2026")


def authenticate(login: str, password: str) -> Optional[dict]:
    user = next((u for u in demo_users() if u["login"] == login.strip().lower()), None)
    return user if user and hmac.compare_digest(password, DEMO_PASSWORD) else None


def make_token(login: str) -> str:
    return f"{login}.{hmac.new(_SECRET, login.encode(), hashlib.sha256).hexdigest()[:32]}"


def login_from_token(token: str) -> Optional[str]:
    login, _, sig = (token or "").partition(".")
    if not sig or login not in DEMO_LOGINS:
        return None
    return login if hmac.compare_digest(make_token(login), token) else None


def norm_role(role: Optional[str]) -> str:
    return role if role in ROLE_LENSES else DEMO_ROLE

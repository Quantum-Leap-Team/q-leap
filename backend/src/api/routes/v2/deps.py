"""Общие зависимости роутеров: пользователь и доступ к компаниям, карточка компании, ответы PDF."""

from __future__ import annotations

import contextvars
import functools
import hashlib
import hmac
import os
import re
import secrets
from typing import Optional

import pandas as pd
from fastapi import HTTPException, Response
from urllib.parse import quote

from ....core.context import fmt_rub
from ....core.data import clean, get_store
from ....core.news_service import get_event
from ....core.taxonomy import ROLE_LENSES, SECTION_NAMES, okved_section


WEAK_RELEVANCE = 20  # ниже — слабая связь с профилем компании: в ленту не попадает


UID_RE = re.compile(r"^U_\d{1,9}$")


DEMO_TARGETS = [
    ("Импорт из Китая", lambda r: "КИТАЙ" in str(r.get("FTS_COUNTRY_NAME") or "")),
    ("Фарма-дистрибуция", lambda r: str(r.get("MAINOKVED_CODE") or "").startswith(("46.46", "21"))),
    ("Металлургия / сырьё", lambda r: str(r.get("MAINOKVED_CODE") or "").startswith(("24", "07", "06", "19"))),
    ("Девелопмент / стройка", lambda r: str(r.get("MAINOKVED_CODE") or "").startswith(("41", "42", "68"))),
    ("Ритейл", lambda r: str(r.get("MAINOKVED_CODE") or "").startswith("47")),
    ("Транспорт и логистика", lambda r: str(r.get("MAINOKVED_CODE") or "").startswith(("49", "50", "52"))),
    ("Производство", lambda r: str(r.get("MAINOKVED_CODE") or "")[:2] in {f"{i:02d}" for i in range(10, 34)}),
]


# Пользователь — физическое лицо с доступом к нескольким компаниям. По условиям кейса полномочия уже
# проверены при входе в интернет-банк; здесь — мок профиля и проверка, что компания входит в список пользователя.
# Интерфейс присылает заголовок X-Qleap-Scope: «mine» — только свои компании, «all» — демо-режим жюри (вся база).
ACCESS_SCOPE: contextvars.ContextVar[str] = contextvars.ContextVar("qleap_scope", default="all")


# Демо-учётки интернет-банка (вымышленные физлица): у каждой свой набор компаний и роль по умолчанию.
# Компании подобраны из данных кейса: демо-набор отраслей и компании одной группы.
CURRENT_USER: contextvars.ContextVar[Optional[str]] = contextvars.ContextVar("qleap_user", default=None)


DEMO_PASSWORD = os.environ.get("QLEAP_DEMO_PASSWORD", "alfa2026")


_SECRET = (os.environ.get("QLEAP_SECRET") or secrets.token_hex(16)).encode()


DEFAULT_LOGIN = "ivanov"


USER_SPECS = [
    # логин, ФИО, роль по умолчанию, какие компании видит
    ("ivanov", "Иванов Виктор Петрович", "cfo", ("demo", None)),
    ("petrova", "Петрова Анна Сергеевна", "owner", ("group", "Импорт из Китая")),
    ("smirnov", "Смирнов Дмитрий Олегович", "treasurer", ("group", "Металлургия / сырьё")),
    ("orlov", "Орлов Максим Андреевич", "ceo", ("one", "Транспорт и логистика")),
    ("kuznetsova", "Кузнецова Елена Игоревна", "accountant", ("one", "Ритейл")),
]


DEMO_ROLE = "cfo"


def _initials(name: str) -> str:
    p = name.split()
    return (p[0][:1] + (p[1][:1] if len(p) > 1 else "")).upper()


@functools.lru_cache(maxsize=1)
def _users_cached(source: str) -> tuple:
    demo = pick_demo_companies()
    by_label = {x["demo_label"]: x for x in demo}
    df = get_store().profiles
    out = []
    for login, name, role, (kind, label) in USER_SPECS:
        if kind == "demo":
            comps = demo
        elif kind == "one":
            comps = [by_label[label]] if label in by_label else demo[:1]
        else:  # головная часть группы компании: 4 крупнейших юрлица
            head = by_label.get(label) or demo[0]
            gid = df.loc[head["id"]].get("GROUP_ID") if "GROUP_ID" in df.columns else None
            rows = df[df["GROUP_ID"] == gid].sort_values("REVENUE_COMPANY", ascending=False).head(4) if gid is not None else df.loc[[head["id"]]]
            comps = []
            for _, r in rows.iterrows():
                it = company_item(r)
                it["demo_label"] = by_label[label]["demo_label"] if it["id"] == head["id"] else short_okved(it.get("okved"))
                comps.append(it)
            if head["id"] not in {c["id"] for c in comps}:
                comps.insert(0, head)
        short_name = f"{name.split()[0]} {name.split()[1][0]}. {name.split()[2][0]}."
        out.append({"login": login, "name": name, "short": short_name, "initials": _initials(name), "role": role,
                    "role_label": ROLE_LENSES[role]["label"], "companies": comps})
    return tuple(out)


def short_okved(name) -> str:
    n = str(name or "Компания группы")
    return n if len(n) <= 34 else n[:33].rstrip() + "…"


def demo_users() -> list[dict]:
    return [dict(u, companies=[dict(c) for c in u["companies"]]) for u in _users_cached(get_store().source)]


def make_token(login: str) -> str:
    return f"{login}.{hmac.new(_SECRET, login.encode(), hashlib.sha256).hexdigest()[:32]}"


def login_from_token(token: str) -> Optional[str]:
    login, _, sig = (token or "").partition(".")
    return login if sig and hmac.compare_digest(make_token(login), token) else None


def current_user() -> dict:
    login = CURRENT_USER.get() or DEFAULT_LOGIN
    users = demo_users()
    return next((u for u in users if u["login"] == login), users[0])


def user_companies() -> list[dict]:
    return current_user()["companies"]


def check_company(uid: str) -> None:
    if not UID_RE.match(uid or ""):
        raise HTTPException(400, "Некорректный идентификатор компании")
    if not get_store().has(uid):
        raise HTTPException(404, f"Компания {uid} не найдена")
    if ACCESS_SCOPE.get() == "mine" and uid not in {x["id"] for x in user_companies()}:
        raise HTTPException(403, f"У пользователя нет доступа к компании {uid}")


def norm_role(role: Optional[str]) -> str:
    return role if role in ROLE_LENSES else "cfo"


def company_item(r: pd.Series) -> dict:
    code = clean(r.get("MAINOKVED_CODE"))
    return {
        "id": r["SYNTHETIC_U"],
        "okved": clean(r.get("MAINOKVED_NAME")),
        "okved_code": code,
        "section_name": SECTION_NAMES.get(okved_section(code) or "", None),
        "region": clean(r.get("REGION")),
        "revenue": clean(r.get("REVENUE_COMPANY")),
        "revenue_fmt": fmt_rub(clean(r.get("REVENUE_COMPANY"))),
        "group_revenue_fmt": fmt_rub(clean(r.get("group_revenue"))),
        "group_size": int(r.get("group_size") or 1),
        "is_large_business": bool(r.get("is_large_business")),
        "is_group_head": bool(r.get("is_group_head")),
        "large_basis": clean(r.get("large_basis")),
        "size_band": "large" if r.get("is_large_business") else clean(r.get("size_band")),
        "cl_type": clean(r.get("CL_TYPE")),
        "fts": bool(str(r.get("FTS_COUNTRY_NAME") or "").strip() not in ("", "None", "nan")),
    }


def pick_demo_companies() -> list[dict]:
    df = get_store().profiles
    pool = df[df["is_large_business"]].sort_values("group_revenue", ascending=False)
    if len(pool) < 5:
        pool = df.sort_values("REVENUE_COMPANY", ascending=False).head(400)
    picks, used = [], set()
    for label, cond in DEMO_TARGETS:
        for _, r in pool.iterrows():
            if r["SYNTHETIC_U"] in used or not cond(r):
                continue
            item = company_item(r)
            item["demo_label"] = label
            picks.append(item)
            used.add(r["SYNTHETIC_U"])
            break
    return picks


def visible_companies() -> Optional[set[str]]:
    """Компании, чьи действия видит пользователь; None — демо-режим «все компании базы»."""
    return {x["id"] for x in user_companies()} if ACCESS_SCOPE.get() == "mine" else None


def event_title(event_id: Optional[str]) -> str:
    ev = get_event(event_id) if event_id else None
    return ev["title"] if ev else ""


def pdf_response(data: bytes, name: str) -> Response:
    ascii_name = "radar-" + (re.sub(r"[^A-Za-z0-9._-]+", "", name) or "report.pdf").lstrip("_.-")
    return Response(content=data, media_type="application/pdf", headers={
        "Content-Disposition": f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(name)}"})


def pdf_builder(name: str):
    try:
        from ....core import pdf_report
    except ImportError:
        raise HTTPException(503, "PDF недоступен: установите зависимости (pip install -r backend/requirements.txt)")
    return getattr(pdf_report, name)

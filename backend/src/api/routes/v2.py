"""
API v2: персональная лента, агентные инсайты, уточняющие вопросы, обратная связь,
метрики качества и прозрачность (инструменты агента, аудит).
"""

from __future__ import annotations

import json
import contextvars
import functools
import hashlib
import hmac
import os
import secrets
import re
import threading
import time
import uuid
from collections import Counter
from datetime import datetime, timedelta
from typing import Optional

import pandas as pd
from urllib.parse import quote

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel, Field

from ...agent.insight_agent import INSIGHTS_DIR, InsightAgent, ask, find_insight, find_snapshot, load_insight, save_insight
from ...agent.llm import AgentLLM
from ...agent.tools import AUDIT_FILE, REGISTRY
from ...core import actions as acts
from ...core.context import build_context, fmt_rub
from ...core.data import DATA_DIR, RUNTIME_DIR, clean, get_store
from ...core.news_service import REFRESH_STATUS, add_user_event, all_events, get_event, refresh_rss
from ...agent.period_brief import build_period_brief, list_briefs, load_brief
from ...core.periods import DEFAULT_PERIOD, PERIODS, counts as period_counts, in_window, normalize as norm_period, now_utc
from ...core.ranking import rank_events, score_event
from ...core.search import search_corpus
from ...core.semantic import mode as semantic_mode
from ...core.trends import factor_trends
from ...agent.assist import answer as assist_answer
from ...core.research import get_research
from ...core.risk import assess as assess_risk
from ...core.taxonomy import FACTORS, ROLE_LENSES, SECTION_NAMES, okved_section

WEAK_RELEVANCE = 20  # ниже — слабая связь с профилем компании: в ленту не попадает

router = APIRouter()
FEEDBACK_FILE = RUNTIME_DIR / "feedback" / "feedback.jsonl"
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
    demo = _pick_demo()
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
                it = _company_item(r)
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


def _check_uid(uid: str) -> None:
    if not UID_RE.match(uid or ""):
        raise HTTPException(400, "Некорректный идентификатор компании")
    if not get_store().has(uid):
        raise HTTPException(404, f"Компания {uid} не найдена")
    if ACCESS_SCOPE.get() == "mine" and uid not in {x["id"] for x in user_companies()}:
        raise HTTPException(403, f"У пользователя нет доступа к компании {uid}")


def _role(role: Optional[str]) -> str:
    return role if role in ROLE_LENSES else "cfo"


def _company_item(r: pd.Series) -> dict:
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


# --------------------------------------------------------------------------- #
@router.get("/status")
def status():
    store = get_store()
    df = store.profiles
    research = get_research()
    return {
        "llm": AgentLLM().status(),
        "profiles_source": store.source.split("/")[-1],
        "companies": int(len(df)),
        "large_business": int(df["is_large_business"].sum()),
        "graph_source": store.graph_source,
        "research_chunks": len(research.chunks),
        "research_mode": research.mode,
        "semantic_mode": semantic_mode(),
        "events": len(all_events()),
        "real_events": len(all_events(include_demo=False)),
        "news_refresh": REFRESH_STATUS,
        "roles": {k: v["label"] for k, v in ROLE_LENSES.items()},
    }


@router.get("/companies")
def companies(segment: str = Query("large", description="large | all"),
              q: Optional[str] = None, size_band: Optional[str] = Query(None, description="large | medium | small"),
              limit: int = Query(40, ge=1, le=200), offset: int = Query(0, ge=0)):
    df = get_store().profiles
    if size_band == "large":
        df = df[df["is_large_business"]]
    elif size_band and "size_band" in df.columns:
        df = df[(df["size_band"] == size_band) & ~df["is_large_business"]]
    elif segment == "large":
        df = df[df["is_large_business"]]
    if q:
        ql = q.lower()
        mask = (df["SYNTHETIC_U"].str.lower().str.contains(ql, regex=False)
                | df["MAINOKVED_NAME"].fillna("").str.lower().str.contains(ql, regex=False)
                | df["REGION"].fillna("").str.lower().str.contains(ql, regex=False))
        df = df[mask]
    df = df.sort_values(["group_revenue", "is_group_head", "REVENUE_COMPANY"], ascending=False)
    return {"total": int(len(df)), "offset": offset, "items": [_company_item(r) for _, r in df.iloc[offset:offset + limit].iterrows()]}


@router.get("/companies/demo")
def demo_companies():
    """Разнообразные крупные компании для демонстрации: лента у каждой своя."""
    return {"items": user_companies()}


def _pick_demo() -> list[dict]:
    df = get_store().profiles
    pool = df[df["is_large_business"]].sort_values("group_revenue", ascending=False)
    if len(pool) < 5:
        pool = df.sort_values("REVENUE_COMPANY", ascending=False).head(400)
    picks, used = [], set()
    for label, cond in DEMO_TARGETS:
        for _, r in pool.iterrows():
            if r["SYNTHETIC_U"] in used or not cond(r):
                continue
            item = _company_item(r)
            item["demo_label"] = label
            picks.append(item)
            used.add(r["SYNTHETIC_U"])
            break
    return picks


@router.get("/sources")
def news_sources():
    """Источники живого потока: уровень доверия, итог последнего опроса, сколько новостей пришло,
    сколько попало в ленту, сколько склеено как повторы и сколько ушло в шум."""
    from ...core.news_service import is_noise
    from ...news.rss_parser import RSS_FEEDS, feed_enabled, load_feed_health
    events = all_events(include_demo=False)
    live, dup, noise = Counter(), Counter(), Counter()
    for e in events:
        sid = e.get("source")
        (dup if e.get("duplicate_of") else live)[sid] += 1
        if is_noise(e) and not e.get("duplicate_of"):
            noise[sid] += 1
    health = load_feed_health()
    items = []
    for sid, cfg in RSS_FEEDS.items():
        h = health.get(sid) or {}
        on = feed_enabled(sid)
        items.append({"id": sid, "title": cfg["title"], "tag": cfg["tag"], "home": cfg.get("home"), "trust": cfg["trust"],
                      "lang": cfg.get("lang", "ru"), "enabled": on, "off_reason": None if on else cfg.get("off_reason"),
                      "status": "off" if not on else ("ok" if h.get("ok") else "error" if h else "wait"),
                      "error": h.get("error"), "polled_at": h.get("polled_at"), "ms": h.get("ms"),
                      "received": h.get("received"), "offtopic": h.get("offtopic"),
                      "events": live.get(sid, 0), "merged": dup.get(sid, 0), "noise": noise.get(sid, 0)})
    market = [e for e in events if e.get("kind") == "market"]
    demo = [e for e in all_events(include_demo=True) if e.get("is_synthetic")]
    return {"refresh": REFRESH_STATUS, "items": items, "market_events": len(market), "demo_events": len(demo),
            "live_events": sum(live.values()), "merged": sum(dup.values()), "noise": sum(noise.values())}


# ---------------------------------------------------------------- «Мои действия» и обращения в банк
def _my_scope() -> Optional[set[str]]:
    """Компании, чьи действия видит пользователь; None — демо-режим «все компании базы»."""
    return {x["id"] for x in user_companies()} if ACCESS_SCOPE.get() == "mine" else None


def _event_title(event_id: Optional[str]) -> str:
    ev = get_event(event_id) if event_id else None
    return ev["title"] if ev else ""


class TaskIn(BaseModel):
    company_id: str
    text: str = Field(..., min_length=3, max_length=500)
    owner: str = Field("", max_length=60)
    due: Optional[str] = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    priority: Optional[str] = None
    event_id: Optional[str] = Field(None, max_length=80)
    insight_id: Optional[str] = Field(None, max_length=80)


class TaskPatch(BaseModel):
    status: Optional[str] = Field(None, pattern="^(todo|doing|done)$")
    owner: Optional[str] = Field(None, max_length=60)
    due: Optional[str] = Field(None, pattern=r"^(\d{4}-\d{2}-\d{2})?$")


@router.get("/tasks")
def list_tasks():
    """Действия по всем компаниям пользователя: открытые сверху, по сроку."""
    return {"tasks": acts.list_tasks(_my_scope()), "statuses": {"todo": "Сделать", "doing": "В работе", "done": "Готово"}}


@router.post("/tasks")
def create_task(body: TaskIn):
    _check_uid(body.company_id)
    task, dup = acts.add_task(body.company_id, body.text.strip(), owner=body.owner.strip(),
                              due=body.due or acts.default_due(body.priority), event_id=body.event_id or "",
                              event_title=_event_title(body.event_id), insight_id=body.insight_id or "",
                              created_by=current_user()["login"])
    return {"task": task, "duplicate": dup}


@router.patch("/tasks/{task_id}")
def patch_task(task_id: int, body: TaskPatch):
    task = acts.update_task(task_id, _my_scope(), status=body.status,
                            owner=None if body.owner is None else body.owner.strip(), due=body.due)
    if not task:
        raise HTTPException(404, "Действие не найдено")
    return {"task": task}


class ReminderIn(BaseModel):
    company_id: str
    title: str = Field(..., min_length=3, max_length=500)
    due: Optional[str] = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    note: str = Field("", max_length=300)
    event_id: Optional[str] = Field(None, max_length=80)
    insight_id: Optional[str] = Field(None, max_length=80)
    priority: Optional[str] = None


@router.post("/reminders")
def create_reminder(body: ReminderIn):
    """Напоминание попадает в календарь на сайте, без файла для внешнего календаря."""
    _check_uid(body.company_id)
    item, dup = acts.add_reminder(body.company_id, body.title.strip(), due=body.due or acts.default_due(body.priority),
                                  note=body.note.strip(), event_id=body.event_id or "", insight_id=body.insight_id or "",
                                  created_by=current_user()["login"])
    return {"reminder": item, "duplicate": dup}


@router.delete("/tasks/{task_id}")
def remove_task(task_id: int):
    if not acts.delete_task(task_id, _my_scope()):
        raise HTTPException(404, "Действие не найдено")
    return {"ok": True}


class RequestIn(BaseModel):
    company_id: str
    kind: str = Field(..., pattern="^(manager|callback|application)$")
    product: str = Field("", max_length=200)
    comment: str = Field("", max_length=1000)
    event_id: Optional[str] = Field(None, max_length=80)


class RequestPatch(BaseModel):
    status: str = Field(..., pattern="^(accepted|resolved|cancelled)$")


@router.get("/requests")
def list_requests():
    """Мои обращения в банк: номер, тип, продукт, событие, статус."""
    return {"items": acts.list_requests(_my_scope()), "statuses": acts.REQUEST_STATUS}


@router.post("/requests")
def create_request(body: RequestIn):
    """Обращение к менеджеру после разбора. В прототипе сохраняется; в банке уходит в CRM менеджеру клиента."""
    _check_uid(body.company_id)
    req = acts.add_request(body.company_id, body.kind, product=body.product.strip(), comment=body.comment.strip(),
                           event_id=body.event_id or "", event_title=_event_title(body.event_id),
                           created_by=current_user()["login"])
    return {"request": req, "message": "Менеджер свяжется в течение рабочего дня. В демо обращение сохранено со статусом «принято»."}


@router.patch("/requests/{req_id}")
def patch_request(req_id: int, body: RequestPatch):
    req = acts.update_request(req_id, _my_scope(), body.status)
    if not req:
        raise HTTPException(404, "Обращение не найдено")
    return {"request": req}


_VIEW_CHANGE = re.compile(r"мен(яем|яет) (наш )?взгляд|пересматрива|повыша(ем|ет) (наш )?прогноз|понижа(ем|ет) (наш )?прогноз|"
                          r"улучша(ем|ет) прогноз|ухудша(ем|ет) прогноз|смещает прогноз", re.I)


@router.get("/forecasts")
def bank_forecasts(company_id: str, limit_topics: int = Query(6, ge=1, le=12)):
    """Позиция Альфа-Банка по темам, к которым чувствительна компания: тезисы отчётов ЦМИ по датам
    и отметка «банк изменил взгляд», если в тексте отчёта прямо сказано о пересмотре прогноза."""
    _check_uid(company_id)
    ctx = build_context(company_id)
    topics = []
    for e in ctx["exposures"][:limit_topics]:
        hits = search_corpus(e["label"], kind="bank")["bank"]
        seen, views = set(), []
        for b in hits:
            if not b.get("has_view") or b["title"] in seen:
                continue
            seen.add(b["title"])
            views.append({"title": b["title"], "date": b.get("date"), "stale": b.get("stale"), "quote": b["snippet"][:320],
                          "changed": bool(_VIEW_CHANGE.search(b.get("text") or b["snippet"]))})
        if views:
            views.sort(key=lambda v: str(v.get("date") or ""), reverse=True)
            topics.append({"factor": e["factor"], "label": e["label"], "short": e.get("short"), "weight": e["weight"],
                           "direction": e.get("direction_text"), "views": views[:4]})
    return {"company_id": company_id, "topics": topics,
            "changed": [{"topic": t["short"] or t["label"], **v} for t in topics for v in t["views"] if v["changed"]][:5]}


def _rate_view() -> Optional[str]:
    """Свежий тезис Альфа-Банка о ключевой ставке — целыми предложениями, не длиннее ~220 символов."""
    hit = next((b for b in search_corpus("ключевая ставка прогноз", kind="bank")["bank"]
                if b.get("has_view") and not b.get("stale")), None)
    if not hit:
        return None
    text, out = re.sub(r"\s+", " ", hit["snippet"]).strip(), ""
    for sent in re.split(r"(?<=[.!?])\s+", text):
        if out and len(out) + len(sent) > 220:
            break
        out = f"{out} {sent}".strip()
    return f"Альфа-Банк, {hit.get('date')}: {out[:240]}"


@router.get("/digest")
def digest(company_id: str, period: str = Query("week", pattern="^(day|week)$"), role: Optional[str] = None,
           demo: bool = True):
    """Дайджест под роль за день или неделю без LLM: главное, цифры периода, сроки вступления в силу,
    сюжеты из нескольких источников и пересмотры прогнозов Альфа-Банка."""
    _check_uid(company_id)
    role = _role(role)
    ctx = build_context(company_id, role=role)
    now = now_utc()
    ranked = [x for x in rank_events(ctx, all_events(include_demo=demo), now=now, diverse=False) if x["relevance"] >= 45]
    fresh = [x for x in ranked if in_window([x["event"]], period, now)]
    top = (fresh or ranked)[:5]
    today = now.date().isoformat()
    dates = sorted(({"date": d, "days": (datetime.fromisoformat(d).date() - now.date()).days, "event_id": x["event"]["id"],
                     "title": x["event"]["title"]} for x in ranked for d in x["event"].get("effective_dates") or [] if d >= today),
                   key=lambda z: z["date"])
    stories = [{"event_id": x["event"]["id"], "title": x["event"]["title"],
                "sources": sorted({a.get("source_tag") for a in x["event"]["also_reported_by"]} | {x["event"].get("source_tag")} - {None})}
               for x in (fresh or ranked) if len(x["event"].get("also_reported_by") or []) >= 1][:3]
    counts = Counter(x["impact"] for x in fresh)
    return {
        "period": period, "role": role, "role_label": ROLE_LENSES[role]["label"], "focus": ROLE_LENSES[role].get("focus", ""),
        "company": ctx["company"], "quiet": not fresh,
        "counts": {k: counts.get(k, 0) for k in ("risk", "opportunity", "mixed", "watch")},
        "top": [{"event_id": x["event"]["id"], "title": x["event"]["title"], "published": x["event"].get("published"),
                 "impact": x["impact"], "relevance": x["relevance"], "why": x.get("why"),
                 "demo": bool(x["event"].get("is_synthetic"))} for x in top],
        "dates": dates[:5], "stories": stories,
        "bank_revisions": list({r["title"]: r for r in reversed(bank_forecasts(company_id, limit_topics=6)["changed"])}.values())[::-1][:3],
    }


@router.get("/digest/pdf")
def digest_pdf_file(company_id: str, period: str = Query("week", pattern="^(day|week)$"), role: Optional[str] = None,
                    demo: bool = True):
    """PDF дайджеста: скачивается сразу, без диалога печати браузера."""
    digest_pdf = _pdf_builder("digest_pdf")
    data = digest(company_id, period=period, role=role, demo=demo)
    return _pdf_response(digest_pdf(data), f"Дайджест_{company_id}_{period}.pdf")


@router.get("/calendar")
def calendar(company_id: Optional[str] = None, days: int = Query(90, ge=7, le=366), demo: bool = True):
    """Календарь компании на горизонт: заседания Банка России по ставке (с позицией Альфа-Банка), даты вступления
    в силу норм и изменений из новостей, которые касаются компании, и сроки «Моих действий» (просроченные тоже)."""
    try:
        cal = json.loads((DATA_DIR / "calendar" / "cbr_meetings.json").read_text(encoding="utf-8"))
    except Exception:
        cal = {}
    today = datetime.now().date().isoformat()
    until = (datetime.now().date() + timedelta(days=days)).isoformat()
    meetings = [m if isinstance(m, dict) else {"date": m} for m in cal.get("meetings", [])]
    meetings = [m for m in meetings if today <= m["date"] <= until]
    view = _rate_view() if meetings else None
    items = [{"date": m["date"], "kind": "cbr", "note": view,
              "title": "Решение Банка России по ключевой ставке" + (" и среднесрочный прогноз" if m.get("core") else "")}
             for m in meetings]
    if company_id:
        _check_uid(company_id)
        upcoming = lambda e: [d for d in e.get("effective_dates") or [] if today <= d <= until]  # noqa: E731
        dated = [e for e in all_events(include_demo=demo) if not e.get("duplicate_of") and upcoming(e)]
        for x in rank_events(build_context(company_id), dated, now=now_utc(), diverse=False) if dated else []:
            if x["relevance"] >= 30:  # только то, что касается компании
                items.append({"date": upcoming(x["event"])[0], "kind": "norm", "title": x["event"]["title"],
                              "note": x.get("why"), "event_id": x["event"]["id"], "impact": x["impact"],
                              "relevance": x["relevance"], "demo": bool(x["event"].get("is_synthetic"))})
        for t in acts.list_tasks(_my_scope()):
            if t["company_id"] == company_id and t["status"] != "done" and t.get("due") and t["due"] <= until:
                items.append({"date": t["due"], "kind": "task", "title": t["text"], "task_id": t["id"],
                              "note": f"Исполнитель: {t['owner']}" if t.get("owner") else "", "late": t["due"] < today,
                              "event_id": t.get("event_id") or None})
        for r in acts.list_reminders(_my_scope()):
            if r["company_id"] == company_id and r.get("due") and r["due"] <= until:
                items.append({"date": r["due"], "kind": "remind", "title": r["title"], "reminder_id": r["id"],
                              "note": r.get("note") or "", "late": r["due"] < today,
                              "event_id": r.get("event_id") or None})
    items.sort(key=lambda x: (x["date"], {"remind": 0, "task": 1, "cbr": 2, "norm": 3}.get(x["kind"], 9)))
    return {"today": today, "until": until, "horizon_days": days, "items": items,
            "source": cal.get("source"), "source_url": cal.get("source_url")}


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


_PF_CACHE: dict[tuple, tuple] = {}


@router.get("/portfolio")
def portfolio(period: str = Query(DEFAULT_PERIOD), demo: bool = True, limit: int = Query(40, ge=1, le=100)):
    """Сводная лента по всем компаниям пользователя: одно событие — один раз, с перечнем затронутых компаний."""
    t0 = time.time()
    period = norm_period(period)
    comps = user_companies()
    all_ev = all_events(include_demo=demo)
    now = now_utc()
    events = in_window(all_ev, period, now)
    # 7 компаний × ранжирование ≈ 1,5 с: результат кешируем до обновления новостей (и не дольше 5 минут)
    ckey = (current_user()["login"], period, demo, limit, len(events), max((e.get("id") or "" for e in events), default=""))
    hit = _PF_CACHE.get(ckey)
    if hit and time.time() - hit[0] < 300:
        return {**hit[1], "elapsed_ms": int((time.time() - t0) * 1000), "cached": True}
    by_event: dict[str, dict] = {}
    summary = []
    for c in comps:
        role = DEMO_ROLE
        ranked = rank_events(build_context(c["id"], role=role), events, now=now if period != "all" else None)
        rel = [x for x in ranked if x["relevance"] >= WEAK_RELEVANCE]
        r = assess_risk(ranked, period, events, now)
        summary.append({"id": c["id"], "label": c.get("demo_label") or c.get("okved"), "role": role,
                        "events": len(rel), "risks": r["attention"]["risk"],
                        "opportunities": r["attention"]["opportunity"], "risk": r})
        for x in rel:
            ev = x["event"]
            g = by_event.setdefault(ev["id"], {"event": {k: ev.get(k) for k in
                                                          ("id", "title", "summary", "source_tag", "link", "published",
                                                           "is_synthetic", "factors")}, "companies": []})
            g["companies"].append({"id": c["id"], "label": summary[-1]["label"], "role": role,
                                   "relevance": x["relevance"], "impact": x["impact"]})
    items = []
    for g in by_event.values():
        cs = sorted(g["companies"], key=lambda z: -z["relevance"])
        strong = [z for z in cs if z["relevance"] >= 45]
        sharp = [z for z in cs if z["relevance"] >= 60]
        worst = next((z["impact"] for z in cs if z["impact"] in ("risk", "mixed")), cs[0]["impact"])
        items.append({**g, "companies": cs, "relevance": cs[0]["relevance"], "impact": worst,
                      "strong": len(strong), "rank": cs[0]["relevance"] + 4 * max(0, len(sharp) - 1)})
    items.sort(key=lambda z: -z["rank"])
    # индикатор по портфелю: худшая компания задаёт уровень, как в светофоре риска
    worst = max(summary, key=lambda z: z["risk"]["index"])["risk"] if summary else None
    out = {"period": period, "companies": summary, "total": len(items), "risk": worst,
            "multi": sum(1 for z in items if z["strong"] >= 2), "items": items[:limit],
            "elapsed_ms": int((time.time() - t0) * 1000)}
    if all(c["risk"]["calibrated"] for c in summary):  # пока шкала риска калибруется — не кешируем
        if len(_PF_CACHE) > 8:
            _PF_CACHE.clear()
        _PF_CACHE[ckey] = (time.time(), out)
    return out


@router.get("/companies/{uid}/context")
def company_context(uid: str, role: Optional[str] = None):
    _check_uid(uid)
    return build_context(uid, role=_role(role))


@router.get("/feed")
def feed(company_id: str, role: Optional[str] = None, limit: int = Query(20, ge=1, le=100),
         demo: bool = Query(True, description="Включать синтетические демо-события"),
         period: str = Query(DEFAULT_PERIOD, description="hour | day | week | month | all")):
    _check_uid(company_id)
    t0 = time.time()
    role = _role(role)
    period = norm_period(period)
    ctx = build_context(company_id, role=role)
    all_ev = all_events(include_demo=demo)
    now = now_utc()
    events = in_window(all_ev, period, now)
    ranked = rank_events(ctx, events, now=now if period != "all" else None)
    src = Counter(x["event"].get("source_tag") or "—" for x in ranked if x["relevance"] >= WEAK_RELEVANCE)
    top = ranked[:limit]
    impacts = Counter(x["impact"] for x in top[:10] if x["relevance"] >= 45)
    return {
        "company": ctx["company"],
        "role": role,
        "role_label": ROLE_LENSES[role]["label"],
        "exposures": ctx["exposures"][:8],
        "period": period,
        "period_counts": period_counts(all_ev, now),
        "sources": [{"name": k, "count": v} for k, v in src.most_common(12)],
        "risk": assess_risk(ranked, period, events, now),
        "refresh": REFRESH_STATUS,
        "summary": {
            "total_events": len(events),
            "weak": sum(1 for x in ranked if x["relevance"] < WEAK_RELEVANCE),
            "merged_duplicates": sum(1 for e in events if e.get("duplicate_of")),
            "relevant": sum(1 for x in ranked if x["relevance"] >= 45),
            "risks": impacts.get("risk", 0),
            "opportunities": impacts.get("opportunity", 0),
            "mixed": impacts.get("mixed", 0),
        },
        "items": [{**{k: v for k, v in x.items() if k != "event"},
                   "event": {k: x["event"].get(k) for k in
                             ("id", "title", "summary", "source_tag", "link", "published", "kind",
                              "is_synthetic", "category", "factors", "sectors", "importance", "numbers",
                              "also_reported_by", "effective_dates")}}
                  for x in top],
        "elapsed_ms": int((time.time() - t0) * 1000),
    }


@router.get("/trends")
def trends(company_id: str, period: str = Query("week"), demo: bool = False):
    _check_uid(company_id)
    period = norm_period(period)
    ctx = build_context(company_id)
    return {"period": period, "items": factor_trends(all_events(include_demo=demo), period, ctx["exposures"])}


@router.get("/search")
def search(q: str = Query(..., min_length=2, max_length=200), kind: str = Query("all", pattern="^(all|news|bank)$"),
           demo: bool = False):
    return search_corpus(q, kind=kind, include_demo=demo)


class AssistIn(BaseModel):
    company_id: str
    question: str = Field(..., min_length=5, max_length=400)
    role: Optional[str] = None
    period: str = "month"


@router.post("/assist")
def assist(body: AssistIn):
    _check_uid(body.company_id)
    if body.period not in PERIODS:
        raise HTTPException(422, "period: hour | day | week | month")
    try:
        return assist_answer(body.company_id, body.question, role=_role(body.role), period=body.period)
    except Exception as exc:
        raise HTTPException(500, f"Не удалось ответить на вопрос: {exc}")


class BriefIn(BaseModel):
    company_id: str
    role: Optional[str] = None
    period: str = Field("week", description="hour | day | week | month")
    demo: bool = True
    refresh: bool = False
    sync: bool = Field(False, description="Дождаться AI-синтеза (без быстрого черновика)")


@router.post("/period-brief")
def period_brief(body: BriefIn):
    """Сводка за период (LLM): объединяет значимые события окна в сюжеты для компании."""
    _check_uid(body.company_id)
    if body.period not in PERIODS:
        raise HTTPException(422, "period: hour | day | week | month")
    try:
        return build_period_brief(body.company_id, _role(body.role), body.period,
                                  include_demo=body.demo, refresh=body.refresh, two_phase=not body.sync)
    except Exception as exc:
        raise HTTPException(500, f"Не удалось собрать сводку: {exc}")


@router.get("/briefs/{bid}")
def get_brief(bid: str):
    res = load_brief(bid)
    if res is None:
        raise HTTPException(404, "Сводка не найдена")
    _check_uid(res["company_id"])
    return res


def _pdf_response(data: bytes, name: str) -> Response:
    ascii_name = "radar-" + (re.sub(r"[^A-Za-z0-9._-]+", "", name) or "report.pdf").lstrip("_.-")
    return Response(content=data, media_type="application/pdf", headers={
        "Content-Disposition": f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(name)}"})


def _pdf_builder(name: str):
    try:
        from ...core import pdf_report
    except ImportError:
        raise HTTPException(503, "PDF недоступен: установите зависимости (pip install -r backend/requirements.txt)")
    return getattr(pdf_report, name)


@router.get("/briefs/{bid}/pdf")
def brief_pdf_file(bid: str):
    brief_pdf = _pdf_builder("brief_pdf")
    res = load_brief(bid)
    if res is None:
        raise HTTPException(404, "Сводка не найдена")
    _check_uid(res["company_id"])
    return _pdf_response(brief_pdf(res), f"Сводка_{res.get('company_id', '')}_{res.get('period', '')}.pdf")


@router.get("/insights/{iid}/pdf")
def insight_pdf_file(iid: str):
    insight_pdf = _pdf_builder("insight_pdf")
    res = load_insight(iid)
    if res is None:
        raise HTTPException(404, "Инсайт не найден")
    _check_uid(res["company_id"])
    return _pdf_response(insight_pdf(res), f"Разбор_{res.get('company_id', '')}_{iid[:8]}.pdf")


@router.get("/history")
def history(company_id: Optional[str] = None, limit: int = Query(100, ge=1, le=300)):
    """История разборов и сводок: новые сверху."""
    items = list_briefs()
    if INSIGHTS_DIR.exists():
        for p in INSIGHTS_DIR.glob("ins_*.json"):
            try:
                d = json.loads(p.read_text(encoding="utf-8"))
            except Exception:
                continue
            ev = d.get("event") or {}
            items.append({"type": "insight", "id": d["id"], "company_id": d.get("company_id"),
                          "created_at": d.get("created_at"), "title": d.get("headline"), "impact": d.get("impact"),
                          "event_title": ev.get("title"), "source_tag": ev.get("source_tag"), "link": ev.get("link"),
                          "role_label": d.get("role_label"), "mode": d.get("mode")})
    if company_id:
        items = [x for x in items if x["company_id"] == company_id]
    elif ACCESS_SCOPE.get() == "mine":
        mine = {x["id"] for x in user_companies()}
        items = [x for x in items if x["company_id"] in mine]
    items.sort(key=lambda x: x.get("created_at") or "", reverse=True)
    return {"total": len(items), "items": items[:limit]}


class EventIn(BaseModel):
    text: str = Field(..., min_length=10, max_length=4000, description="Текст новости или ссылка на статью")
    title: Optional[str] = Field(None, max_length=300)
    company_id: Optional[str] = None
    role: Optional[str] = None


@router.post("/events")
def create_event(body: EventIn):
    try:
        card = add_user_event(body.text, body.title)
    except ValueError as exc:
        raise HTTPException(422, str(exc))
    except Exception as exc:
        raise HTTPException(502, f"Не удалось загрузить новость: {exc}")
    out = {"event": card}
    if body.company_id:
        _check_uid(body.company_id)
        ctx = build_context(body.company_id, role=_role(body.role))
        out["score"] = score_event(ctx, card)
    return out


class InsightIn(BaseModel):
    company_id: str
    event_id: str
    role: Optional[str] = "cfo"
    offline: bool = Field(False, description="Принудительно без LLM (детерминированный аналитик)")
    refresh: bool = Field(False, description="Пересчитать, даже если свежий разбор уже есть")
    sync: bool = Field(False, description="Дождаться полного разбора с LLM (без быстрого черновика)")


_INFLIGHT: dict[tuple, str] = {}           # (компания, событие, роль) → id разбора, который уточняется сейчас
_INFLIGHT_LOCK = threading.Lock()
_LLM_SLOTS = threading.BoundedSemaphore(3)  # не больше трёх уточнений LLM одновременно


def _finish_insight(company_id: str, event_id: str, role: str, iid: str, draft: dict) -> None:
    """Фоновое уточнение разбора с LLM под тем же id; при сбое остаётся черновик на правилах."""
    try:
        with _LLM_SLOTS:
            InsightAgent(llm=AgentLLM()).run(company_id, event_id, role=role, session=iid, status="final")
    except Exception as exc:
        print(f"[insight] уточнение LLM не удалось: {exc}")
        save_insight({**draft, "status": "final", "ai_error": str(exc)[:200]})
    finally:
        with _INFLIGHT_LOCK:
            _INFLIGHT.pop((company_id, event_id, role), None)


@router.post("/insights")
def create_insight(body: InsightIn):
    _check_uid(body.company_id)
    if get_event(body.event_id) is None:
        raise HTTPException(404, "Событие не найдено")
    role = _role(body.role)
    if not body.refresh and not body.offline:
        cached = find_insight(body.company_id, body.event_id, role)
        if cached:
            return cached
    if not body.offline and not body.refresh and not AgentLLM().available:
        snap = find_snapshot(body.company_id, body.event_id, role)
        if snap:
            return snap
    if body.offline or body.sync or not AgentLLM().available:
        return InsightAgent(llm=AgentLLM(force_offline=body.offline)).run(
            body.company_id, body.event_id, role=role, status="final")
    # Двухэтапный разбор: сразу отдаём проверенный правилами черновик (≈1 с), AI доводит его в фоне.
    key = (body.company_id, body.event_id, role)
    with _INFLIGHT_LOCK:
        busy = _INFLIGHT.get(key)
    if busy and not body.refresh and load_insight(busy):
        return load_insight(busy)  # тот же разбор уже уточняется — не запускаем второй (повторный клик, две вкладки)
    iid = "ins_" + uuid.uuid4().hex[:10]
    with _INFLIGHT_LOCK:
        _INFLIGHT[key] = iid
    draft = InsightAgent(llm=AgentLLM(force_offline=True)).run(
        body.company_id, body.event_id, role=role, session=iid, fetch_article=False, status="draft")
    threading.Thread(target=_finish_insight, args=(body.company_id, body.event_id, role, iid, draft), daemon=True).start()
    return draft


class PrefetchIn(BaseModel):
    company_id: str
    event_ids: list[str] = Field(..., max_length=3)
    role: Optional[str] = "cfo"


@router.post("/insights/prefetch")
def prefetch_insights(body: PrefetchIn):
    """Заранее готовит разборы главных событий ленты (в фоне): к моменту клика AI-разбор уже готов.
    Повторно не считает — тот же кеш на сутки и защита от дублей, что у обычного разбора."""
    _check_uid(body.company_id)
    if not AgentLLM().available:
        return {"started": 0}
    role, todo = _role(body.role), []
    for eid in body.event_ids[:3]:
        if get_event(eid) is None or find_insight(body.company_id, eid, role):
            continue
        with _INFLIGHT_LOCK:
            if (body.company_id, eid, role) in _INFLIGHT:
                continue
        todo.append(eid)

    def work():
        for eid in todo:
            try:
                create_insight(InsightIn(company_id=body.company_id, event_id=eid, role=role))
            except Exception as exc:
                print(f"[prefetch] {eid}: {exc}")
    if todo:
        threading.Thread(target=work, daemon=True).start()
    return {"started": len(todo)}


@router.get("/insights/{iid}")
def get_insight(iid: str):
    res = load_insight(iid)
    if res is None:
        raise HTTPException(404, "Инсайт не найден")
    _check_uid(res["company_id"])
    return res


class AskIn(BaseModel):
    question: str = Field(..., min_length=2, max_length=500)


@router.post("/insights/{iid}/ask")
def ask_insight(iid: str, body: AskIn):
    res = load_insight(iid)
    if res is None:
        raise HTTPException(404, "Инсайт не найден")
    _check_uid(res["company_id"])
    return ask(res, body.question)


class FeedbackIn(BaseModel):
    insight_id: Optional[str] = None
    company_id: Optional[str] = None
    event_id: Optional[str] = None
    rating: int = Field(..., ge=-1, le=1)
    section: Optional[str] = Field(None, max_length=50)
    comment: Optional[str] = Field(None, max_length=1000)
    role: Optional[str] = None


# ---------------------------------------------------------------- журнал использования для продуктовых метрик
USAGE_FILE = RUNTIME_DIR / "usage" / "events.jsonl"
USAGE_KINDS = {"page", "insight_open", "brief_open", "hide", "pdf", "ask", "notify_on"}


class TrackIn(BaseModel):
    kind: str = Field(..., max_length=20)
    page: Optional[str] = Field(None, max_length=30)
    company_id: Optional[str] = Field(None, max_length=20)
    event_id: Optional[str] = Field(None, max_length=40)
    rank: Optional[int] = Field(None, ge=1, le=500)  # позиция события в ленте, если открыто из ленты


@router.post("/track")
def track(body: TrackIn):
    """События интерфейса для продуктовых метрик: тип, страница, компания, позиция в ленте. Без текста и без
    содержимого запросов; пользователь — логин демо-учётки (в банке — псевдоним клиента)."""
    if body.kind not in USAGE_KINDS:
        raise HTTPException(422, "Неизвестный тип события")
    USAGE_FILE.parent.mkdir(parents=True, exist_ok=True)
    rec = {"ts": datetime.now().isoformat(timespec="seconds"), "user": current_user()["login"],
           **body.model_dump(exclude_none=True)}
    with USAGE_FILE.open("a", encoding="utf-8") as f:
        f.write(json.dumps(rec, ensure_ascii=False) + "\n")
    return {"ok": True}


def product_metrics(days: int = 7) -> dict:
    """Продуктовые метрики за последние `days` дней. Формулы и как ими пользоваться — docs/METRICS.md."""
    since = (datetime.now() - timedelta(days=days)).isoformat()
    try:
        rows = [json.loads(x) for x in USAGE_FILE.read_text(encoding="utf-8").splitlines() if x.strip()]
    except OSError:
        rows = []
    rows = [r for r in rows if r["ts"] >= since]
    visits = {(r["user"], r["ts"][:10]) for r in rows}                       # визит = пользователь × день
    feed_visits = {(r["user"], r["ts"][:10]) for r in rows if r["kind"] == "page" and r.get("page") == "radar"}
    open_visits = {(r["user"], r["ts"][:10]) for r in rows if r["kind"] == "insight_open"}
    opens = [r for r in rows if r["kind"] == "insight_open"]
    ranks = sorted(r["rank"] for r in opens if r.get("rank"))
    users = {r["user"] for r in rows}
    first_day = {}
    for r in sorted(rows, key=lambda r: r["ts"]):
        first_day.setdefault(r["user"], r["ts"][:10])
    returned = {u for u, d in visits if d > first_day[u]}
    tasks = [t for t in acts.list_tasks() if t["created_at"] >= since]
    reqs = [x for x in acts.list_requests() if x["created_at"] >= since]
    opened_events = {r.get("event_id") for r in opens if r.get("event_id")}
    acted_events = {t["event_id"] for t in tasks if t.get("event_id")} | {x["event_id"] for x in reqs if x.get("event_id")}
    try:
        fb = [json.loads(x) for x in FEEDBACK_FILE.read_text(encoding="utf-8").splitlines() if x.strip()]
    except OSError:
        fb = []
    fb = [f for f in fb if f["ts"] >= since]
    share = lambda a, b: round(a / b, 3) if b else None  # noqa: E731
    return {
        "days": days, "events": len(rows),
        "active_users": len(users),
        "returning_share": share(len(returned), len(users)),
        "feed_to_insight": share(len(feed_visits & open_visits), len(feed_visits)),
        "median_open_rank": ranks[len(ranks) // 2] if ranks else None,
        "insights_opened": len(opens),
        "action_rate": share(len(opened_events & acted_events), len(opened_events)),
        "tasks_created": len(tasks), "tasks_done_share": share(sum(t["status"] == "done" for t in tasks), len(tasks)),
        "bank_requests": len(reqs),
        "hide_rate": share(sum(r["kind"] == "hide" for r in rows), len(opens) + sum(r["kind"] == "hide" for r in rows)),
        "useful_share": share(sum(f["rating"] > 0 for f in fb), len(fb)),
        "pdf_exports": sum(r["kind"] == "pdf" for r in rows),
    }


@router.post("/feedback")
def feedback(body: FeedbackIn):
    FEEDBACK_FILE.parent.mkdir(parents=True, exist_ok=True)
    rec = {"ts": datetime.now().isoformat(timespec="seconds"), **body.model_dump()}
    with FEEDBACK_FILE.open("a", encoding="utf-8") as f:
        f.write(json.dumps(rec, ensure_ascii=False) + "\n")
    return {"ok": True}


@router.get("/metrics")
def metrics():
    """Метрики качества контента, персонализации и AI-компонентов (критерий 08)."""
    ins = []
    if INSIGHTS_DIR.exists():
        for p in sorted(INSIGHTS_DIR.glob("ins_*.json"))[-500:]:
            try:
                ins.append(json.loads(p.read_text(encoding="utf-8")))
            except Exception:
                continue
    fb = []
    if FEEDBACK_FILE.exists():
        fb = [json.loads(line) for line in FEEDBACK_FILE.read_text(encoding="utf-8").splitlines() if line.strip()]

    def avg(xs):
        xs = [x for x in xs if x is not None]
        return round(sum(xs) / len(xs), 3) if xs else None

    issues = Counter(i["code"] for r in ins for i in r.get("checks", {}).get("issues", []))
    return {
        "insights": len(ins),
        "content_quality": {
            "grounding_ratio_avg": avg([r["confidence"].get("grounding_ratio") for r in ins]),
            "bank_view_coverage": avg([1.0 if r["bank_view"].get("available") else 0.0 for r in ins]),
            "confidence_high_share": avg([1.0 if r["confidence"]["level"] == "high" else 0.0 for r in ins]),
            "critic_issues": dict(issues.most_common()),
            "self_correction_rate": avg([1.0 if r["checks"]["iterations"] > 1 else 0.0 for r in ins]),
        },
        "ai_components": {
            "llm_share": avg([1.0 if r["mode"] == "llm" else 0.0 for r in ins]),
            "latency_sec_avg": avg([r["usage"]["elapsed_sec"] for r in ins]),
            "cost_rub_avg": avg([r["usage"]["cost_rub"] for r in ins]),
            "cost_rub_total": round(sum(r["usage"]["cost_rub"] for r in ins), 3),
        },
        "personalization": {
            "relevance_avg": avg([r["relevance"]["relevance"] for r in ins]),
            "distinct_companies": len({r["company_id"] for r in ins}),
            "roles": dict(Counter(r["role"] for r in ins)),
        },
        "feedback": {
            "total": len(fb),
            "positive_share": avg([1.0 if f["rating"] > 0 else 0.0 for f in fb]),
            "by_section": dict(Counter(f.get("section") or "общая" for f in fb if f["rating"] < 0)),
        },
        "product": product_metrics(7),
        "offline_eval": _read_json(DATA_DIR / "eval" / "baseline.json"),
        "judges": _judges_summary(),
    }


def _read_json(path) -> Optional[dict]:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def _judges_summary() -> Optional[dict]:
    """Итоги независимых LLM-судей (scripts/llm_judge.py), если их запускали."""
    j = _read_json(DATA_DIR / "eval" / "judges.json")
    if not j:
        return None
    return {k: j.get(k) for k in ("generated_at", "insights", "axes", "summary", "cost_rub")} | {
        "issues": [i for r in j.get("rows", []) for i in r.get("issues", [])][:8]}


@router.post("/news/refresh")
def news_refresh():
    """Обновить RSS-кеш (источники с разрешённым автоматическим сбором)."""
    try:
        res = refresh_rss()
        REFRESH_STATUS.update(last_at=datetime.now().isoformat(timespec="seconds"),
                              last_fetched=res.get("fetched"), last_error=None)
        return {**res, "events": len(all_events()), "real_events": len(all_events(include_demo=False))}
    except Exception as exc:
        raise HTTPException(502, f"Не удалось обновить RSS: {exc}")


@router.get("/research/reports")
def research_reports():
    return {"mode": get_research().mode, "items": get_research().reports()}


@router.get("/research/chunk")
def research_chunk(id: str):
    ch = get_research().get(id)
    if ch is None:
        raise HTTPException(404, "Фрагмент не найден")
    return ch


@router.get("/model/provenance")
def model_provenance():
    """Откуда факторы и отраслевые веса — и как они проверены."""
    from ...core.taxonomy import sensitivity_source
    root = DATA_DIR
    def _j(path):
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return None
    fe = _j(root / "model" / "factor_evidence.json") or []
    return {
        "factors": {
            "total": len(FACTORS),
            "by_basis": dict(Counter(r["basis"] for r in fe)),
            "items": [{"factor": r["factor"], "label": r["label"], "basis": r["basis"],
                       "reports": len(r["reports"]), "bank_view_chunks": r["bank_view_chunks"]} for r in fe],
        },
        "sensitivity": sensitivity_source(),
        "relevance": {
            "method": "Каждое событие получает оценку связи с профилем компании (факторы, отрасль, "
                      "контрагенты, регион); в ленте остаются события с оценкой от 20 из 100.",
        },
    }


@router.get("/factors")
def factors():
    return FACTORS


@router.get("/agent/tools")
def agent_tools():
    return {"tools": REGISTRY.describe(),
            "policy": "Только read-only инструменты из allowlist; вызовы журналируются; "
                      "в LLM передаются обезличенные идентификаторы и агрегаты"}


@router.get("/agent/audit")
def agent_audit(limit: int = Query(50, ge=1, le=500)):
    if not AUDIT_FILE.exists():
        return {"items": []}
    lines = AUDIT_FILE.read_text(encoding="utf-8").splitlines()[-limit:]
    return {"items": [json.loads(x) for x in reversed(lines) if x.strip()]}

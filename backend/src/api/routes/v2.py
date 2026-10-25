"""
API v2: персональная лента, агентные инсайты, уточняющие вопросы, обратная связь,
метрики качества и прозрачность (инструменты агента, аудит).
"""

from __future__ import annotations

import json
import contextvars
import functools
import re
import threading
import time
import uuid
from collections import Counter
from datetime import datetime
from typing import Optional

import pandas as pd
from urllib.parse import quote

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel, Field

from ...agent.insight_agent import INSIGHTS_DIR, InsightAgent, ask, find_insight, load_insight, save_insight
from ...agent.llm import AgentLLM
from ...agent.tools import AUDIT_FILE, REGISTRY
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
DEMO_USER = {"id": "user-demo", "name": "Иванов Виктор Петрович", "short": "Иванов В. П.", "initials": "ИВ"}
DEMO_ROLE = "cfo"  # роль демо-пользователя фиксирована: финансовый директор


@functools.lru_cache(maxsize=1)
def _user_companies_cached(source: str) -> tuple:
    return tuple(_pick_demo())


def user_companies() -> list[dict]:
    return [dict(x) for x in _user_companies_cached(get_store().source)]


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


@router.get("/me")
def me():
    """Профиль пользователя: физлицо и компании, к которым у него есть доступ (мок интернет-банка)."""
    return {"user": DEMO_USER, "auth": "Полномочия подтверждены при входе в интернет-банк Альфа-Бизнес",
            "role": DEMO_ROLE, "companies": user_companies()}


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
    ckey = (period, demo, limit, len(events), max((e.get("id") or "" for e in events), default=""))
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
                              "also_reported_by")}}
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
    }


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

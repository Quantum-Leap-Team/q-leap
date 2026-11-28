"""
Инструменты агента и их реестр с контролем доступа и журналированием.

Безопасность (ограничение 06 кейса):
  * allowlist: агент может вызвать только зарегистрированные инструменты;
  * все инструменты read-only — нет записи во внешние системы, платежей,
    отправки сообщений; «опасные» действия (напр. оформление продукта)
    в принципе не доступны агенту, только предлагаются пользователю;
  * разграничение по ролям: инструмент может быть доступен не всем ролям;
  * каждое обращение пишется в аудит-лог data/audit/tool_calls.jsonl
    (время, инструмент, хеш аргументов, длительность, итог) — без ПДн;
  * в LLM уходят только обезличенные идентификаторы и агрегаты.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import threading
import time
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Callable, Optional

from ..core.context import build_context
from ..core.data import RUNTIME_DIR, get_store
from ..core.news_service import all_events, get_event
from ..core.periods import utc_now
from ..core.ranking import score_event
from ..core.research import get_research

logger = logging.getLogger("qleap.agent.tools")

AUDIT_FILE = RUNTIME_DIR / "audit" / "tool_calls.jsonl"
_audit_lock = threading.Lock()


@dataclass
class Tool:
    name: str
    description: str
    fn: Callable[..., Any]
    roles: Optional[set[str]] = None  # None = все роли
    read_only: bool = True


class ToolRegistry:
    def __init__(self):
        self.tools: dict[str, Tool] = {}

    def register(self, name: str, description: str, roles: Optional[set[str]] = None):
        def deco(fn):
            self.tools[name] = Tool(name, description, fn, roles)
            return fn
        return deco

    def describe(self) -> list[dict]:
        return [{"name": t.name, "description": t.description, "read_only": t.read_only,
                 "roles": sorted(t.roles) if t.roles else "all"} for t in self.tools.values()]

    def call(self, name: str, args: dict, *, trace: list, role: Optional[str] = None,
             session: str = "") -> Any:
        t0 = time.time()
        entry = {"ts": utc_now().isoformat(timespec="seconds"), "session": session,
                 "tool": name, "role": role,
                 "args_hash": hashlib.sha1(json.dumps(args, sort_keys=True, ensure_ascii=False,
                                                      default=str).encode()).hexdigest()[:10]}
        tool = self.tools.get(name)
        if tool is None:
            entry.update(status="denied", reason="инструмент не в allowlist")
            _audit(entry)
            raise PermissionError(f"Инструмент {name} не разрешён")
        if tool.roles and role and role not in tool.roles:
            entry.update(status="denied", reason=f"роль {role} не имеет доступа")
            _audit(entry)
            raise PermissionError(f"Роль {role} не имеет доступа к {name}")
        try:
            result = tool.fn(**args)
            entry.update(status="ok")
            return result
        except Exception as exc:
            entry.update(status="error", reason=str(exc)[:200])
            raise
        finally:
            entry["ms"] = int((time.time() - t0) * 1000)
            _audit(entry)
            trace.append({"type": "tool", "tool": name, "args": _short_args(args),
                          "status": entry.get("status"), "ms": entry["ms"],
                          "reason": entry.get("reason")})


def _short_args(args: dict) -> dict:
    out = {}
    for k, v in args.items():
        s = v if isinstance(v, (int, float, bool)) or v is None else str(v)
        out[k] = s[:80] + "…" if isinstance(s, str) and len(s) > 80 else s
    return out


def _audit(entry: dict) -> None:
    try:
        with _audit_lock:
            AUDIT_FILE.parent.mkdir(parents=True, exist_ok=True)
            with AUDIT_FILE.open("a", encoding="utf-8") as f:
                f.write(json.dumps(entry, ensure_ascii=False) + "\n")
    except Exception:
        logger.warning("Не удалось записать событие аудита в %s", AUDIT_FILE, exc_info=True)


REGISTRY = ToolRegistry()


@REGISTRY.register("get_company_context",
                   "Профиль, группа, контрагенты и карта экспозиций компании (детерминированно)")
def get_company_context(company_id: str, role: Optional[str] = None) -> dict:
    return build_context(company_id, role=role)


class EventUnavailable(LookupError):
    """Событие отсутствует в текущем наборе."""


@REGISTRY.register("get_event", "Карточка события: факторы, отрасли, факты, числа")
def tool_get_event(event_id: str) -> dict:
    ev = get_event(event_id)
    if ev is None:
        raise EventUnavailable("Событие не найдено")
    return ev


@REGISTRY.register("score_relevance", "Объяснимый скоринг релевантности события для компании")
def tool_score(context: dict, event: dict) -> dict:
    return score_event(context, event)


@REGISTRY.register("search_bank_research",
                   "Гибридный поиск по аналитике ЦМИ Альфа-Банка (BM25 + dense, RRF)")
def search_bank_research(query: str, factors: Optional[list[str]] = None, k: int = 4) -> list[dict]:
    return get_research().search(query, k=k, factors=factors)


@REGISTRY.register("find_related_events",
                   "Другие события с теми же факторами (для многофакторной интерпретации)")
def find_related_events(event: dict, context: dict, k: int = 3) -> list[dict]:
    fset = {f["factor"] for f in event.get("factors", [])}
    out = []
    # Синтетические демо-события никогда не подмешиваются к реальным новостям.
    allow_demo = event.get("kind") == "demo"
    for ev in all_events(include_demo=allow_demo):
        if ev["id"] == event["id"] or ev.get("duplicate_of"):
            continue
        if not fset.intersection(f["factor"] for f in ev.get("factors", [])):
            continue
        s = score_event(context, ev)
        common = fset & {r["factor"] for r in s["reasons"] if r.get("type") == "factor"}
        if not common:
            continue
        out.append({"event": ev, "common_factors": sorted(common), "relevance": s["relevance"],
                    "impact": s["impact"]})
    out.sort(key=lambda x: (-x["relevance"], -len(x["common_factors"])))
    return out[:k]


@REGISTRY.register("trace_counterparty_impact",
                   "Какие контрагенты/компании группы попадают под действие события")
def trace_counterparty_impact(context: dict, event: dict) -> list[dict]:
    from ..core.taxonomy import sector_sensitivity
    fset = {f["factor"]: f for f in event.get("factors", [])}
    ev_secs = set(event.get("sectors", []))
    prefs = event.get("okved_prefixes", [])
    hits = []
    cps = [("поставщик", c) for c in context["counterparties"]["suppliers"]] + \
          [("покупатель", c) for c in context["counterparties"]["customers"]] + \
          [("компания группы", m) for m in context["company"]["group"]["members"]]
    for rel, c in cps:
        if not c.get("okved_code"):
            continue
        sens = sector_sensitivity(c["okved_code"])
        common = [f for f in fset if f in sens and sens[f][0] >= 0.5]
        direct = c.get("section") in ev_secs or any(str(c["okved_code"]).startswith(p) for p in prefs)
        if common or direct:
            hits.append({"id": c["id"], "relation": rel, "okved": c.get("okved"),
                         "section_name": c.get("section_name"), "share": c.get("share"),
                         "direct_sector_hit": direct,
                         "factors": [{"factor": f, "weight": sens[f][0], "polarity": sens[f][1]} for f in common]})
    hits.sort(key=lambda h: (-int(h["direct_sector_hit"]), -len(h["factors"])))
    return hits[:6]


@REGISTRY.register("lookup_company", "Краткая карточка любой компании из набора (для контрагентов)")
def lookup_company(company_id: str) -> dict:
    return get_store().brief(company_id)


@REGISTRY.register("read_full_article",
                   "Полный текст новости по ссылке (с учётом robots.txt) → проверенная выжимка LLM")
def read_full_article(event: dict, llm=None) -> dict:
    from .article_summary import summarize_event
    return summarize_event(event, llm=llm)


@REGISTRY.register("find_historical_precedents",
                   "Исторические аналоги и прецеденты из архива отчётов ЦМИ Альфа-Банка по факторам события")
def find_historical_precedents(factors: list[str], k: int = 2) -> list[dict]:
    from ..core.taxonomy import FACTORS
    from ..core.text_utils import is_readable_prose, tidy_quote

    if not factors:
        return []
    research = get_research()
    query = " ".join(FACTORS[f]["label"] for f in factors[:2] if f in FACTORS)
    hits = research.search(query, k=10, factors=factors)
    seen_titles: set[str] = set()
    precedents: list[dict] = []
    # Приоритет более ранним/архивным отчётам ЦМИ как историческому ориентиру (Dataminr Agentic Context)
    ordered = sorted(hits, key=lambda h: (not bool(h.get("stale")), str(h.get("date") or "")))
    for h in ordered:
        title = h.get("title") or ""
        if title in seen_titles:
            continue
        quotes = [tidy_quote(q) for q in (h.get("view_quotes") or []) if is_readable_prose(q)]
        if quotes:
            excerpt = quotes[0]
        else:
            fallback = next(
                (tidy_quote(s) for s in re.split(r"(?<=[.!?])\s+", h.get("text") or "") if is_readable_prose(s) and len(s) > 40),
                "",
            )
            excerpt = fallback
        if not excerpt or len(excerpt) < 35:
            continue
        seen_titles.add(title)
        precedents.append(
            {
                "id": h["id"],
                "title": title,
                "date": h.get("date"),
                "stale": bool(h.get("stale")),
                "excerpt": excerpt[:320],
                "factors": [FACTORS[f]["short"] for f in (h.get("factors") or []) if f in FACTORS][:3],
            }
        )
        if len(precedents) >= k:
            break
    return precedents

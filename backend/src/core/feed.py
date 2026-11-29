"""
Ленты: персональная лента компании, сводная лента по всем компаниям пользователя и отчёт по источникам.
"""

from __future__ import annotations

import re
import threading
import time
from collections import Counter, OrderedDict
from typing import Optional

from .business_signals import business_signal, priority_risk_order, risk_explanation
from .context import build_context
from .dedup import WINDOW_H, facts_conflict
from .events import parse_date
from .financial_impact import evaluate_event_financial_impact
from .ltr import apply_ltr
from .news_service import REFRESH_STATUS, all_events, is_noise
from .periods import counts as period_counts, in_window, now_utc, utc_now
from .portfolio_overview import OPPORTUNITY_IMPACTS, RISK_IMPACTS, company_signal, portfolio_overview
from .ranking import DIVERSITY_MAX_GAP, diversify, rank_events, relevance_order
from .risk import assess as assess_risk
from .taxonomy import FACTORS, ROLE_LENSES
from .tokenizer import _tokens
from .triage_store import importance_for

WEAK_RELEVANCE = 20    # ниже — слабая связь с профилем компании: в ленту не попадает
STRONG_RELEVANCE = 45  # «касается компании»: в счётчиках, дайджесте, сводке по портфелю

FEED_EVENT_FIELDS = ("id", "title", "summary", "source_tag", "link", "published", "kind", "is_synthetic", "category",
                     "factors", "sectors", "importance", "numbers", "also_reported_by", "effective_dates", "triage")
PORTFOLIO_EVENT_FIELDS = ("id", "title", "summary", "source_tag", "link", "published", "is_synthetic", "factors", "also_reported_by")


_STORY_STOPWORDS = frozenset({
    "россии", "россия", "российск", "россиян", "бизнес", "компан", "рынок", "рынка", "рынке",
    "рублей", "рубля", "году", "года", "может", "могут", "стало", "после", "также",
    "через", "более", "менее", "около", "между", "новых", "новые", "новый", "новая",
    "сообщил", "заявил", "назвал", "оценил", "рассказал", "объяснил", "предупред",
    "товаров", "товары", "товар", "услуг", "услуги", "услуга", "выбор", "выборе",
    "число", "проблем", "уровн", "уровне", "уровень", "главн", "главное", "итог", "итогам",
    "прогноз", "данны", "данных", "оценк", "мнение", "решен", "принял", "обсуд", "обсудит",
})
_STORY_ANCHORS = (
    "ключев", "цб", "набиуллин", "юан", "доллар", "евро", "ндс", "пошлин", "утильсбор",
    "нефт", "газ", "ипотек", "санкц", "инфляц", "офз", "тариф", "логист",
    "зарплат", "кадр", "топлив", "бензин", "металл", "сталь", "зерн", "импорт", "экспорт",
)
_FOREIGN_ENTITIES = (
    "турц", "турецк", "фрс", "сша", "америк", "ецб", "еврозон", "евросоюз",
    "великобрит", "британи", "япон", "кита", "кнр", "инди", "казахстан", "беларус",
)
_CBR_RATE_MARKERS = ("ключев", "набиуллин", "совета директор", "денежно-кредит", "ставк")
_CBR_DECISION = re.compile(
    r"(?:решени\w* (?:сохранить|снизить|повысить)|сохранил\w*|снизил\w*|повысил\w*|оставил\w*)"
    r"\s+ключев\w* ставк", re.IGNORECASE,
)


def _story_tokens(title: str) -> set[str]:
    return {
        t for t in _tokens(title or "", expand=False)
        if len(t) >= 3 and t.isalpha() and t not in _STORY_STOPWORDS
    }


def _story_anchors(title: str) -> set[str]:
    low = (title or "").lower()
    return {a for a in _STORY_ANCHORS if a in low}


def _foreign_tags(title: str) -> set[str]:
    low = (title or "").lower()
    return {f for f in _FOREIGN_ENTITIES if f in low}


def _is_cbr_rate_story(title: str, factors: set[str]) -> bool:
    low = (title or "").lower()
    if _foreign_tags(low):
        return False
    has_cbr = "цб" in low or "банка россии" in low or "банк россии" in low or "набиуллин" in low
    return has_cbr and ("key_rate" in factors or any(m in low for m in _CBR_RATE_MARKERS))


def _event_factors(item: dict) -> set[str]:
    ev = item.get("event") or {}
    return {f["factor"] for f in (ev.get("factors") or []) if f.get("factor")}


def _primary_factor(item: dict) -> Optional[str]:
    ev = item.get("event") or {}
    fs = ev.get("factors") or []
    return fs[0]["factor"] if fs else None


def collapse_living_stories(selected: list[dict], max_timeline: int = 5) -> tuple[list[dict], int]:
    """Склеивает развивающиеся новости по одному сюжету в «Живой сюжет» с хронологией обновлений.

    Правила:
    - демо-события не смешиваются с реальными новостями;
    - зарубежные события (ЦБ Турции, ФРС, ЕЦБ) не клеятся к российским;
    - для склейки требуется строгая смысловая близость (не случайное совпадение 1-2 общих слов);
    - почти идентичные пересказы одного и того же факта внутри сюжета схлопываются, чтобы не дублировать ленту.
    """
    if len(selected) < 2:
        return selected, 0

    meta = []
    for x in selected:
        ev = x.get("event") or {}
        title = ev.get("title") or ""
        fset = _event_factors(x)
        meta.append((
            _primary_factor(x),
            fset,
            _story_tokens(title),
            _story_anchors(title),
            _foreign_tags(title),
            bool(ev.get("is_synthetic")),
            _is_cbr_rate_story(title, fset),
            parse_date(ev.get("published")),
        ))

    used = [False] * len(selected)
    out: list[dict] = []
    merged_count = 0

    for i, head in enumerate(selected):
        if used[i]:
            continue
        used[i] = True
        f_i, _, tok_i, anc_i, for_i, syn_i, cbr_i, date_i = meta[i]
        group = [(i, head)]
        if date_i and (f_i or cbr_i) and head["relevance"] >= WEAK_RELEVANCE:
            for j in range(i + 1, len(selected)):
                if used[j]:
                    continue
                f_j, fset_j, tok_j, anc_j, for_j, syn_j, cbr_j, date_j = meta[j]
                if (not date_j or abs((date_i - date_j).total_seconds()) > WINDOW_H * 3600
                        or selected[j]["relevance"] < WEAK_RELEVANCE):
                    continue
                # 1. Никогда не смешиваем демо-сценарии и реальные новости
                if syn_i != syn_j:
                    continue
                # 2. Не клеим зарубежный сюжет (Турция/США/Китай) к российскому
                if for_i != for_j:
                    continue

                inter = tok_i & tok_j
                union = tok_i | tok_j
                jacc = (len(inter) / len(union)) if union else 0.0
                shared_anc = anc_i & anc_j

                same_story = False
                if cbr_i and cbr_j:
                    # Единый сюжет вокруг заседания/ставки ЦБ РФ (решение + Набиуллина + пресс-конференция + реакции)
                    same_story = True
                elif f_i and (f_j == f_i or (f_i in fset_j)):
                    # Строгое совпадение: либо высокий Jaccard, либо общий якорь + минимум 2 значимых общих слова
                    if len(inter) >= 2 and jacc >= 0.25:
                        same_story = True
                    elif shared_anc and len(inter) >= 2:
                        same_story = True

                if same_story:
                    other_event = selected[j]["event"]
                    different_decisions = cbr_i and cbr_j and all(
                        _CBR_DECISION.search(item.get("title", "")) for item in (head["event"], other_event)
                    )
                    if (not (cbr_i and cbr_j) or different_decisions) and facts_conflict(head["event"], other_event):
                        continue
                    used[j] = True
                    group.append((j, selected[j]))

        if len(group) > 1:
            merged_count += len(group) - 1
            if cbr_i:
                lead_index, head = next(
                    ((idx, item) for idx, item in group
                     if str(item["event"].get("source") or "").startswith("cbr")
                     and _CBR_DECISION.search(item["event"].get("title", ""))
                     and bool(item.get("priority_risk")) == bool(head.get("priority_risk"))),
                    (i, head),
                )
                tok_i = meta[lead_index][2]
            ordered = sorted(
                group,
                key=lambda pair: str((pair[1].get("event") or {}).get("published") or ""),
                reverse=True,
            )

            # Убираем почти идентичные пересказы одного и того же факта внутри таймлайна
            distinct: list[dict] = []
            seen: list[tuple[set[str], dict]] = [(tok_i, head["event"])]
            head_id = head["event"]["id"]
            for idx_item, it in ordered:
                it_toks = meta[idx_item][2]
                is_near_dup = False
                if it["event"]["id"] != head_id:
                    for prev_toks, prev_event in seen:
                        u = it_toks | prev_toks
                        if u and (len(it_toks & prev_toks) / len(u)) >= 0.55 and not facts_conflict(it["event"], prev_event):
                            is_near_dup = True
                            break
                if not is_near_dup:
                    distinct.append(it)
                    if it["event"]["id"] != head_id:
                        seen.append((it_toks, it["event"]))

            other = [it for it in distinct if it["event"]["id"] != head_id]
            if other:
                # Оставляем до max_timeline самых свежих этапов сюжета
                shown_updates = distinct[:max_timeline]
                if not any(it["event"]["id"] == other[0]["event"]["id"] for it in shown_updates):
                    shown_updates = [other[0], *shown_updates[: max_timeline - 1]]

                newest = distinct[0]["event"]
                lead_other = other[0]["event"]
                factor_key = "key_rate" if cbr_i else f_i
                factor_label = (FACTORS.get(factor_key) or {}).get("short") or factor_key or "Сюжет"
                delta_txt = (
                    f"Новое по теме «{factor_label}»: {lead_other.get('title', '')[:110]}"
                    if str(lead_other.get("published") or "") >= str(head["event"].get("published") or "")
                    else f"Ранее по теме «{factor_label}»: {lead_other.get('title', '')[:110]}"
                )
                head = {
                    **head,
                    "story": {
                        "topic": factor_label,
                        "count": len(distinct),
                        "latest_at": newest.get("published"),
                        "delta": delta_txt,
                        "updates": [
                            {
                                "id": it["event"]["id"],
                                "title": it["event"]["title"],
                                "published": it["event"].get("published"),
                                "source_tag": it["event"].get("source_tag"),
                                "relevance": it["relevance"],
                                "impact": it["impact"],
                            }
                            for it in shown_updates
                        ],
                    },
                }
        out.append(head)
    return out, merged_count


def company_feed(
    company_id: str,
    role: str,
    period: str,
    limit: int = 20,
    demo: bool = True,
    *,
    include_weak: bool = False,
    weak_limit: int = 40,
    feedback_prefs: Optional[dict] = None,
    collapse_stories: bool = True,
    use_reranker: Optional[bool] = None,
    use_ltr: bool = True,
    defer_llm: bool = False,
    timings: dict[str, float] | None = None,
) -> dict:
    """Лента компании за период: серверный финальный отбор (порог WEAK_RELEVANCE, скрытия, обратная связь),
    группировка «Живых сюжетов», события по убыванию значимости, индикатор риска, сводные счётчики.

    Слабый фон (< WEAK_RELEVANCE) никогда не занимает лимит основной ленты: при include_weak
    он возвращается отдельным списком weak_items (топ-weak_limit по значимости). Иначе в месячном
    окне с 80+ значимыми слабые события вытеснялись из выдачи, и «полная лента» их не показывала."""
    measurements = timings if timings is not None else {}

    def mark(name, start):
        end = time.perf_counter()
        measurements[name] = (end - start) * 1000
        return end

    phase = time.perf_counter()
    ctx = build_context(company_id, role=role)
    phase = mark("context", phase)
    all_ev = all_events(include_demo=demo)
    now = now_utc()
    events = in_window(all_ev, period, now)
    phase = mark("news", phase)
    ranked_all = rank_events(ctx, events, now=now if period != "all" else None, feedback_prefs=feedback_prefs,
                             diverse=False)

    # Серверный финальный отбор: отсекаем скрытые события и слабый фон (< WEAK_RELEVANCE) на бэкенде,
    # а не только в браузере, чтобы API, сводки и интерфейс видели единую выборку.
    hidden_ids = set((feedback_prefs or {}).get("hidden_events") or ())
    filtered_hidden = 0
    filtered_weak = 0
    selected: list[dict] = []
    weak_selected: list[dict] = []
    for x in ranked_all:
        if x["event"]["id"] in hidden_ids:
            filtered_hidden += 1
            continue
        if x["relevance"] < WEAK_RELEVANCE:
            # Слабый фон не делит лимит с основной лентой: при include_weak он копится
            # в отдельный список и возвращается полем weak_items.
            if not include_weak:
                filtered_weak += 1
            else:
                weak_selected.append(x)
            continue
        signal = business_signal(ctx, x, now.date())
        if signal:
            x["business_signal"] = signal
            x["priority_risk"] = (
                x["relevance"] >= STRONG_RELEVANCE
                and x["impact"] in {"risk", "mixed"}
                and signal["impact"] == "risk"
                and signal["applicability"] == "confirmed"
            )
        selected.append(x)

    selected.sort(key=lambda item: not item.get("priority_risk"))
    stories_merged = 0
    if collapse_stories:
        selected, stories_merged = collapse_living_stories(selected)
        selected.sort(key=relevance_order)

    # Этап 3: Listwise LLM-реранкер (топ-15 -> топ-5) при QLEAP_RERANKER=1 или явном use_reranker=True
    phase = mark("rank", phase)
    stage3_reranked = False
    rerank_pending = False

    def defer_rerank(key, work):
        nonlocal rerank_pending
        from ..agent.feed_work import submit
        rerank_pending = submit("rerank", key, work)

    if selected:
        from ..agent.reranker import rerank_candidates, reranker_enabled
        if use_reranker is True or (use_reranker is None and reranker_enabled()):
            selected = rerank_candidates(ctx, selected, defer=defer_rerank if defer_llm else None)
            stage3_reranked = any("reranker_grade" in x for x in selected[:15])
            if stage3_reranked:
                still_strong: list[dict] = []
                for x in selected:
                    if x["relevance"] < WEAK_RELEVANCE:
                        if include_weak:
                            weak_selected.append(x)
                        else:
                            filtered_weak += 1
                    else:
                        still_strong.append(x)
                selected = still_strong

    phase = mark("rerank", phase)

    # Этап 4: Pairwise LTR-калибровка (если обучена модель в RUNTIME_DIR/ltr_model.json)
    stage4_ltr = False
    if use_ltr and selected:
        selected = apply_ltr(selected)
        stage4_ltr = any("ltr_score" in x for x in selected[:5])

    priority_risks = sorted((item for item in selected if item.get("priority_risk")), key=priority_risk_order)
    other_events = diversify([item for item in selected if not item.get("priority_risk")])
    selected = priority_risks + other_events
    for i, item in enumerate(selected, 1):
        item["rank"] = i

    # Чекпоинт жюри: бизнес-инсайт в заголовке карточки (LLM, топ-15; без ключа —
    # детерминированная склейка полей ядра). Подробности — на странице разбора.
    phase = mark("order", phase)
    headlines_pending = False
    if selected:
        from ..agent.headline import apply_headlines
        selected, headlines_pending = apply_headlines(ctx, selected, background=defer_llm)
    phase = mark("headlines", phase)

    src = Counter(x["event"].get("source_tag") or "—" for x in selected)
    top = selected[:limit]
    today = utc_now().date()
    for item in top:
        if item["impact"] in RISK_IMPACTS:
            item["risk_explanation"] = risk_explanation(item, item.get("business_signal"), today)
    weak_top = weak_selected[:weak_limit]
    impacts = Counter(x["impact"] for x in top[:10] if x["relevance"] >= STRONG_RELEVANCE)
    reranked_by_id = {x["event"]["id"]: x for x in (*selected, *weak_selected) if "reranker_grade" in x}
    risk_pool = [
        reranked_by_id.get(x["event"]["id"], x)
        for x in ranked_all
        if x["event"]["id"] not in hidden_ids
    ]
    out = {
        "company": ctx["company"],
        "role": role,
        "role_label": ROLE_LENSES[role]["label"],
        "exposures": ctx["exposures"][:8],
        "period": period,
        "period_counts": period_counts(all_ev, now),
        "sources": [{"name": k, "count": v} for k, v in src.most_common(12)],
        "risk": assess_risk(risk_pool, period, events, now),
        "refresh": REFRESH_STATUS,
        "selection": {
            "server_side": True,
            "min_relevance": WEAK_RELEVANCE,
            "filtered_weak": filtered_weak,
            "filtered_hidden": filtered_hidden,
            "weak_total": len(weak_selected),
            "weak_returned": len(weak_top),
            "stories_merged": stories_merged,
            "stage3_reranked": stage3_reranked,
            "stage4_ltr": stage4_ltr,
            "headlines_pending": headlines_pending,
            "rerank_pending": rerank_pending,
            "feedback_samples": int((feedback_prefs or {}).get("samples") or 0),
        },
        "summary": {
            "total_events": len(events),
            "weak": sum(1 for x in risk_pool if x["relevance"] < WEAK_RELEVANCE),
            "merged_duplicates": sum(1 for e in events if e.get("duplicate_of")),
            "stories_merged": stories_merged,
            "relevant": sum(1 for x in selected if x["relevance"] >= STRONG_RELEVANCE),
            "risks": impacts.get("risk", 0),
            "opportunities": impacts.get("opportunity", 0),
            "mixed": impacts.get("mixed", 0),
        },
        "items": [{**{k: v for k, v in x.items() if k != "event"},
                   "event": {k: x["event"].get(k) for k in FEED_EVENT_FIELDS},
                   "financial_impact": evaluate_event_financial_impact(ctx, x["event"], scored=x),
                   "model_importance": _model_importance(company_id, x["event"]["id"])} for x in top],
        "weak_items": [{**{k: v for k, v in x.items() if k != "event"},
                        "event": {k: x["event"].get(k) for k in FEED_EVENT_FIELDS}} for x in weak_top],
    }

    mark("prepare", phase)
    return out


def _model_importance(company_id: str, event_id: str) -> Optional[dict]:
    """Важность от модели (agent/triage.py), если уже посчитана и прошла проверку."""
    r = importance_for(company_id, event_id)
    return r if r and not r.get("rejected") else None


_PF_CACHE_MAX = 16
_PF_CACHE: OrderedDict[tuple, tuple] = OrderedDict()
_PF_CACHE_LOCK = threading.Lock()


def invalidate_portfolio_cache(company_id: str | None = None) -> None:
    with _PF_CACHE_LOCK:
        if company_id is None:
            _PF_CACHE.clear()
        else:
            for key in list(_PF_CACHE):
                if company_id in key[4]:
                    _PF_CACHE.pop(key)


def portfolio_feed(
    login: str, companies: list[dict], role: str, period: str, demo: bool = True, limit: int = 40,
    *, feedback_by_company: Optional[dict[str, dict]] = None,
) -> dict:
    """Сводка считается до ограничения списка событий."""
    snapshot, _ = _portfolio_snapshot(login, companies, role, period, demo, feedback_by_company)
    return {**snapshot, "items": snapshot["items"][:limit]}


def _portfolio_snapshot(
    login: str, companies: list[dict], role: str, period: str, demo: bool,
    feedback_by_company: Optional[dict[str, dict]],
) -> tuple[dict, dict[str, list[dict]]]:
    window_events = in_window(all_events(include_demo=demo), period, now := now_utc())
    event_by_id = {}
    for event in window_events:
        if not event.get("duplicate_of"):
            event_by_id.setdefault(event["id"], event)
    events = list(event_by_id.values())
    today = utc_now().date()
    feedback_by_company = feedback_by_company or {}
    feedback_key = tuple(
        (uid, frozenset(prefs.get("event_multipliers", {}).items()),
         frozenset(prefs.get("factor_multipliers", {}).items()))
        for uid, prefs in feedback_by_company.items()
    )
    # 7 компаний × ранжирование ≈ 1,5 с: результат кешируем до обновления новостей (и не дольше 5 минут)
    ckey = (login, role, period, demo, tuple(c["id"] for c in companies), feedback_key, today,
            len(events), max((e.get("id") or "" for e in events), default=""))
    with _PF_CACHE_LOCK:
        hit = _PF_CACHE.get(ckey)
        if hit and time.time() - hit[0] < 300:
            _PF_CACHE.move_to_end(ckey)
            return {**hit[1], "cached": True}, hit[2]
    by_event: dict[str, dict] = {}
    ranked_by_company = {}
    signal_details = {}
    summary = []
    for c in companies:
        cid = c["id"]
        ctx = build_context(cid, role=role)
        ranked = rank_events(ctx, events, now=now if period != "all" else None,
                             feedback_prefs=feedback_by_company.get(cid))
        rel = [x for x in ranked if x["relevance"] >= WEAK_RELEVANCE]
        ranked_by_company[cid] = rel
        r = assess_risk(ranked, period, events, now)
        profile = ctx["company"]
        label = c.get("demo_label") or c.get("okved") or profile.get("okved") or cid
        summary.append({"id": cid, "label": label, "role": role,
                        "section": profile.get("section"), "section_name": profile.get("section_name"),
                        "events": len(rel), "risks": r["attention"]["risk"],
                        "opportunities": r["attention"]["opportunity"], "risk": r})
        for x in rel:
            ev = x["event"]
            g = by_event.setdefault(ev["id"], {"event": {k: ev.get(k) for k in PORTFOLIO_EVENT_FIELDS}, "companies": []})
            reason = next((r["text"] for r in x["reasons"] if r["type"] != "feedback"), None)
            if x["relevance"] >= STRONG_RELEVANCE:
                for effect, accepted in (("opportunity", OPPORTUNITY_IMPACTS), ("risk", RISK_IMPACTS)):
                    if x["impact"] in accepted:
                        detail = company_signal(ctx, x, today, effect)
                        signal_details[cid, ev["id"], effect] = detail
                        reason = detail["basis"] or reason
            g["companies"].append({"id": cid, "label": label, "role": role,
                                   "relevance": x["relevance"], "relevance_tier": x["relevance_tier"],
                                   "feedback_factor": x["score_breakdown"]["feedback_factor"],
                                   "impact": x["impact"], "why": reason,
                                   "financial_impact": evaluate_event_financial_impact(ctx, ev, scored=x)})
    items = []
    for g in by_event.values():
        cs = sorted(g["companies"], key=lambda z: (-z["relevance"], -z["feedback_factor"]))
        strong = [z for z in cs if z["relevance"] >= STRONG_RELEVANCE]
        sharp = [z for z in cs if z["relevance"] >= 60]
        worst = next((z["impact"] for z in cs if z["impact"] in ("risk", "mixed")), cs[0]["impact"])
        top_fi = next((z.get("financial_impact") for z in cs if (z.get("financial_impact") or {}).get("mode") == "quantified"), cs[0].get("financial_impact"))
        items.append({**g, "companies": cs, "relevance": cs[0]["relevance"], "impact": worst,
                      "relevance_tier": cs[0]["relevance_tier"], "financial_impact": top_fi,
                      "strong": len(strong), "rank": cs[0]["relevance"] + 4 * max(0, len(sharp) - 1)})
    def portfolio_order(item: dict) -> tuple:
        relevance = item["relevance"]
        adjustment = relevance * (item["companies"][0]["feedback_factor"] - 1)
        half_gap = DIVERSITY_MAX_GAP / 2
        priority = relevance + max(-half_gap, min(half_gap, adjustment))
        return -priority, -relevance, -item["rank"]

    # Оценки меняют порядок сопоставимых карточек, сохраняя уровни релевантности.
    items.sort(key=portfolio_order)
    # индикатор по портфелю: худшая компания задаёт уровень, как в светофоре риска
    worst = max(summary, key=lambda z: z["risk"]["index"])["risk"] if summary else None
    overview = portfolio_overview(
        items, summary, bool(items) or any(not is_noise(e) for e in events),
        today, STRONG_RELEVANCE, signal_details,
    )
    out = {"period": period, "companies": summary, "total": len(items), "risk": worst,
           "risk_count": sum(z["impact"] in RISK_IMPACTS for z in items),
           "multi": sum(1 for z in items if z["strong"] >= 2), "items": items, **overview}
    if all(c["risk"]["calibrated"] for c in summary):  # пока шкала риска калибруется — не кешируем
        with _PF_CACHE_LOCK:
            _PF_CACHE[ckey] = (time.time(), out, ranked_by_company)
            _PF_CACHE.move_to_end(ckey)
            while len(_PF_CACHE) > _PF_CACHE_MAX:
                _PF_CACHE.popitem(last=False)
    return out, ranked_by_company


def _estimate_factor_rub_m(ctx: dict, factor: str) -> float:
    """Прозрачная эвристика годовой чувствительности прибыли (млн ₽) по фактору на базе профиля компании (или доли в группе)."""
    comp = ctx.get("company") or {}
    rev = float(comp.get("effective_revenue") or comp.get("revenue") or 0.0)
    if rev <= 0:
        return 0.0
    flags = comp.get("profile_flags") or {}
    products = " ".join(comp.get("products") or []).lower()
    has_credit = bool(flags.get("has_credit")) or any(k in products for k in ("кредит", "лизинг", "овердрафт", "гарант"))
    has_fts = bool(flags.get("has_fts")) or bool(comp.get("fts_countries"))
    if factor in ("key_rate", "bond_market"):
        return round((rev * (0.15 if has_credit else 0.06) * 0.01) / 1e6, 1)
    if factor in ("fx_rub", "fx_cny", "import_costs", "sanctions"):
        return round((rev * (0.20 if has_fts else 0.05) * 0.10) / 1e6, 1)
    if factor in ("consumer_demand", "macro_growth", "inflation"):
        return round((rev * 0.05 * 0.10) / 1e6, 1)
    return round((rev * 0.02 * 0.10) / 1e6, 1)


def portfolio_matrix(
    login: str,
    companies: list[dict],
    role: str,
    period: str,
    demo: bool = True,
    max_events: int = 8,
    max_factors: int = 7,
    *,
    feedback_by_company: Optional[dict[str, dict]] = None,
) -> dict:
    """
    Матрица рисков холдинга (AlphaSense Generative Grid / Hebbia Matrix style):
      1. Companies × Top Events (релевантность, тип влияния, причина, оценка ₽)
      2. Companies × Macro Factors (экспозиция, число рисков/возможностей, оценка ₽ под риском)
    """
    pf, ranked_by_company = _portfolio_snapshot(login, companies, role, period, demo, feedback_by_company)
    top_events_raw = pf["items"][:max_events]
    matrix_event_ids = {x["event"]["id"] for x in top_events_raw}

    factor_heat: Counter = Counter()
    matches_by_company = {}
    contexts = {}
    for cid, ranked in ranked_by_company.items():
        contexts[cid] = build_context(cid, role=role)
        matches = matches_by_company[cid] = {}
        for hit in ranked:
            for reason in hit["reasons"]:
                factor = reason.get("factor")
                if reason.get("type") != "factor" or factor not in FACTORS:
                    continue
                matches.setdefault(factor, []).append((hit, reason))
                factor_heat[factor] += hit["relevance"] * (2 if reason.get("impact") in RISK_IMPACTS else 1)
    top_factors = [factor for factor, _ in factor_heat.most_common(max_factors)]

    factor_cells: dict[str, dict[str, dict]] = {}
    company_rows: list[dict] = []
    for c in pf["companies"]:
        cid = c["id"]
        ctx = contexts[cid]
        exp_map = {e["factor"]: e for e in ctx.get("exposures", [])}
        f_row: dict[str, dict] = {}
        total_at_risk = 0.0
        for fcode in top_factors:
            exp = exp_map.get(fcode)
            matching = matches_by_company[cid].get(fcode, [])
            risk_n = sum(reason.get("impact") in RISK_IMPACTS for _, reason in matching)
            opp_n = sum(reason.get("impact") in OPPORTUNITY_IMPACTS for _, reason in matching)
            top_hit, top_reason = max(
                matching, key=lambda pair: (pair[1].get("impact") in RISK_IMPACTS | OPPORTUNITY_IMPACTS, pair[0]["relevance"]),
                default=({}, {}),
            )
            top_event = top_hit.get("event") or {}
            if top_event:
                matrix_event_ids.add(top_event["id"])
            impact = (
                "mixed" if risk_n and opp_n else
                "risk" if risk_n else
                "opportunity" if opp_n else
                "watch" if matching else "none"
            )
            est_rub = _estimate_factor_rub_m(ctx, fcode) if risk_n > 0 else 0.0
            total_at_risk += est_rub
            f_row[fcode] = {
                "weight": round(float(exp["weight"]), 2) if exp else 0.0,
                "risk_events": risk_n,
                "opp_events": opp_n,
                "total_events": len(matching),
                "max_relevance": max((x["relevance"] for x, _ in matching), default=0),
                "impact": impact,
                "est_rub_m": est_rub,
                "top_event_id": top_event.get("id"),
                "top_event_title": top_event.get("title"),
                "why": top_reason.get("text"),
            }
        factor_cells[cid] = f_row

        company_rows.append(
            {
                "id": cid,
                "label": c["label"],
                "revenue_fmt": ctx["company"].get("revenue_fmt", "—"),
                "risk_level": c["risk"]["level"],
                "risk_index": c["risk"]["index"],
                "risks_count": c["risks"],
                "total_at_risk_rub_m": round(total_at_risk, 1),
            }
        )

    event_cells = {}
    for cid, ranked in ranked_by_company.items():
        cells = event_cells[cid] = {}
        for hit in ranked:
            eid = hit["event"]["id"]
            if eid not in matrix_event_ids:
                continue
            lead_factor = next((r.get("factor") for r in hit["reasons"] if r.get("type") == "factor"), None)
            cells[eid] = {
                "relevance": hit["relevance"],
                "impact": hit["impact"],
                "why": hit["why"],
                "est_rub_m": _estimate_factor_rub_m(contexts[cid], lead_factor)
                if lead_factor and hit["impact"] in RISK_IMPACTS else 0.0,
            }

    return {
        "period": period,
        "status": pf["status"],
        "companies": company_rows,
        "events": [
            {
                "id": x["event"]["id"],
                "title": x["event"]["title"],
                "impact": x["impact"],
                "relevance": x["relevance"],
                "strong": x["strong"],
                "source_tag": x["event"].get("source_tag"),
                "published": x["event"].get("published"),
            }
            for x in top_events_raw
        ],
        "event_cells": event_cells,
        "factors": [
            {
                "factor": f,
                "short": FACTORS[f]["short"],
                "label": FACTORS[f]["label"],
                "events_count": sum(
                    1
                    for cid in factor_cells
                    if factor_cells[cid].get(f, {}).get("total_events", 0) > 0
                ),
                "total_at_risk_rub_m": round(
                    sum(factor_cells[cid].get(f, {}).get("est_rub_m", 0.0) for cid in factor_cells), 1
                ),
            }
            for f in top_factors
        ],
        "factor_cells": factor_cells,
    }


def sources_report() -> dict:
    """Источники живого потока: уровень доверия, итог последнего опроса, сколько новостей пришло,
    сколько попало в ленту, сколько склеено как повторы и сколько ушло в шум."""
    from ..news.rss_parser import RSS_FEEDS, feed_enabled, load_feed_health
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
                      "last_success_at": h.get("last_success_at"), "latest_published": h.get("latest_published"),
                      "fallback": h.get("fallback", False),
                      "received": h.get("received"), "offtopic": h.get("offtopic"),
                      "events": live.get(sid, 0), "merged": dup.get(sid, 0), "noise": noise.get(sid, 0)})
    market = [e for e in events if e.get("kind") == "market"]
    demo = [e for e in all_events(include_demo=True) if e.get("is_synthetic")]
    return {"refresh": REFRESH_STATUS, "items": items, "market_events": len(market), "demo_events": len(demo),
            "live_events": sum(live.values()), "merged": sum(dup.values()), "noise": sum(noise.values())}

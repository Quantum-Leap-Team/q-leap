"""
Офлайн-оценка качества Q-Leap: персонализация, ранжирование, AI-агент.

  python scripts/eval_quality.py            # без LLM (детерминированный аналитик)
  python scripts/eval_quality.py --llm      # с LLM (нужен ALPHA_API_KEY), тратит бюджет
  python scripts/eval_quality.py --companies 8 --events 2

Метрики:
  personalization.top5_overlap  — средняя доля совпадения топ-5 ленты у разных компаний
                                  (меньше = сильнее персонализация)
  personalization.role_overlap  — совпадение топ-5 у CFO и CEO одной компании
  ranking.hit@3                 — доля «золотых» пар (тип компании → событие), где событие в топ-3
  agent.*                       — полнота 6 блоков, доля подтверждённых утверждений, наличие позиции банка,
                                  самокоррекции, время и стоимость

Отчёт: data/runtime/eval_report.md и eval_report.json
"""

from __future__ import annotations

import argparse
import json
import math
import os
import statistics
import sys
import time
from datetime import datetime
from itertools import combinations
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

GOLDEN = [
    ("Фарм-дистрибуция", ("46.46",), "лекарствен"),
    ("Девелопмент", ("41",), "ипотеки"),
    ("Импорт из Китая", "FTS:КИТАЙ", "юаня"),
    ("Металлургия", ("24",), "стальной прокат"),
    ("Грузоперевозки", ("49",), "РЖД"),
    ("Розница", ("47",), "Розничные продажи"),
    ("Автоперевозки/лизинг техники", ("49.4", "77.3"), "утильсбор"),
]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--llm", action="store_true", help="использовать LLM (тратит бюджет)")
    ap.add_argument("--companies", type=int, default=6)
    ap.add_argument("--events", type=int, default=2)
    args = ap.parse_args()
    if not args.llm:
        os.environ["QLEAP_OFFLINE"] = "1"

    from backend.src.agent.insight_agent import InsightAgent
    from backend.src.agent.llm import AgentLLM
    from backend.src.core.context import build_context
    from backend.src.core.data import RUNTIME_DIR, get_store
    from backend.src.core.feed import brief_signals
    from backend.src.core.news_service import all_events
    from backend.src.core.periods import now_utc
    from backend.src.core.ranking import rank_events

    df = get_store().profiles
    events = all_events()
    pool = df[df["is_large_business"]] if df["is_large_business"].sum() >= args.companies else df
    # при равной выручке группы — по ID: выборка одна и та же на любой машине (порядок равных у sort_values не задан)
    pool = pool.assign(_uid=pool.index).sort_values(["group_revenue", "_uid"], ascending=[False, True], kind="mergesort")
    # Разнообразие: не более одной компании на 2-значный ОКВЭД и на группу (компании одной группы видят общие события).
    picked, seen, groups = [], set(), set()
    for uid, code, grp in zip(pool.index, pool["MAINOKVED_CODE"].astype(str), pool["GROUP_ID"]):
        if code[:2] in seen or (grp == grp and grp in groups):  # grp == grp — не NaN
            continue
        seen.add(code[:2])
        if grp == grp:
            groups.add(grp)
        picked.append(uid)
        if len(picked) >= args.companies:
            break

    # --- персонализация, разнообразие (Diversity), покрытие (Coverage), свежесть (Freshness)
    ranked_feeds = {u: rank_events(build_context(u, role="cfo"), events)[:5] for u in picked}
    feeds = {u: [x["event"]["id"] for x in ranked_feeds[u]] for u in picked}
    overlaps = [len(set(feeds[a]) & set(feeds[b])) / 5 for a, b in combinations(picked, 2)]
    role_ov = []
    for u in picked:
        ceo = [x["event"]["id"] for x in rank_events(build_context(u, role="ceo"), events)[:5]]
        role_ov.append(len(set(ceo) & set(feeds[u])) / 5)

    diversities = []
    for u in picked:
        top5 = ranked_feeds[u]
        if not top5:
            continue
        primary_factors = {
            (x["event"].get("factors") or [{}])[0].get("id") or x["event"]["id"]
            for x in top5
        }
        diversities.append(len(primary_factors) / len(top5))

    total_slots = sum(len(v) for v in feeds.values())
    unique_shown = len({eid for v in feeds.values() for eid in v})
    coverage = round(unique_shown / total_slots, 3) if total_slots else None

    def _parse_dt(val: str | None) -> datetime | None:
        if not val:
            return None
        try:
            return datetime.fromisoformat(str(val).replace("Z", "+00:00").split("+")[0][:19])
        except ValueError:
            return None

    all_dates = [d for d in (_parse_dt(e.get("published")) for e in events) if d is not None]
    anchor_dt = max(all_dates) if all_dates else None
    ages_days = []
    if anchor_dt:
        for top5 in ranked_feeds.values():
            for x in top5:
                dt = _parse_dt(x["event"].get("published"))
                if dt:
                    ages_days.append(max(0.0, (anchor_dt - dt).total_seconds() / 86400.0))
    freshness_days_median = round(statistics.median(ages_days), 2) if ages_days else None

    # --- ранжирование на «золотых» парах (Hit@3, Hit@5, MRR, NDCG@5)
    golden_rows = []
    for name, cond, needle in GOLDEN:
        if cond == "FTS:КИТАЙ":
            m = df[df["FTS_COUNTRY_NAME"].fillna("").str.contains("КИТАЙ")]
        else:
            m = df[df["MAINOKVED_CODE"].astype(str).str.startswith(cond)]
        if m.empty:
            golden_rows.append({"case": name, "status": "нет компании в данных"})
            continue
        uid = m.sort_values("REVENUE_COMPANY", ascending=False).index[0]
        ranked = rank_events(build_context(uid), events)
        pos = next((i + 1 for i, x in enumerate(ranked) if needle.lower() in x["event"]["title"].lower()), None)
        rr = round(1.0 / pos, 3) if pos else 0.0
        ndcg5 = round(1.0 / math.log2(pos + 1), 3) if (pos and pos <= 5) else 0.0
        brief = brief_signals(ranked, now_utc().date().isoformat())
        brief_rank = next((i for i, item in enumerate(brief, 1) if needle.lower() in item["event"]["title"].lower()), None)
        golden_rows.append({
            "case": name,
            "company": uid,
            "rank": pos,
            "hit@3": bool(pos and pos <= 3),
            "hit@5": bool(pos and pos <= 5),
            "rr": rr,
            "ndcg@5": ndcg5,
            "brief_rank": brief_rank,
        })
    evaluated = [r for r in golden_rows if "hit@3" in r]
    hit3 = sum(r["hit@3"] for r in evaluated) / len(evaluated) if evaluated else None
    hit5 = round(sum(r["hit@5"] for r in evaluated) / len(evaluated), 3) if evaluated else None
    mrr = round(sum(r["rr"] for r in evaluated) / len(evaluated), 3) if evaluated else None
    ndcg5_mean = round(sum(r["ndcg@5"] for r in evaluated) / len(evaluated), 3) if evaluated else None

    # --- агент
    runs = []
    for u in picked:
        for x in rank_events(build_context(u, role="cfo"), events)[: args.events]:
            t0 = time.time()
            res = InsightAgent(llm=AgentLLM(force_offline=not args.llm)).run(u, x["event"]["id"], role="cfo")
            # «что произошло»: факты или краткое содержание (факты-повторы заголовка отбрасываются)
            complete = all([res["what_happened"]["facts"] or res["what_happened"]["summary"], res["why_it_matters"],
                            res["consequences"]["risks"] or res["consequences"]["opportunities"],
                            res["actions"], res["evidence"]])
            runs.append({
                "company": u, "event": x["event"]["title"][:70], "mode": res["mode"],
                "complete": complete, "grounding": res["confidence"]["grounding_ratio"],
                "bank_view": res["bank_view"]["available"], "confidence": res["confidence"]["level"],
                "iterations": res["checks"]["iterations"],
                "issues": [i["code"] for i in res["checks"]["issues"]],
                "sec": round(time.time() - t0, 2), "cost": res["usage"]["cost_rub"],
            })

    mean = lambda xs: round(statistics.mean(xs), 3) if xs else None  # noqa: E731
    avg_latency = mean([r["sec"] for r in runs])
    report = {
        "companies": picked,
        "events_total": len(events),
        "personalization": {
            "top5_overlap": mean(overlaps),
            "role_overlap": mean(role_ov),
            "diversity": mean(diversities),
            "coverage": coverage,
            "freshness_days_median": freshness_days_median,
        },
        "ranking": {
            "hit@3": hit3,
            "hit@5": hit5,
            "mrr": mrr,
            "ndcg@5": ndcg5_mean,
            "brief_hit@3": round(sum(bool(r["brief_rank"] and r["brief_rank"] <= 3) for r in evaluated) / len(evaluated), 3) if evaluated else None,
            "brief_omitted_share": round(sum(r["brief_rank"] is None for r in evaluated) / len(evaluated), 3) if evaluated else None,
            "golden": golden_rows,
        },
        "agent": {
            "runs": len(runs),
            "completeness": mean([1.0 if r["complete"] else 0.0 for r in runs]),
            "grounding": mean([r["grounding"] for r in runs]),
            "bank_view_coverage": mean([1.0 if r["bank_view"] else 0.0 for r in runs]),
            "self_correction_rate": mean([1.0 if r["iterations"] > 1 else 0.0 for r in runs]),
            "latency_sec": avg_latency,
            "time_to_insight_sec": avg_latency,
            "cost_rub_total": round(sum(r["cost"] for r in runs), 3),
            "details": runs,
        },
    }
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
    (RUNTIME_DIR / "eval_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    lines = ["# Отчёт об оценке качества Q-Leap", "",
             f"Компаний: {len(picked)}, событий: {report['events_total']} "
             f"(ничего не отсеивается). Режим: {'LLM' if args.llm else 'без LLM'}.", "",
             "## Персонализация",
             f"- Среднее совпадение топ-5 ленты между компаниями (меньше — лучше): **{report['personalization']['top5_overlap']}**",
             f"- Совпадение топ-5 у CFO и CEO одной компании: **{report['personalization']['role_overlap']}**",
             f"- Разнообразие тем в топ-5 (Diversity, MMR): **{report['personalization']['diversity']}**",
             f"- Покрытие уникальных событий в топ-5 (Coverage): **{report['personalization']['coverage']}**",
             f"- Медианная свежесть топ-5 событий (Freshness): **{report['personalization']['freshness_days_median']} дн.**", "",
             f"## Ранжирование (Hit@3 = {round(hit3, 3) if hit3 is not None else '—'}, Hit@5 = {hit5}, MRR = {mrr}, NDCG@5 = {ndcg5_mean})",
             f"- Бриф, Hit@3 на золотых парах: **{report['ranking']['brief_hit@3']}**",
             f"- Доля золотых пар без сигнала в брифе: **{report['ranking']['brief_omitted_share']}**",
             "", "| Случай | Компания | Позиция | В топ-3 | NDCG@5 | Позиция в брифе |", "|---|---|---|---|---|---|"]
    for r in golden_rows:
        lines.append(f"| {r['case']} | {r.get('company', '—')} | {r.get('rank', r.get('status'))} | "
                     f"{'да' if r.get('hit@3') else 'нет' if 'hit@3' in r else '—'} | {r.get('ndcg@5', '—')} | "
                     f"{r.get('brief_rank') or '—'} |")
    a = report["agent"]
    lines += ["", "## Агент",
              f"- Полнота 6 блоков: **{a['completeness']}**", f"- Доля подтверждённых утверждений: **{a['grounding']}**",
              f"- Есть позиция банка: **{a['bank_view_coverage']}**", f"- Самокоррекций: **{a['self_correction_rate']}**",
              f"- Time-to-Insight (черновик), с: **{a['time_to_insight_sec']}**; стоимость всего: **{a['cost_rub_total']} ₽**", "",
              "| Компания | Событие | Режим | Уверенность | Замечания |", "|---|---|---|---|---|"]
    for r in runs:
        lines.append(f"| {r['company']} | {r['event']} | {r['mode']} | {r['confidence']} | {', '.join(r['issues']) or '—'} |")
    (RUNTIME_DIR / "eval_report.md").write_text("\n".join(lines), encoding="utf-8")
    print("\n".join(lines))
    return 0


if __name__ == "__main__":
    sys.exit(main())

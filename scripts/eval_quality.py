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
import os
import statistics
import sys
import time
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
    from backend.src.core.news_service import all_events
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

    # --- персонализация
    feeds = {u: [x["event"]["id"] for x in rank_events(build_context(u, role="cfo"), events)[:5]] for u in picked}
    overlaps = [len(set(feeds[a]) & set(feeds[b])) / 5 for a, b in combinations(picked, 2)]
    role_ov = []
    for u in picked:
        ceo = [x["event"]["id"] for x in rank_events(build_context(u, role="ceo"), events)[:5]]
        role_ov.append(len(set(ceo) & set(feeds[u])) / 5)

    # --- ранжирование на «золотых» парах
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
        golden_rows.append({"case": name, "company": uid, "rank": pos, "hit@3": bool(pos and pos <= 3)})
    evaluated = [r for r in golden_rows if "hit@3" in r]
    hit3 = sum(r["hit@3"] for r in evaluated) / len(evaluated) if evaluated else None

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
    report = {
        "companies": picked,
        "events_total": len(events),
        "personalization": {"top5_overlap": mean(overlaps), "role_overlap": mean(role_ov)},
        "ranking": {"hit@3": hit3, "golden": golden_rows},
        "agent": {
            "runs": len(runs),
            "completeness": mean([1.0 if r["complete"] else 0.0 for r in runs]),
            "grounding": mean([r["grounding"] for r in runs]),
            "bank_view_coverage": mean([1.0 if r["bank_view"] else 0.0 for r in runs]),
            "self_correction_rate": mean([1.0 if r["iterations"] > 1 else 0.0 for r in runs]),
            "latency_sec": mean([r["sec"] for r in runs]),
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
             f"- Среднее совпадение топ-5 ленты между компаниями: **{report['personalization']['top5_overlap']}**",
             f"- Совпадение топ-5 у CFO и CEO одной компании: **{report['personalization']['role_overlap']}**", "",
             f"## Ранжирование (hit@3 = {hit3})", "", "| Случай | Компания | Позиция | В топ-3 |", "|---|---|---|---|"]
    for r in golden_rows:
        lines.append(f"| {r['case']} | {r.get('company', '—')} | {r.get('rank', r.get('status'))} | "
                     f"{'да' if r.get('hit@3') else 'нет' if 'hit@3' in r else '—'} |")
    a = report["agent"]
    lines += ["", "## Агент",
              f"- Полнота 6 блоков: **{a['completeness']}**", f"- Доля подтверждённых утверждений: **{a['grounding']}**",
              f"- Есть позиция банка: **{a['bank_view_coverage']}**", f"- Самокоррекций: **{a['self_correction_rate']}**",
              f"- Время, с: **{a['latency_sec']}**; стоимость всего: **{a['cost_rub_total']} ₽**", "",
              "| Компания | Событие | Режим | Уверенность | Замечания |", "|---|---|---|---|---|"]
    for r in runs:
        lines.append(f"| {r['company']} | {r['event']} | {r['mode']} | {r['confidence']} | {', '.join(r['issues']) or '—'} |")
    (RUNTIME_DIR / "eval_report.md").write_text("\n".join(lines), encoding="utf-8")
    print("\n".join(lines))
    return 0


if __name__ == "__main__":
    sys.exit(main())

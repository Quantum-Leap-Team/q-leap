"""
Проверка качества для CI: сравнивает свежий отчёт scripts/eval_quality.py с базовой линией.

  python scripts/quality_gate.py                       # сравнить data/runtime/eval_report.json с data/eval/baseline.json
  python scripts/quality_gate.py --update-baseline     # записать текущие значения как новую базовую линию

Падает (код 1), если метрика ухудшилась больше чем на допуск (по умолчанию 0,05).
Итог пишется в $GITHUB_STEP_SUMMARY, если переменная задана (сводка прогона GitHub Actions).
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BASELINE = ROOT / "data" / "eval" / "baseline.json"
# метрика → (путь в отчёте, больше — лучше?, название)
METRICS = {
    "hit@3": (("ranking", "hit@3"), True, "Нужная новость в топ-3 ленты (golden-кейсы)"),
    "completeness": (("agent", "completeness"), True, "Разборы с полной структурой из 6 вопросов"),
    "grounding": (("agent", "grounding"), True, "Доля утверждений со ссылкой на источник"),
    "bank_view_coverage": (("agent", "bank_view_coverage"), True, "Разборы с позицией Альфа-Банка"),
    "top5_overlap": (("personalization", "top5_overlap"), False, "Совпадение топ-5 у разных компаний (меньше — лучше)"),
}


def read(report: dict, path: tuple) -> float | None:
    v = report
    for k in path:
        v = (v or {}).get(k)
    return None if v is None else float(v)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--report", default=str(Path(os.environ.get("QLEAP_RUNTIME_DIR", ROOT / "data" / "runtime")) / "eval_report.json"))
    ap.add_argument("--tolerance", type=float, default=0.05)
    ap.add_argument("--update-baseline", action="store_true")
    args = ap.parse_args()
    report = json.loads(Path(args.report).read_text(encoding="utf-8"))
    cur = {k: read(report, p) for k, (p, _, _) in METRICS.items()}
    if args.update_baseline:
        BASELINE.write_text(json.dumps(cur, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"Базовая линия обновлена: {BASELINE.relative_to(ROOT)}")
        return 0
    base = json.loads(BASELINE.read_text(encoding="utf-8"))
    rows, failed = [], []
    for k, (_, higher, title) in METRICS.items():
        b, c = base.get(k), cur.get(k)
        if b is None or c is None:
            rows.append(f"| {title} | {b} | {c} | — |")
            continue
        delta = c - b if higher else b - c  # положительное — улучшение
        ok = delta >= -args.tolerance
        if not ok:
            failed.append(title)
        rows.append(f"| {title} | {b:.3f} | {c:.3f} | {'✅' if ok else '❌'} {delta:+.3f} |")
    md = "\n".join(["## Проверка качества", "", f"Допуск ухудшения: {args.tolerance}", "",
                    "| Метрика | База | Сейчас | Итог |", "|---|---|---|---|", *rows, "",
                    "**Регрессия:** " + ", ".join(failed) if failed else "**Регрессий нет.**"])
    print(md)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write(md + "\n")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())

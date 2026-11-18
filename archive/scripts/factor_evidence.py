"""
Сверка списка факторов с аналитикой Альфа-Банка (ЦМИ).

Для каждого фактора из backend/src/core/taxonomy.py считает, в каких отчётах ЦМИ
он обсуждается, сколько фрагментов его упоминают, в скольких из них банк
формулирует собственную позицию («мы ожидаем», «наш прогноз»), и приводит
пример такой фразы. Факторы без опоры на актуальные отчёты помечаются как
«модель команды».

  python archive/scripts/factor_evidence.py
Результат: data/model/factor_evidence.json и archive/data/factor_evidence.md
"""

from __future__ import annotations

import json
import re
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from backend.src.core.research import VIEW_RE, get_research  # noqa: E402
from backend.src.core.taxonomy import FACTOR_PATTERNS, FACTORS  # noqa: E402

OUT = ROOT / "data" / "model"


def main() -> int:
    chunks = get_research().chunks
    stats = {f: {"reports": set(), "stale_only_reports": set(), "chunks": 0, "view_chunks": 0, "quotes": []}
             for f in FACTORS}
    patterns = defaultdict(list)
    for pat, f in FACTOR_PATTERNS:
        patterns[f].append(re.compile(pat, re.IGNORECASE))

    for c in chunks:
        for f, pats in patterns.items():
            if not any(p.search(c.text) for p in pats):
                continue
            s = stats[f]
            s["chunks"] += 1
            (s["stale_only_reports"] if c.stale else s["reports"]).add(c.title)
            if c.has_view:
                s["view_chunks"] += 1
                if len(s["quotes"]) < 2 and not c.stale:
                    for sent in re.split(r"(?<=[.!?])\s+", c.text):
                        if VIEW_RE.search(sent) and any(p.search(sent) for p in pats) and 40 < len(sent) < 300:
                            s["quotes"].append({"report": c.title, "date": c.date, "text": sent.strip()})
                            break

    rows = []
    for f, s in stats.items():
        fresh = len(s["reports"])
        if fresh >= 2 and s["view_chunks"] >= 2:
            basis = "cmi"
        elif fresh >= 1:
            basis = "cmi_partial"
        else:
            basis = "team"
        rows.append({
            "factor": f,
            "label": FACTORS[f]["label"],
            "basis": basis,
            "reports": sorted(s["reports"]),
            "stale_reports": sorted(s["stale_only_reports"] - s["reports"]),
            "chunks": s["chunks"],
            "bank_view_chunks": s["view_chunks"],
            "example_quotes": s["quotes"],
        })
    order = {"cmi": 0, "cmi_partial": 1, "team": 2}
    rows.sort(key=lambda r: (order[r["basis"]], -r["chunks"]))

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "factor_evidence.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")

    basis_ru = {"cmi": "Опора на ЦМИ", "cmi_partial": "Частично (1 отчёт или мало позиций банка)",
                "team": "Модель команды (в отчётах ЦМИ не обсуждается)"}
    md = ["# Факторы и их основание в аналитике Альфа-Банка", "",
          f"Проверено фрагментов отчётов ЦМИ: {len(chunks)}. Позиция банка — фрагменты с формулировками "
          "«мы ожидаем», «наш прогноз» и т.п.", "",
          "| Фактор | Основание | Актуальных отчётов | Фрагментов | С позицией банка | Пример позиции банка |",
          "|---|---|---|---|---|---|"]
    for r in rows:
        q = r["example_quotes"][0]["text"][:160] + "…" if r["example_quotes"] else "—"
        md.append(f"| {r['label']} | {basis_ru[r['basis']]} | {len(r['reports'])} | {r['chunks']} | "
                  f"{r['bank_view_chunks']} | {q} |")
    (ROOT / "archive" / "data" / "factor_evidence.md").write_text("\n".join(md), encoding="utf-8")
    print("\n".join(md))
    return 0


if __name__ == "__main__":
    sys.exit(main())

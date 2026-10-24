"""
Датасет и метрики фильтра шума.

  python scripts/noise_dataset.py build        # собрать/обновить data/eval/noise_labels.csv
  python scripts/noise_dataset.py llm          # заполнить llm_label (gemma, нужен ALPHA_API_KEY)
  python scripts/noise_dataset.py eval         # метрики по ручной разметке (колонка label)
  python scripts/noise_dataset.py eval --use-draft   # предварительно, по черновой разметке

Источники строк: архив RSS data/news_archive/news_archive.jsonl (пополняется при каждом
`task news`) и снимок data/news_snapshot. Демо-события и новости пользователя не входят.
Разбиение dev/test (70/30) детерминировано по хешу id и стратифицировано по источнику;
при доработке правил смотрите только на dev, а test — для итоговой метрики жюри.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from backend.src.core.events import classify, event_id  # noqa: E402

EVAL = ROOT / "data" / "eval"
CSV_PATH = EVAL / "noise_labels.csv"
DRAFT = EVAL / "noise_draft_labels.json"
ARCHIVE = ROOT / "data" / "news_archive" / "news_archive.jsonl"
SNAPSHOT = ROOT / "data" / "news_snapshot" / "all_news_snapshot.json"
REPORT = EVAL / "noise_report.md"

FIELDS = ["id", "source", "published", "title", "summary", "label", "comment", "split",
          "rule_label", "rule_ambiguous", "rule_reason", "draft_label", "draft_reason",
          "llm_label", "llm_reason"]


def _raw_items() -> list[dict]:
    items = []
    if ARCHIVE.exists():
        for line in ARCHIVE.read_text(encoding="utf-8").splitlines():
            if line.strip():
                items.append(json.loads(line))
    if SNAPSHOT.exists():
        items += json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    seen, out = set(), []
    for x in items:
        key = x.get("link") or x.get("title")
        if key in seen:
            continue
        seen.add(key)
        out.append(x)
    return out


# Правила шума подбирались по новостям, опубликованным до этой даты. Всё, что вышло позже, —
# честная отложенная выборка (holdout): правила этих новостей «не видели».
RULES_FROZEN_AT = "2026-10-24"


def _split(eid: str, source: str, published: str = "") -> str:
    if published and published[:10] > RULES_FROZEN_AT:
        return "holdout"
    h = int(hashlib.md5(eid.encode()).hexdigest(), 16) % 10
    return "test" if h < 3 else "dev"


def _read_csv() -> dict[str, dict]:
    if not CSV_PATH.exists():
        return {}
    with CSV_PATH.open(encoding="utf-8-sig") as fh:
        head = fh.readline()
        fh.seek(0)
        delim = ";" if head.count(";") >= head.count(",") else ","  # после Excel/Numbers бывает «,»
        return {r["id"]: r for r in csv.DictReader(fh, delimiter=delim)}


def _write_csv(rows: list[dict]) -> None:
    EVAL.mkdir(parents=True, exist_ok=True)
    with CSV_PATH.open("w", encoding="utf-8-sig", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=FIELDS, delimiter=";", extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)


def cmd_build() -> int:
    old = _read_csv()
    draft = {}
    if DRAFT.exists():
        for d in json.loads(DRAFT.read_text(encoding="utf-8"))["items"]:
            draft[d["title"]] = d
    rows = []
    for x in _raw_items():
        eid = event_id(x.get("title", ""), x.get("link", ""))
        card = classify(x.get("title", ""), x.get("summary", ""), source=x.get("source_id", ""))
        prev = old.get(eid, {})
        d = draft.get(x.get("title", ""), {})
        rows.append({
            "id": eid, "source": x.get("source_id", ""), "published": x.get("published", ""),
            "title": x.get("title", ""), "summary": (x.get("summary") or "")[:400],
            "label": prev.get("label", ""), "comment": prev.get("comment", ""),
            "split": _split(eid, x.get("source_id", ""), x.get("published") or ""),
            "rule_label": "noise" if card["is_noise"] else "signal",
            "rule_ambiguous": "1" if card["noise_ambiguous"] else "0",
            "rule_reason": card.get("noise_reason") or ", ".join(f["factor"] for f in card["factors"][:3]),
            "draft_label": d.get("draft_label", prev.get("draft_label", "")),
            "draft_reason": d.get("draft_reason", prev.get("draft_reason", "")),
            "llm_label": prev.get("llm_label", ""), "llm_reason": prev.get("llm_reason", ""),
        })
    _write_csv(rows)
    by_src = Counter(r["source"] for r in rows)
    labelled = sum(1 for r in rows if r["label"])
    print(f"Строк: {len(rows)} (по источникам: {dict(by_src)}); размечено вручную: {labelled}; "
          f"test: {sum(1 for r in rows if r['split'] == 'test')}")
    print(f"Файл для разметки: {CSV_PATH}")
    if len(rows) < 150:
        print(f"Мало данных для надёжной метрики (нужно 150–200). Запускайте `task news` несколько дней "
              f"или добавьте источники в RSS_FEEDS — архив пополняется автоматически.")
    return 0


def cmd_llm() -> int:
    from backend.src.agent.llm import AgentLLM
    from backend.src.core.noise_llm import classify_batch
    llm = AgentLLM()
    if not llm.available:
        print("LLM недоступен: задайте ALPHA_API_KEY")
        return 1
    rows = list(_read_csv().values())
    todo = [{"id": r["id"], "title": r["title"], "summary": r["summary"]} for r in rows if not r["llm_label"]]
    res = classify_batch(todo, llm)
    for r in rows:
        if r["id"] in res:
            r["llm_label"], r["llm_reason"] = res[r["id"]]["label"], res[r["id"]]["why"]
    _write_csv(rows)
    print(f"Размечено LLM: {len(res)} из {len(todo)}; стоимость {llm.total_cost()} ₽")
    return 0


def _metrics(pairs: list[tuple[str, str]]) -> dict:
    """Положительный класс — signal (новость важна и должна остаться в ленте)."""
    tp = sum(1 for y, p in pairs if y == "signal" and p == "signal")
    fp = sum(1 for y, p in pairs if y == "noise" and p == "signal")
    fn = sum(1 for y, p in pairs if y == "signal" and p == "noise")
    tn = sum(1 for y, p in pairs if y == "noise" and p == "noise")
    n = len(pairs)
    prec = tp / (tp + fp) if tp + fp else None
    rec = tp / (tp + fn) if tp + fn else None
    f1 = 2 * prec * rec / (prec + rec) if prec and rec else None
    return {"n": n, "accuracy": round((tp + tn) / n, 3) if n else None,
            "precision_signal": round(prec, 3) if prec is not None else None,
            "recall_signal": round(rec, 3) if rec is not None else None,
            "f1_signal": round(f1, 3) if f1 is not None else None,
            "noise_removed": round(tn / (tn + fp), 3) if tn + fp else None,
            "tp": tp, "fp": fp, "fn": fn, "tn": tn}


def cmd_eval(use_draft: bool) -> int:
    rows = list(_read_csv().values())
    gold_col = "draft_label" if use_draft else "label"
    gold = [r for r in rows if r.get(gold_col) in ("signal", "noise")]
    if not gold:
        print(f"Нет разметки в колонке {gold_col}. Разметьте data/eval/noise_labels.csv по "
              f"data/eval/LABELING_GUIDE.md (или запустите с --use-draft для предварительной оценки).")
        return 1
    systems = {
        "Правила": lambda r: r["rule_label"],
        "LLM (все новости)": lambda r: r["llm_label"] or None,
        "Гибрид: правила + LLM для неочевидных": (
            lambda r: (r["llm_label"] or r["rule_label"]) if r["rule_ambiguous"] == "1" else r["rule_label"]),
    }
    report = {"gold": gold_col, "rows": len(rows), "labelled": len(gold), "splits": {}}
    lines = ["# Качество фильтра шума", "",
             ("**ВНИМАНИЕ: метрики посчитаны по ЧЕРНОВОЙ разметке ассистента, а не по ручной. "
              "Для отчёта жюри используйте ручную разметку.**" if use_draft else
              "Метрики по ручной разметке (колонка `label`)."), "",
             f"Всего новостей: {len(rows)}, размечено: {len(gold)}. Положительный класс — «влияет на бизнес» "
             "(signal). Полнота signal — доля важных новостей, которые фильтр сохранил; "
             "«убрано шума» — доля шумных новостей, которые фильтр отсеял.", ""]
    lines += ["Выборки: **holdout** — новости, вышедшие после фиксации правил "
              f"({RULES_FROZEN_AT}); это главная метрика. dev/test — новости, на которых правила "
              "подбирались, поэтому их цифры завышены.", ""]
    for split in ("holdout", "dev", "test", "all"):
        part = gold if split == "all" else [r for r in gold if r["split"] == split]
        if not part:
            continue
        lines += [f"## Выборка {split} ({len(part)} новостей, signal: "
                  f"{sum(1 for r in part if r[gold_col] == 'signal')})", "",
                  "| Система | Покрытие | Точность signal | Полнота signal | F1 | Убрано шума | Accuracy |",
                  "|---|---|---|---|---|---|---|"]
        report["splits"][split] = {}
        for name, fn in systems.items():
            pairs = [(r[gold_col], fn(r)) for r in part if fn(r) in ("signal", "noise")]
            m = _metrics(pairs)
            report["splits"][split][name] = m
            cov = f"{len(pairs)}/{len(part)}"
            fmt = lambda v: "—" if v is None else f"{v:.2f}"  # noqa: E731
            lines.append(f"| {name} | {cov} | {fmt(m['precision_signal'])} | {fmt(m['recall_signal'])} | "
                         f"{fmt(m['f1_signal'])} | {fmt(m['noise_removed'])} | {fmt(m['accuracy'])} |")
        lines.append("")
    hold = [r for r in gold if r["split"] == "holdout"]
    errs = [r for r in (hold or gold) if r["rule_label"] != r[gold_col]]
    if errs:
        lines += [f"## Ошибки правил ({'holdout' if hold else 'все размеченные'})", "",
                  "| Разметка | Правила | Заголовок |", "|---|---|---|"]
        lines += [f"| {r[gold_col]} | {r['rule_label']} | {r['title'][:100]} |" for r in errs]
    lines.append("")
    if len(hold) < 50:
        lines.append(f"Отложенная выборка мала ({len(hold)} новостей): нужно накопить новые новости "
                     "(`task news` ежедневно) и разметить их.")
    publishers = Counter(r["source"].split("_")[0] for r in gold)
    if len(publishers) < 3:
        lines.append(f"Разметка покрывает издателей {dict(publishers)} — на деловых СМИ качество не проверено.")
    if use_draft:
        lines.append("Черновая разметка сделана ассистентом, который сам писал правила, — оценка не независима.")
    REPORT.write_text("\n".join(lines), encoding="utf-8")
    (EVAL / "noise_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print("\n".join(lines))
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("build")
    sub.add_parser("llm")
    e = sub.add_parser("eval")
    e.add_argument("--use-draft", action="store_true")
    a = ap.parse_args()
    return {"build": cmd_build, "llm": cmd_llm}.get(a.cmd, lambda: cmd_eval(a.use_draft))()


if __name__ == "__main__":
    sys.exit(main())

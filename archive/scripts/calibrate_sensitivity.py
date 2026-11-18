"""
Полуавтоматическая калибровка отраслевых чувствительностей.

Шаг 1 — разметка разрешённой LLM (по умолчанию z-ai/glm-5.3-flash):
  python archive/scripts/calibrate_sensitivity.py label --runs 3
  Для каждого раздела ОКВЭД и уточнённого подраздела модель независимо
  (несколько прогонов) оценивает силу (0…1) и знак влияния всех факторов с
  обоснованием. Считается разброс между прогонами и расхождение с текущей
  экспертной таблицей команды. Результат:
    archive/data/sensitivity/sensitivity_llm.json      — сырые ответы
    archive/data/sensitivity/sensitivity_review.csv    — таблица на ручную проверку
  Стоимость: ~40 отраслей × 3 прогона ≈ 120 коротких вызовов, порядка 2–3 ₽.

Шаг 2 — ручная проверка экспертом: в CSV заполнить колонку decision:
    llm   — принять оценку модели (средний вес, знак большинства)
    team  — оставить вес команды
    custom — свой вес/знак в колонках custom_w / custom_p
    drop  — убрать фактор для этой отрасли

Шаг 3 — применить решения:
  python archive/scripts/calibrate_sensitivity.py apply
  → data/model/sensitivity_approved.json, который taxonomy.py подхватывает при старте.

Шаг 4 — отчёт о согласии модели и команды (для README и жюри):
  python archive/scripts/calibrate_sensitivity.py report
"""

from __future__ import annotations

import argparse
import csv
import json
import statistics
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from backend.src.core.taxonomy import (  # noqa: E402
    DIVISION_SENSITIVITY, FACTORS, SECTION_NAMES, SECTION_SENSITIVITY,
)

OUT = ROOT / "data" / "model"
RAW = ROOT / "archive" / "data" / "sensitivity" / "sensitivity_llm.json"
REVIEW = ROOT / "archive" / "data" / "sensitivity" / "sensitivity_review.csv"
APPROVED = OUT / "sensitivity_approved.json"

SYSTEM = ("Ты — отраслевой аналитик корпоративного банка. Оцениваешь, насколько типичная крупная "
          "российская компания отрасли зависит от макро- и рыночных факторов. Отвечай только валидным JSON.")

SCALE = ("Шкала силы: 0 — не влияет; 0.3 — слабо; 0.6 — заметно; 0.9 — критично. "
         "Знак: +1, если РОСТ фактора скорее выгоден компании; -1, если скорее вредит.")


# Официальные названия подразделов ОКВЭД2 для уточнённых кодов таксономии.
DIVISION_NAMES = {
    "06": "Добыча сырой нефти и природного газа", "10": "Производство пищевых продуктов",
    "11": "Производство напитков", "19": "Производство кокса и нефтепродуктов",
    "20": "Производство химических веществ и химических продуктов",
    "21": "Производство лекарственных средств и материалов", "24": "Производство металлургическое",
    "25": "Производство готовых металлических изделий", "29": "Производство автотранспортных средств",
    "41": "Строительство зданий", "45": "Торговля автотранспортными средствами и их ремонт",
    "46": "Торговля оптовая", "47": "Торговля розничная",
    "49": "Деятельность сухопутного и трубопроводного транспорта", "50": "Деятельность водного транспорта",
    "51": "Деятельность воздушного транспорта",
    "52": "Складское хозяйство и вспомогательная транспортная деятельность",
    "64": "Деятельность по предоставлению финансовых услуг", "68": "Операции с недвижимым имуществом",
}


def division_names() -> dict[str, str]:
    return DIVISION_NAMES


def targets() -> list[dict]:
    out = [{"level": "section", "code": k, "name": SECTION_NAMES.get(k, k), "team": v}
           for k, v in SECTION_SENSITIVITY.items()]
    dn = division_names()
    for k, v in DIVISION_SENSITIVITY.items():
        out.append({"level": "division", "code": k, "name": dn.get(k, f"ОКВЭД {k}"), "team": v})
    return out


def prompt_for(t: dict, run: int) -> str:
    flist = "\n".join(f"- {k}: {v['label']}" for k, v in FACTORS.items())
    what = (f"раздел ОКВЭД {t['code']} «{t['name']}»" if t["level"] == "section"
            else f"подраздел ОКВЭД {t['code']} (пример вида деятельности: «{t['name']}»)")
    return (f"Отрасль: {what}.\nФакторы (код: описание):\n{flist}\n\n{SCALE}\n"
            f"Независимая оценка №{run}. Верни JSON-объект, где ключ — код фактора, значение — "
            '{"w": сила, "p": знак, "why": "одно предложение — механизм влияния"}. '
            "Включай только факторы с силой не меньше 0.3.")


def cmd_label(runs: int) -> int:
    from backend.src.agent.llm import AgentLLM
    llm = AgentLLM()
    if not llm.available:
        print("LLM недоступен: задайте ALPHA_API_KEY в .env (и не задавайте QLEAP_OFFLINE=1).")
        return 1
    raw = json.loads(RAW.read_text(encoding="utf-8")) if RAW.exists() else {}
    ts = targets()
    for i, t in enumerate(ts, 1):
        key = f"{t['level']}:{t['code']}"
        raw.setdefault(key, {"name": t["name"], "runs": []})
        while len(raw[key]["runs"]) < runs:
            n = len(raw[key]["runs"]) + 1
            data, meta = llm.json_call("calibrate", prompt_for(t, n), SYSTEM, max_tokens=1500, temperature=0.4)
            if not isinstance(data, dict):
                print(f"  [{key}] прогон {n}: ошибка {meta.get('error')}")
                break
            raw[key]["runs"].append({f: v for f, v in data.items() if f in FACTORS and isinstance(v, dict)})
        print(f"[{i}/{len(ts)}] {key} {t['name'][:40]}: прогонов {len(raw[key]['runs'])}")
        OUT.mkdir(parents=True, exist_ok=True)
        RAW.write_text(json.dumps(raw, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Потрачено: {llm.total_cost()} ₽")
    write_review(raw)
    return 0


def aggregate(runs: list[dict], factor: str) -> dict:
    ws, ps, whys = [], [], []
    for r in runs:
        v = r.get(factor)
        if v is None:
            ws.append(0.0)
            continue
        try:
            ws.append(max(0.0, min(1.0, float(v.get("w", 0)))))
            ps.append(1 if float(v.get("p", 1)) >= 0 else -1)
        except (TypeError, ValueError):
            ws.append(0.0)
        if v.get("why"):
            whys.append(str(v["why"]))
    p_major = Counter(ps).most_common(1)[0][0] if ps else 0
    return {
        "w_mean": round(statistics.mean(ws), 2) if ws else 0.0,
        "w_std": round(statistics.pstdev(ws), 2) if len(ws) > 1 else 0.0,
        "p": p_major,
        "p_agree": round(ps.count(p_major) / len(ps), 2) if ps else None,
        "why": whys[0] if whys else "",
    }


def write_review(raw: dict) -> None:
    rows = []
    for t in targets():
        key = f"{t['level']}:{t['code']}"
        runs = raw.get(key, {}).get("runs", [])
        factors = set(t["team"]) | {f for r in runs for f in r}
        for f in sorted(factors):
            tw, tp = t["team"].get(f, (0.0, 0))
            a = aggregate(runs, f) if runs else {"w_mean": None, "w_std": None, "p": None, "p_agree": None, "why": ""}
            flag = ""
            if a["w_mean"] is not None:
                if abs(a["w_mean"] - tw) >= 0.3:
                    flag = "вес расходится"
                if tp and a["p"] and tp != a["p"] and a["w_mean"] >= 0.3:
                    flag = (flag + "; " if flag else "") + "знак расходится"
                if a["w_std"] and a["w_std"] >= 0.25:
                    flag = (flag + "; " if flag else "") + "модель неустойчива"
            rows.append({"level": t["level"], "code": t["code"], "name": t["name"], "factor": f,
                         "factor_label": FACTORS[f]["label"], "team_w": tw, "team_p": tp,
                         "llm_w_mean": a["w_mean"], "llm_w_std": a["w_std"], "llm_p": a["p"],
                         "llm_p_agree": a["p_agree"], "llm_rationale": a["why"], "flag": flag,
                         "decision": "", "custom_w": "", "custom_p": "", "reviewer_comment": ""})
    OUT.mkdir(parents=True, exist_ok=True)
    with REVIEW.open("w", encoding="utf-8-sig", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(rows[0].keys()), delimiter=";")
        w.writeheader()
        w.writerows(rows)
    print(f"Таблица на проверку: {REVIEW} ({len(rows)} строк, "
          f"с расхождениями: {sum(1 for r in rows if r['flag'])})")


def cmd_apply() -> int:
    if not REVIEW.exists():
        print("Нет sensitivity_review.csv — сначала шаг label")
        return 1
    approved: dict[str, dict] = {"section": {}, "division": {}, "_meta": {"decisions": Counter()}}
    with REVIEW.open(encoding="utf-8-sig") as fh:
        head = fh.readline()
        fh.seek(0)
        delim = ";" if head.count(";") >= head.count(",") else ","  # после Excel/Numbers бывает «,»
        for r in csv.DictReader(fh, delimiter=delim):
            d = (r.get("decision") or "").strip().lower()
            if not d:
                continue
            approved["_meta"]["decisions"][d] += 1
            bucket = approved[r["level"]].setdefault(r["code"], {})
            if d == "llm" and r["llm_w_mean"] not in ("", "None"):
                w, p = float(r["llm_w_mean"]), int(float(r["llm_p"] or 1))
            elif d == "team":
                w, p = float(r["team_w"]), int(float(r["team_p"] or 1))
            elif d == "custom":
                w, p = float(r["custom_w"].replace(",", ".")), int(r["custom_p"])
            elif d == "drop":
                w, p = 0.0, 1
            else:
                print(f"  неизвестное решение «{d}» в строке {r['code']}/{r['factor']} — пропуск")
                continue
            bucket[r["factor"]] = [round(w, 2), p]
    approved["_meta"]["decisions"] = dict(approved["_meta"]["decisions"])
    APPROVED.write_text(json.dumps(approved, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Сохранено: {APPROVED}; решений: {approved['_meta']['decisions']}")
    return 0


def cmd_report() -> int:
    if not RAW.exists():
        print("Нет sensitivity_llm.json — сначала шаг label")
        return 1
    raw = json.loads(RAW.read_text(encoding="utf-8"))
    diffs, sign_agree, sign_total, stds = [], 0, 0, []
    for t in targets():
        runs = raw.get(f"{t['level']}:{t['code']}", {}).get("runs", [])
        if not runs:
            continue
        for f in FACTORS:
            a = aggregate(runs, f)
            tw, tp = t["team"].get(f, (0.0, 0))
            diffs.append(abs(a["w_mean"] - tw))
            stds.append(a["w_std"])
            if tp and a["w_mean"] >= 0.3:
                sign_total += 1
                sign_agree += int(a["p"] == tp)
    labelled = sum(1 for t in targets() if raw.get(t["level"] + ":" + t["code"]))
    lines = ["# Согласие экспертной таблицы команды и разметки LLM", "",
             f"- Отраслей размечено: {labelled}",
             f"- Среднее абсолютное расхождение веса (0…1): {statistics.mean(diffs):.3f}" if diffs else "",
             f"- Совпадение знака влияния: {sign_agree}/{sign_total}" if sign_total else "",
             f"- Средний разброс модели между прогонами: {statistics.mean(stds):.3f}" if stds else ""]
    if APPROVED.exists():
        meta = json.loads(APPROVED.read_text(encoding="utf-8")).get("_meta", {})
        lines.append(f"- Решения эксперта: {meta.get('decisions')}")
    text = "\n".join(x for x in lines if x)
    (REVIEW.parent / "sensitivity_report.md").write_text(text, encoding="utf-8")
    print(text)
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("label")
    p.add_argument("--runs", type=int, default=3)
    sub.add_parser("review", help="пересобрать CSV из уже полученных ответов")
    sub.add_parser("apply")
    sub.add_parser("report")
    a = ap.parse_args()
    if a.cmd == "label":
        return cmd_label(a.runs)
    if a.cmd == "review":
        write_review(json.loads(RAW.read_text(encoding="utf-8")))
        return 0
    if a.cmd == "apply":
        return cmd_apply()
    return cmd_report()


if __name__ == "__main__":
    sys.exit(main())

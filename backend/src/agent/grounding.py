"""
Проверка привязки утверждений к источникам (grounding) — без LLM, до показа разбора пользователю.

Каждое утверждение разбора ссылается на источники из реестра доказательств (новость N1, отчёты банка B…,
связанные события, признаки компании F:/X:/C:). Проверка:
  1. ссылки на несуществующие источники отбрасываются; утверждение без единого источника — замечание;
  2. каждое число из утверждения должно встречаться в тексте или метаданных указанных источников
     (дата отчёта «11.09.2026» есть в поле date, а не в тексте, — поэтому метаданные тоже учитываются);
  3. если число нашлось в другом источнике реестра, ссылка дописывается: модель процитировала верно,
     но указала не тот идентификатор;
  4. позиция банка обязана ссылаться на отчёт ЦМИ.
Утверждения с неподтверждёнными числами помечаются _unsupported и не попадают в итоговый разбор.
"""

from __future__ import annotations

import re
from typing import Iterable

NUM_RE = re.compile(r"\d+(?:[.,]\d+)?")
# разделы, где неподтверждённое число — ошибка; в «Что сделать» числа — это параметры шагов, а не факты
FACT_SECTIONS = ("what_happened", "bank_view", "why_it_matters", "consequences")
CITABLE = ("news", "bank_research", "related_news")


def numbers(text: str) -> set[str]:
    """Числа-факты из текста в каноническом виде: «14,0» → «14». Мелкие числа и годы фактами не считаются."""
    out = set()
    for m in NUM_RE.findall(text or ""):
        n = m.replace(",", ".")
        if "." in n:
            n = n.rstrip("0").rstrip(".")
        try:
            v = float(n)
        except ValueError:
            continue
        if v < 4 and "." not in n:  # «1–3 месяца», «2 недели» — не факты
            continue
        if 1990 <= v <= 2035 and "." not in n:  # годы
            continue
        out.add(n)
    return out


def meta_text(source: dict) -> str:
    """Название и дата источника в разных написаниях: 2026-09-11 → «11.09.2026 11.09»."""
    parts = [str(source.get("title") or "")]
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})", str(source.get("date") or ""))
    if m:
        y, mo, d = m.groups()
        parts += [f"{d}.{mo}.{y}", f"{d}.{mo}", f"{int(d)}.{int(mo)}"]
    return " ".join(parts)


def check_claims(sections: Iterable[tuple[str, list[dict]]], registry: dict[str, dict],
                 article_text: str = "") -> tuple[list[dict], dict]:
    """Проверяет утверждения разбора по реестру источников. Изменяет утверждения на месте (чистит и дописывает
    ссылки, ставит _unsupported). Возвращает замечания и счётчики {"claims", "supported"}."""
    issues: list[dict] = []

    def add(code, sev, msg, where):
        issues.append({"code": code, "severity": sev, "message": msg, "where": where})

    meta = {k: meta_text(v) for k, v in registry.items()}
    corpus_all = " ".join(v.get("text", "") + " " + meta[k] for k, v in registry.items()) + " " + article_text
    checked = supported = 0
    for where, claims in sections:
        for x in claims:
            checked += 1
            bad = [e for e in x.get("evidence", []) if e not in registry]
            if bad:
                add("BAD_EVIDENCE_ID", "medium", f"Ссылки на несуществующие источники {bad}", where)
                x["evidence"] = [e for e in x["evidence"] if e in registry]
            if not x.get("evidence"):
                add("NO_EVIDENCE", "medium", f"Утверждение без источника: «{x['text'][:80]}»", where)
                continue
            corpus = " ".join(registry[e].get("text", "") + " " + meta[e] for e in x["evidence"])
            if "N1" in x["evidence"]:
                corpus += " " + article_text
            missing = [n for n in numbers(x["text"]) if n not in numbers(corpus)]
            if missing:
                missing = _cite_where_found(x, missing, registry, meta)
            if missing and where in FACT_SECTIONS:
                sev = "high" if not all(n in numbers(corpus_all) for n in missing) else "low"
                add("UNSUPPORTED_NUMBER", sev, f"Числа {missing} не найдены в указанных источниках: «{x['text'][:80]}»", where)
                x["_unsupported"] = True
            else:
                supported += 1
            if where == "bank_view" and not any(registry[e]["type"] == "bank_research" for e in x["evidence"]):
                add("BANK_ORIGIN", "medium", "Позиция банка без ссылки на отчёт ЦМИ", where)
    return issues, {"claims": checked, "supported": supported}


def _cite_where_found(claim: dict, missing: list[str], registry: dict[str, dict], meta: dict[str, str]) -> list[str]:
    """Число есть в другом источнике реестра — дописываем его в ссылки утверждения; возвращаем ненайденные."""
    for k, v in registry.items():
        if k in claim["evidence"]:
            continue
        found = [n for n in missing if n in numbers(v.get("text", "") + " " + meta[k])]
        if found and v["type"] in CITABLE:
            claim["evidence"].append(k)
            missing = [n for n in missing if n not in found]
        if not missing:
            break
    return missing

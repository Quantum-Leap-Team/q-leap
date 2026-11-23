"""
Построитель реестра доказательств (Evidence Registry) для агентного цикла разбора.

Инкапсулирует нормализацию и регистрацию всех типов источников:
  N*   — исходная новость и перекрёстные подтверждения (also_reported_by)
  F:*  — признаки профиля компании
  X:*  — каналы экспозиций компании
  C:*  — затронутые контрагенты и компании группы
  B*   — фрагменты аналитики ЦМИ Альфа-Банка
  R*   — связанные события с общими факторами
"""

from __future__ import annotations

from ..core.text_utils import tidy_quote


def populate_evidence_registry(state: dict) -> dict[str, dict]:
    """Заполняет и возвращает state['evidence'] из собранных данных контекста, события и поиска."""
    evidence = state.setdefault("evidence", {})
    ev = state["event"]
    ctx = state["ctx"]

    evidence["N1"] = {
        "type": "news",
        "title": ev["title"],
        "text": " ".join([ev["title"], ev.get("summary") or ""] + ev.get("key_facts", [])),
        "source": ev.get("source_tag"),
        "link": ev.get("link"),
        "date": ev.get("published"),
        "synthetic": ev.get("is_synthetic", False),
    }

    # Тот же сюжет у других источников — перекрёстное подтверждение фактов.
    for i, alt in enumerate(ev.get("also_reported_by", [])[:3], 1):
        evidence[f"N{i + 1}"] = {
            "type": "news",
            "title": alt.get("title", ""),
            "text": alt.get("title", ""),
            "source": alt.get("source_tag"),
            "link": alt.get("link"),
            "cross_source": True,
        }

    for f in ctx.get("features", []):
        evidence[f"F:{f['key']}"] = {
            "type": "company",
            "title": f["label"],
            "text": f"{f['label']}: {f['value']}",
            "field": f["source"],
        }

    for f in ev.get("factors", []):
        exp = next((x for x in ctx.get("exposures", []) if x["factor"] == f["factor"]), None)
        if exp:
            evidence[f"X:{f['factor']}"] = {
                "type": "exposure",
                "title": f"Экспозиция: {exp['label']}",
                "text": "; ".join(c["text"] for c in exp["channels"][:3]),
                "weight": exp["weight"],
                "direction": exp["direction_text"],
                "fields": sorted({x for c in exp["channels"] for x in c["evidence"]}),
            }

    for h in state.get("cp_hits", []):
        evidence[f"C:{h['id']}"] = {
            "type": "counterparty",
            "title": f"{h['relation'].capitalize()} {h['id']}",
            "text": (
                f"{h['relation'].capitalize()} {h['id']} ({h.get('okved')}) — "
                f"отрасль «{h.get('section_name')}»"
                + (f", доля потока {h['share']:.0%}" if h.get("share") else "")
            ),
            "field": "payments",
        }

    for i, b in enumerate(state.get("bank", []), 1):
        evidence[f"B{i}"] = {
            "type": "bank_research",
            "title": b["title"],
            "date": b["date"],
            "stale": b["stale"],
            "text": b["text"],
            "chunk_id": b["id"],
            "view_quotes": [tidy_quote(q) for q in b.get("view_quotes", [])],
        }

    for i, r in enumerate(state.get("related", []), 1):
        e2 = r["event"]
        demo_mark = "[ДЕМО-СОБЫТИЕ, НЕ РЕАЛЬНАЯ НОВОСТЬ] " if e2.get("is_synthetic") else ""
        evidence[f"R{i}"] = {
            "type": "related_news",
            "title": e2["title"],
            "text": demo_mark + " ".join([e2["title"]] + e2.get("key_facts", [])[:1]),
            "event_id": e2["id"],
            "date": e2.get("published"),
            "source": e2.get("source_tag"),
            "synthetic": e2.get("is_synthetic", False),
            "common_factors": r["common_factors"],
        }

    return evidence


def count_evidence_by_type(evidence: dict[str, dict]) -> dict[str, int]:
    """Сводка по количеству доказательств каждого типа."""
    counts: dict[str, int] = {}
    for item in evidence.values():
        t = item["type"]
        counts[t] = counts.get(t, 0) + 1
    return counts

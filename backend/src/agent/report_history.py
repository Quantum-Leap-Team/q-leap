"""Потоковая фильтрация истории отчётов и ограниченная выдача."""
from collections import Counter
from datetime import datetime, timedelta, timezone
from heapq import nlargest
from itertools import chain
import logging
from typing import Optional

from .insight_agent import history_item, iter_insights
from .period_brief import iter_briefs

logger = logging.getLogger(__name__)

def _parse_iso(raw: Optional[str]) -> Optional[datetime]:
    if not raw:
        return None
    s = str(raw).strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(s)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        logger.debug("Пропущена повреждённая дата отчёта")
        return None


def _matches_query(item: dict, tokens: list[str]) -> bool:
    if not tokens:
        return True
    haystack = " ".join(
        str(item.get(k) or "")
        for k in ("title", "event_title", "source_tag", "company_id", "role_label", "period_label")
    ).lower()
    return all(tok in haystack for tok in tokens)



def collect_history(*, visible, company_id, q, kind, impact, mode, days, limit):
    """Счётчики категорий учитывают все фильтры, кроме фильтра самого типа."""
    counts = Counter()
    total_all = 0
    tokens = (q or "").strip().lower().split()
    cutoff = datetime.now(timezone.utc) - timedelta(days=days) if days is not None else None

    def included():
        nonlocal total_all
        for item in chain(iter_briefs(), map(history_item, iter_insights())):
            if visible is not None and item["company_id"] not in visible:
                continue
            total_all += 1
            if company_id and item["company_id"] != company_id:
                continue
            if not _matches_query(item, tokens):
                continue
            if impact == "risk" and item.get("impact") not in ("risk", "mixed"):
                continue
            if impact not in (None, "all", "risk") and item.get("impact") != impact:
                continue
            if mode not in (None, "all") and item.get("mode") != mode:
                continue
            stamp = _parse_iso(item.get("created_at"))
            if cutoff is not None and (stamp is None or stamp < cutoff):
                continue
            counts[item["type"]] += 1
            if kind in (None, "all", item["type"]):
                yield stamp or datetime.min.replace(tzinfo=timezone.utc), item

    items = [item for _, item in nlargest(limit, included(), key=lambda record: record[0])]
    counts_out = {"all": sum(counts.values()), "insight": counts["insight"], "brief": counts["brief"]}
    total = counts_out.get(kind or "all", 0)
    return {"total": total, "total_all": total_all, "counts": counts_out, "items": items}

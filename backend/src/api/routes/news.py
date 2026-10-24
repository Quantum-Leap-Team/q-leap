"""Роутер: новости из RSS-кеша."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Query

from ...news.rss_parser import load_cached_news

router = APIRouter()


@router.get("")
@router.get("/")
def list_news(
    source: Optional[str] = Query(None, description="Фильтр по source_id"),
    category: Optional[str] = Query(None, description="Фильтр по category"),
    limit: int = Query(50, ge=1, le=500),
):
    items = load_cached_news()
    if source:
        items = [it for it in items if it.get("source_id") == source]
    if category:
        items = [it for it in items if it.get("category") == category]
    items = items[:limit]
    return {"total": len(items), "items": items}

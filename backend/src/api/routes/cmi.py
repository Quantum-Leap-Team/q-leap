"""Роутер: список 9 CMI-отчётов OCR."""

from __future__ import annotations

import json
from pathlib import Path

from fastapi import APIRouter, HTTPException

router = APIRouter()

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent.parent.parent
CMI_INDEX = PROJECT_ROOT / "data" / "cmi_text" / "_index.json"


@router.get("")
@router.get("/")
def list_reports():
    """Сводный список 9 OCR-отчётов ЦМИ."""
    if not CMI_INDEX.exists():
        raise HTTPException(404, "CMI-индекс не найден. Запустите ocr_cmi_reports.py")
    return json.loads(CMI_INDEX.read_text(encoding="utf-8"))


@router.get("/{stem}")
def get_report(stem: str):
    """Полный текст отчёта по stem-имени."""
    txt = PROJECT_ROOT / "data" / "cmi_text" / f"{stem}.txt"
    if not txt.exists():
        raise HTTPException(404, f"Отчёт {stem} не найден")
    return {"stem": stem, "text": txt.read_text(encoding="utf-8")}

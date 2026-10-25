"""
«Мои действия» и обращения в банк.

Действие — шаг из разбора, взятый в работу: текст, исполнитель (роль), срок, статус
«сделать → в работе → готово», ссылка на событие и разбор. Видно всем пользователям компании,
как задачи в интернет-банке.

Обращение — «Обсудить с менеджером», «Заказать обратный звонок» или «Оставить заявку» на продукт
с сообщением, собранным по разбору. В прототипе сохраняется со статусом «принято»; в банке уходит
в CRM менеджеру клиента, оттуда же приходит «менеджер связался». Клиент может отметить «решено»
или отозвать.

Хранение — JSON-файлы в RUNTIME_DIR/actions (для прототипа; в банке — таблицы в БД).
"""

from __future__ import annotations

import json
import threading
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Optional

from .data import RUNTIME_DIR

DIR = RUNTIME_DIR / "actions"
TASKS_FILE = DIR / "tasks.json"
REQUESTS_FILE = DIR / "requests.json"
REMINDERS_FILE = DIR / "reminders.json"

TASK_STATUS = ("todo", "doing", "done")
REQUEST_KINDS = {"manager": "Обсудить с менеджером", "callback": "Заказать обратный звонок", "application": "Оставить заявку"}
REQUEST_STATUS = {"accepted": "Принято, ждёт менеджера", "contacted": "Менеджер связался",
                  "resolved": "Решено", "cancelled": "Отозвано"}
# Срок по умолчанию: шаг «в первую очередь» — неделя, остальные — две
DUE_DAYS = {"high": 7, "medium": 14, "low": 21}

_lock = threading.Lock()


def _read(path: Path) -> list[dict]:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []


def _write(path: Path, rows: list[dict]) -> None:
    DIR.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(path)


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def default_due(priority: Optional[str]) -> str:
    return (date.today() + timedelta(days=DUE_DAYS.get(priority or "", 14))).isoformat()


# ---------------------------------------------------------------- действия
def list_tasks(companies: Optional[set[str]] = None) -> list[dict]:
    rows = _read(TASKS_FILE)
    if companies is not None:
        rows = [r for r in rows if r["company_id"] in companies]
    # открытые сверху, внутри — по сроку
    return sorted(rows, key=lambda r: (r["status"] == "done", r.get("due") or "9999", r["id"]))


def add_task(company_id: str, text: str, *, owner: str = "", due: str = "", event_id: str = "",
             event_title: str = "", insight_id: str = "", created_by: str = "") -> tuple[dict, bool]:
    """Добавляет действие; то же открытое действие по компании второй раз не создаётся (возвращает его)."""
    with _lock:
        rows = _read(TASKS_FILE)
        dup = next((r for r in rows if r["company_id"] == company_id and r["text"] == text and r["status"] != "done"), None)
        if dup:
            return dup, True
        task = {"id": max((r["id"] for r in rows), default=0) + 1, "company_id": company_id, "text": text,
                "owner": owner, "due": due, "status": "todo", "event_id": event_id, "event_title": event_title,
                "insight_id": insight_id, "created_by": created_by, "created_at": _now(), "updated_at": _now()}
        rows.append(task)
        _write(TASKS_FILE, rows)
        return task, False


def update_task(task_id: int, companies: Optional[set[str]], **fields) -> Optional[dict]:
    with _lock:
        rows = _read(TASKS_FILE)
        task = next((r for r in rows if r["id"] == task_id and (companies is None or r["company_id"] in companies)), None)
        if not task:
            return None
        task.update({k: v for k, v in fields.items() if v is not None}, updated_at=_now())
        _write(TASKS_FILE, rows)
        return task


# ---------------------------------------------------------------- напоминания в календаре сайта
def list_reminders(companies: Optional[set[str]] = None) -> list[dict]:
    rows = _read(REMINDERS_FILE)
    if companies is not None:
        rows = [r for r in rows if r["company_id"] in companies]
    return sorted(rows, key=lambda r: (r.get("due") or "9999", r["id"]))


def add_reminder(company_id: str, title: str, *, due: str = "", note: str = "", event_id: str = "",
                 insight_id: str = "", created_by: str = "") -> tuple[dict, bool]:
    """Напоминание на дату в календаре сайта. То же открытое напоминание компании второй раз не создаётся."""
    with _lock:
        rows = _read(REMINDERS_FILE)
        dup = next((r for r in rows if r["company_id"] == company_id and r["title"] == title), None)
        if dup:
            return dup, True
        item = {"id": max((r["id"] for r in rows), default=0) + 1, "company_id": company_id, "title": title,
                "due": due, "note": note, "event_id": event_id, "insight_id": insight_id,
                "created_by": created_by, "created_at": _now()}
        rows.append(item)
        _write(REMINDERS_FILE, rows)
        return item, False


def delete_task(task_id: int, companies: Optional[set[str]]) -> bool:
    with _lock:
        rows = _read(TASKS_FILE)
        keep = [r for r in rows if not (r["id"] == task_id and (companies is None or r["company_id"] in companies))]
        if len(keep) == len(rows):
            return False
        _write(TASKS_FILE, keep)
        return True


# ---------------------------------------------------------------- обращения в банк
def _ticket(rid: int) -> str:
    return f"AB-{rid:06d}"


def _request_view(r: dict) -> dict:
    return {**r, "ticket": _ticket(r["id"]), "title": REQUEST_KINDS.get(r["kind"], r["kind"]),
            "status_label": REQUEST_STATUS.get(r["status"], r["status"])}


def list_requests(companies: Optional[set[str]] = None) -> list[dict]:
    rows = _read(REQUESTS_FILE)
    if companies is not None:
        rows = [r for r in rows if r["company_id"] in companies]
    return [_request_view(r) for r in sorted(rows, key=lambda r: -r["id"])][:50]


def add_request(company_id: str, kind: str, *, product: str = "", comment: str = "", event_id: str = "",
                event_title: str = "", created_by: str = "") -> dict:
    with _lock:
        rows = _read(REQUESTS_FILE)
        req = {"id": max((r["id"] for r in rows), default=0) + 1, "company_id": company_id, "kind": kind,
               "product": product, "comment": comment, "event_id": event_id, "event_title": event_title,
               "status": "accepted", "created_by": created_by, "created_at": _now(), "updated_at": _now()}
        rows.append(req)
        _write(REQUESTS_FILE, rows)
        return _request_view(req)


def update_request(req_id: int, companies: Optional[set[str]], status: str) -> Optional[dict]:
    with _lock:
        rows = _read(REQUESTS_FILE)
        req = next((r for r in rows if r["id"] == req_id and (companies is None or r["company_id"] in companies)), None)
        if not req:
            return None
        req.update(status=status, updated_at=_now())
        _write(REQUESTS_FILE, rows)
        return _request_view(req)

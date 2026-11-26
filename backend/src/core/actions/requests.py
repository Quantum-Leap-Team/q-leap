"""Обращения в банк и их жизненный цикл."""
from typing import Optional

from sqlalchemy import select

from ...db.engine import session
from ...db.models import BankRequest
from ._common import ActionConflict, _dict, _now, _visible, begin_write

REQUEST_KINDS = {"manager": "Обсудить с менеджером", "callback": "Заказать обратный звонок", "application": "Оставить заявку"}
REQUEST_STATUS = {"accepted": "Принято, ждёт менеджера", "contacted": "Менеджер связался",
                  "resolved": "Решено", "cancelled": "Отозвано"}
_TRANSITIONS = {
    "accepted": {"contacted", "resolved", "cancelled"},
    "contacted": {"resolved", "cancelled"},
}

def _request_view(r: dict) -> dict:
    return {**r, "ticket": f"AB-{r['id']:06d}", "title": REQUEST_KINDS.get(r["kind"], r["kind"]),
            "status_label": REQUEST_STATUS.get(r["status"], r["status"])}


async def list_requests(companies: Optional[set[str]] = None) -> list[dict]:
    async with session() as s:
        rows = (await s.scalars(select(BankRequest).where(_visible(BankRequest, companies))
                                .order_by(BankRequest.id.desc()).limit(50))).all()
    return [_request_view(_dict(r)) for r in rows]


async def add_request(company_id: str, kind: str, *, product: str = "", comment: str = "", event_id: str = "",
                      event_title: str = "", created_by: str = "") -> dict:
    async with session() as s:
        req = BankRequest(company_id=company_id, kind=kind, product=product, comment=comment, event_id=event_id,
                          event_title=event_title, status="accepted", created_by=created_by,
                          created_at=_now(), updated_at=_now())
        s.add(req)
        await s.flush()
        return _request_view(_dict(req))


async def update_request(req_id: int, companies: Optional[set[str]], status: str) -> Optional[dict]:
    async with session() as s:
        await begin_write(s)
        req = await s.scalar(select(BankRequest).where(BankRequest.id == req_id, _visible(BankRequest, companies)).with_for_update())
        if not req:
            return None
        if status != req.status and status not in _TRANSITIONS.get(req.status, ()):
            raise ActionConflict("Этот переход статуса обращения недоступен")
        req.status, req.updated_at = status, _now()
        await s.flush()
        return _request_view(_dict(req))

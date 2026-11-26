"""Validated request and response contracts shared by the v2 routes."""
from typing import Annotated, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

from ...core.actions._common import normalize_due

Role = Literal["ceo", "owner", "cfo", "treasurer", "accountant"]
Period = Literal["hour", "day", "week", "month"]
FeedPeriod = Literal["hour", "day", "week", "month", "all"]
CompanyId = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20)]
EventId = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Priority = Literal["high", "medium", "low"]


class TrimmedInput(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)


class DatedAction(TrimmedInput):
    @field_validator("due", check_fields=False)
    @classmethod
    def valid_due(cls, due: str | None) -> str | None:
        return None if due is None else normalize_due(due)


class TaskIn(DatedAction):
    company_id: CompanyId
    text: str = Field(..., min_length=3, max_length=500)
    owner: str = Field("", max_length=60)
    due: Optional[str] = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    priority: Priority | None = None
    event_id: Optional[str] = Field(None, max_length=80)
    insight_id: Optional[str] = Field(None, max_length=80)


class TaskPatch(DatedAction):
    status: Optional[str] = Field(None, pattern="^(todo|doing|done)$")
    owner: Optional[str] = Field(None, max_length=60)
    due: Optional[str] = Field(None, pattern=r"^(\d{4}-\d{2}-\d{2})?$")


class ReminderIn(DatedAction):
    company_id: CompanyId
    title: str = Field(..., min_length=3, max_length=500)
    due: Optional[str] = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    note: str = Field("", max_length=300)
    event_id: Optional[str] = Field(None, max_length=80)
    insight_id: Optional[str] = Field(None, max_length=80)
    priority: Priority | None = None


class RequestIn(TrimmedInput):
    company_id: CompanyId
    kind: str = Field(..., pattern="^(manager|callback|application)$")
    product: str = Field("", max_length=200)
    comment: str = Field("", max_length=1000)
    event_id: Optional[str] = Field(None, max_length=80)


class RequestPatch(BaseModel):
    status: str = Field(..., pattern="^(accepted|resolved|cancelled)$")


class AssistIn(TrimmedInput):
    company_id: CompanyId | None = None
    question: str = Field(..., min_length=5, max_length=400)
    role: Role | None = Field(None, deprecated=True, description="Роль для ответа берётся из сессии")
    period: Period = "month"


class LoginIn(BaseModel):
    login: str = Field(..., max_length=40)
    password: str = Field(..., max_length=100)


class InsightIn(TrimmedInput):
    company_id: CompanyId
    event_id: EventId
    role: Role | None = "cfo"
    offline: bool = Field(False, description="Принудительно без LLM (детерминированный аналитик)")
    refresh: bool = Field(False, description="Пересчитать, даже если свежий разбор уже есть")
    sync: bool = Field(False, description="Дождаться полного разбора с LLM (без быстрого черновика)")


class PrefetchIn(TrimmedInput):
    company_id: CompanyId
    event_ids: list[EventId] = Field(..., min_length=1, max_length=3)
    role: Role | None = "cfo"


class AskIn(TrimmedInput):
    question: str = Field(..., min_length=2, max_length=500)


class BriefIn(BaseModel):
    company_id: CompanyId
    role: Role | None = None
    period: Period = "week"
    demo: bool = True
    refresh: bool = False
    sync: bool = Field(False, description="Дождаться AI-синтеза (без быстрого черновика)")


class EventIn(TrimmedInput):
    text: str = Field(..., min_length=10, max_length=4000, description="Текст новости или ссылка на статью")
    title: Optional[str] = Field(None, max_length=300)
    company_id: CompanyId | None = None
    role: Role | None = None


class ScenarioIn(BaseModel):
    role: Role | None = None


class TrackIn(TrimmedInput):
    kind: Literal["page", "insight_open", "brief_open", "hide", "pdf", "ask", "notify_on"]
    page: Literal["home", "radar", "portfolio", "event", "insight", "brief", "actions", "calendar",
                  "chat", "history", "sources", "quality"] | None = None
    company_id: Optional[str] = Field(None, max_length=20)
    event_id: Optional[str] = Field(None, max_length=40)
    rank: Optional[int] = Field(None, ge=1, le=500)  # позиция события в ленте, если открыто из ленты
    @model_validator(mode="after")
    def validate_payload(self):
        if self.kind == "page" and self.page is None:
            raise ValueError("Для просмотра укажите страницу")
        if self.kind == "hide" and self.event_id is None:
            raise ValueError("Для скрытия укажите событие")
        if self.rank is not None and (self.kind != "insight_open" or self.event_id is None):
            raise ValueError("Позиция относится к открытому событию")
        return self


class FeedbackIn(TrimmedInput):
    insight_id: str = Field(..., min_length=1, max_length=80)
    company_id: Optional[str] = Field(None, max_length=20)
    event_id: Optional[str] = Field(None, max_length=80)
    rating: int = Field(..., strict=True, ge=-1, le=1)
    section: Literal["what_happened", "why_it_matters", "consequences", "actions", "bank_view", "confidence"] | None = None
    comment: Optional[str] = Field(None, min_length=1, max_length=1000)
    role: Role | None = None


class LoginOut(BaseModel):
    token: str
    login: str
    role: Role


class DemoUserOut(BaseModel):
    login: str
    name: str
    initials: str
    role: Role
    role_label: str
    companies: list[str | None]


class DemoUsersOut(BaseModel):
    password_hint: str
    items: list[DemoUserOut]
    roles: dict[str, str]


class PersonOut(BaseModel):
    id: str
    name: str
    short: str
    initials: str


class CompanyOut(BaseModel):
    id: str
    demo_label: str | None = None
    okved: str | None = None
    okved_code: str | None = None
    section_name: str | None = None
    region: str | None = None
    revenue: float | None = None
    revenue_fmt: str
    group_revenue_fmt: str
    group_size: int
    is_large_business: bool
    is_group_head: bool
    large_basis: str | None = None
    size_band: str | None = None
    cl_type: str | None = None
    fts: bool


class MeOut(BaseModel):
    user: PersonOut
    auth: str
    role: Role
    role_label: str
    companies: list[CompanyOut]
    roles: dict[str, str]


class TaskOut(BaseModel):
    id: int
    company_id: str
    text: str
    owner: str
    due: str
    status: str
    event_id: str
    event_title: str
    insight_id: str
    created_by: str
    created_at: str
    updated_at: str


class TaskListOut(BaseModel):
    tasks: list[TaskOut]
    statuses: dict[str, str]


class TaskChangeOut(BaseModel):
    task: TaskOut


class TaskCreateOut(TaskChangeOut):
    duplicate: bool


class ReminderOut(BaseModel):
    id: int
    company_id: str
    title: str
    due: str
    note: str
    event_id: str
    insight_id: str
    created_by: str
    created_at: str


class ReminderCreateOut(BaseModel):
    reminder: ReminderOut
    duplicate: bool


class RequestOut(BaseModel):
    id: int
    company_id: str
    kind: str
    product: str
    comment: str
    event_id: str
    event_title: str
    status: str
    created_by: str
    created_at: str
    updated_at: str
    ticket: str
    title: str
    status_label: str


class RequestListOut(BaseModel):
    items: list[RequestOut]
    statuses: dict[str, str]


class RequestChangeOut(BaseModel):
    request: RequestOut


class RequestCreateOut(RequestChangeOut):
    message: str

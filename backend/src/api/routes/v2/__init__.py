"""
API v2 — всё, с чем работает интерфейс Бизнес-радара. Роутеры разделены по областям и сгруппированы
в Swagger / OpenAPI по отдельным категориям (OPENAPI_TAGS).
"""

from fastapi import APIRouter

from . import actions, alerts, assistant, auth, bank, companies, feed, insights, quality, reports, scenario
from ....core.users import login_from_token
from .deps import ACCESS_SCOPE, CURRENT_USER

OPENAPI_TAGS = [
    {
        "name": "Auth & Profile",
        "description": "Вход по демо-учёткам, выдача HMAC-токена и профиль пользователя интернет-банка.",
    },
    {
        "name": "Companies & Portfolio",
        "description": "Каталог компаний, бизнес-контекст, карта экспозиций, факторы и сводная лента холдинга.",
    },
    {
        "name": "Feed & News",
        "description": "Персональная лента событий, тренды факторов, поиск по корпусу, проверка своей новости и RSS-источники.",
    },
    {
        "name": "AI Insights & Q&A",
        "description": "Агентные разборы событий (двухэтапный черновик → LLM), предзагрузка, уточняющие вопросы и PDF.",
    },
    {
        "name": "Period Briefs & History",
        "description": "Сводки за период (час/день/неделя/месяц), история сохранённых отчётов и экспорт в PDF.",
    },
    {
        "name": "AI Assistant",
        "description": "Свободные вопросы к корпусу новостей и аналитики Альфа-Банка с цитированием источников.",
    },
    {
        "name": "Bank Analytics & Calendar",
        "description": "Прогнозы ЦМИ Альфа-Банка, мгновенный дайджест под роль, календарь дат и фрагменты отчётов.",
    },
    {
        "name": "Actions & Bank Requests",
        "description": "Задачи «Мои действия», напоминания в календарь и обращения к менеджеру / заявки на продукты банка.",
    },
    {
        "name": "Alerts & Watchlists",
        "description": "Проактивные пороговые правила мониторинга, шаблоны триггеров и оценка сработавших алертов.",
    },
    {
        "name": "Expert Demo Scenario",
        "description": "Живой поток тестовых новостей через полный конвейер классификации, дедупликации и разбора.",
    },
    {
        "name": "Quality, Metrics & Audit",
        "description": "Статус сервиса, дневной бюджет LLM, продуктовые и AI-метрики, инструменты агента и журнал аудита.",
    },
    {
        "name": "System & Health",
        "description": "Технические пробы готовности (`/health`, `/ready`) и раздача веб-интерфейса.",
    },
]

_TAGGED_ROUTERS = (
    (auth, "Auth & Profile"),
    (companies, "Companies & Portfolio"),
    (feed, "Feed & News"),
    (insights, "AI Insights & Q&A"),
    (reports, "Period Briefs & History"),
    (assistant, "AI Assistant"),
    (bank, "Bank Analytics & Calendar"),
    (actions, "Actions & Bank Requests"),
    (alerts, "Alerts & Watchlists"),
    (scenario, "Expert Demo Scenario"),
    (quality, "Quality, Metrics & Audit"),
)

router = APIRouter()
for module, tag in _TAGGED_ROUTERS:
    router.include_router(module.router, tags=[tag])

__all__ = ["router", "OPENAPI_TAGS", "ACCESS_SCOPE", "CURRENT_USER", "login_from_token"]

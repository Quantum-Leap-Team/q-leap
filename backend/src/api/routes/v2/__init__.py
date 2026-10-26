"""
API v2 — всё, с чем работает интерфейс Бизнес-радара. Роутеры разделены по областям:

    auth       вход по демо-учёткам, профиль пользователя
    companies  каталог компаний, контекст компании, сводная лента по всем компаниям пользователя
    feed       персональная лента, тренды, поиск, своя новость, источники новостей
    insights   разборы событий (черновик сразу, уточнение AI в фоне), вопросы по разбору
    reports    сводки за период, история отчётов
    assistant  AI-ассистент
    actions    «Мои действия», напоминания, обращения в банк
    bank       прогнозы Альфа-Банка, дайджест, календарь, отчёты ЦМИ
    scenario   сценарий для эксперта: живой поток тестовых новостей через конвейер
    quality    статус, обратная связь, продуктовые метрики, метрики качества, аудит агента

Роутер только разбирает запрос, проверяет доступ и вызывает сервис из core/ или agent/ — бизнес-логики здесь нет.
Общие зависимости (пользователь, доступ к компаниям, ответы PDF) — в deps.py.
"""

from fastapi import APIRouter

from . import actions, assistant, auth, bank, companies, feed, insights, quality, reports, scenario
from ....core.users import login_from_token
from .deps import ACCESS_SCOPE, CURRENT_USER

router = APIRouter()
for module in (auth, companies, feed, insights, reports, assistant, actions, bank, scenario, quality):
    router.include_router(module.router)

__all__ = ["router", "ACCESS_SCOPE", "CURRENT_USER", "login_from_token"]

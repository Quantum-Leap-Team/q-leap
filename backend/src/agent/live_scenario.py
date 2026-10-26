"""
Сценарий для эксперта: живой поток тестовых новостей через настоящий конвейер.

Эксперт нажимает «Запустить» — в течение ~30 секунд в систему поступают новости, составленные под
чувствительности компаний пользователя (по одной теме на компанию), контрольная новость не про бизнес
и повтор первой новости из другого источника. Каждая новость проходит те же шаги, что новость из RSS:

  1. классификация правилами (факторы, отрасли, числа, даты вступления в силу);
  2. склейка повторов (core/dedup.py) — повтор прикрепляется к первой публикации;
  3. оценка значимости для каждой компании пользователя (core/ranking.py);
  4. разбор для компании, которой новость важнее всего: черновик на правилах сразу,
     уточнение моделью в фоне, если доступен ключ (agent/insight_service.py).

Важность и разборы не прописаны в сценарии — их считает система, результат виден в журнале шагов.
Новости помечены «тестовый источник», в обычную ленту без демо-событий и в метрики не попадают.
Один сеанс на пользователя, живёт час; повторный запуск начинает сценарий заново.
"""

from __future__ import annotations

import threading
import time
import uuid
from datetime import timedelta
from typing import Optional

from ..core.context import build_context
from ..core.news_service import add_live_event, clear_live_events
from ..core.periods import now_utc
from ..core.ranking import score_event
from . import insight_service

SOURCE_TAG = "Тестовый источник · сценарий эксперта"
REPEAT_TAG = "Тестовый источник · перепечатка"
STEP_SEC = 3            # интервал между новостями
FIRST_SEC = 2
SESSION_TTL = 3600
INSIGHT_RELEVANCE = 45  # разбор готовим только для новости, которая заметно касается компании

# Вымышленные новости по факторам: тексты нейтральные, без заданной важности и готовых выводов.
TEMPLATES = {
    "key_rate": ("Банк России повысил ключевую ставку на 100 б.п. до 17%",
                 "Совет директоров Банка России повысил ключевую ставку до 17% годовых, указав на ускорение инфляции и рост кредитования."),
    "import_costs": ("Правительство повышает ввозные пошлины на оборудование и комплектующие из недружественных стран до 20%",
                     "Постановление вводит пошлину 20% на импорт промышленного оборудования и комплектующих с 1 февраля 2027 года."),
    "consumer_demand": ("Росстат: оборот розничной торговли в сентябре снизился на 2,1% г/г",
                        "Потребительский спрос замедляется: оборот розницы снизился на 2,1% год к году, продажи непродовольственных товаров — на 4%."),
    "fx_cny": ("Курс юаня на Мосбирже вырос до 12,9 руб. — максимум с начала года",
               "Юань подорожал на 4% за неделю на фоне дефицита валютной ликвидности; расчёты с Китаем дорожают."),
    "oil_gas": ("Цена нефти Brent опустилась ниже $60 за баррель",
                "Нефть Brent подешевела на 8% за неделю после решения ОПЕК+ увеличить добычу на 400 тыс. баррелей в сутки."),
    "sanctions": ("ЕС утвердил новый пакет санкций против российских металлургических и нефтяных компаний",
                  "Пакет санкций запрещает импорт в ЕС стального проката и вводит ограничения на перевозку российской нефти."),
    "construction": ("Минфин сокращает лимиты льготной ипотеки на 2027 год на 30%",
                     "Лимиты субсидирования льготной ипотеки снижаются на 30%, ставка по семейной ипотеке для новых заёмщиков вырастет до 10%."),
    "logistics": ("РЖД повышает тарифы на грузовые перевозки на 13,8% с 1 января",
                  "ФАС согласовала индексацию тарифов РЖД на грузовые железнодорожные перевозки на 13,8% с 1 января 2027 года."),
    "labor": ("Минтруд: дефицит кадров в промышленности и логистике вырос до 2,2 млн человек",
              "Рост зарплат в обрабатывающих отраслях ускорился до 18% год к году, компании конкурируют за персонал."),
    "energy_fuel": ("Биржевые цены на дизельное топливо выросли на 12% за месяц",
                    "Стоимость дизельного топлива на бирже обновила максимум; правительство обсуждает ограничение экспорта топлива."),
    "competition": ("ФАС предложила ограничить комиссии маркетплейсов для продавцов до 15%",
                    "Законопроект об ограничении комиссий маркетплейсов и запрете навязанных скидок внесён в Госдуму."),
    "localization": ("Правительство ужесточает требования к локализации для участия в госзакупках",
                     "Доля локализации для допуска к госзакупкам промышленной продукции вырастет до 60% с 1 июля 2027 года."),
    "export_access": ("Индия приостановила импорт российского металлопроката из-за проверки происхождения",
                      "Индийские импортёры приостановили закупки российского проката; экспортёрам придётся искать новые рынки сбыта."),
    "budget": ("Минфин сокращает расходы федерального бюджета на госзаказ на 2027 год",
               "Расходы на государственные закупки и инфраструктурные проекты сокращаются на 8% в проекте бюджета."),
    "fx_regulation": ("Банк России продлил обязательную продажу валютной выручки экспортёрами",
                      "Экспортёры обязаны продавать 40% валютной выручки; требования к расчётам по ВЭД ужесточаются."),
    "tax_burden": ("Госдума приняла повышение ставки НДС до 22% с 1 января 2027 года",
                   "Налоговая нагрузка на бизнес растёт: ставка НДС повышается с 20% до 22%, порог для упрощённой системы снижается."),
    "metals": ("Цены на сталь и алюминий на LME упали до минимума за два года",
               "Котировки стали снизились на 9%, алюминия — на 7% за месяц на фоне слабого спроса в Китае."),
    "pharma_regulation": ("Минздрав вводит предельные отпускные цены на 300 лекарств",
                          "Перерегистрация цен на жизненно необходимые лекарства и новые правила госзакупок медизделий вступают в силу с 1 марта 2027 года."),
}
CONTROL = ("В Эрмитаже открылась выставка итальянской живописи эпохи Возрождения",
           "Экспозиция включает 40 полотен из музеев Флоренции и продлится до весны.")


def _plan(companies: list[dict], limit: int = 6) -> list[dict]:
    """Одна новость на компанию по её самой сильной ещё не занятой теме; контрольная новость и повтор."""
    plan, used = [], set()
    for c in companies[:limit]:
        exposures = [e["factor"] for e in build_context(c["id"])["exposures"]]
        factor = next((f for f in exposures if f in TEMPLATES and f not in used), None)
        if factor is None:
            continue
        used.add(factor)
        title, summary = TEMPLATES[factor]
        plan.append({"title": title, "summary": summary, "for_company": c["id"],
                     "for_label": c.get("demo_label") or c.get("okved"), "kind": "news"})
    if plan:
        plan.insert(min(2, len(plan)), {"title": CONTROL[0], "summary": CONTROL[1], "kind": "control",
                                        "for_company": None, "for_label": None})
        first = plan[0]
        plan.append({"title": "Срочно: " + first["title"], "summary": first["summary"], "kind": "repeat",
                     "for_company": first["for_company"], "for_label": first["for_label"]})
    for i, item in enumerate(plan):
        item.update(n=i + 1, due_sec=FIRST_SEC + i * STEP_SEC, status="waiting", steps=[])
    return plan


_SESSIONS: dict[str, dict] = {}
_LOCK = threading.Lock()


def start(login: str, companies: list[dict], role: str) -> dict:
    stop(login)
    sid = uuid.uuid4().hex[:8]
    session = {"id": sid, "login": login, "role": role, "started": time.time(), "running": True,
               "items": _plan(companies), "companies": [{"id": c["id"], "label": c.get("demo_label") or c.get("okved")}
                                                        for c in companies]}
    with _LOCK:
        _SESSIONS[login] = session
    threading.Thread(target=_run, args=(session, companies), daemon=True).start()
    return state(login)


def stop(login: str) -> None:
    with _LOCK:
        session = _SESSIONS.pop(login, None)
    if session:
        session["running"] = False
        clear_live_events(session["id"])


def state(login: str) -> Optional[dict]:
    with _LOCK:
        s = _SESSIONS.get(login)
    if s and time.time() - s["started"] > SESSION_TTL:
        stop(login)
        return None
    if not s:
        return None
    elapsed = time.time() - s["started"]
    return {"id": s["id"], "running": s["running"], "elapsed_sec": round(elapsed, 1),
            "total": len(s["items"]), "arrived": sum(i["status"] != "waiting" for i in s["items"]),
            "companies": s["companies"], "items": s["items"]}


def _step(item: dict, text: str, ok: bool = True) -> None:
    item["steps"].append({"t": time.strftime("%H:%M:%S"), "text": text, "ok": ok})


def _run(session: dict, companies: list[dict]) -> None:
    contexts = {c["id"]: build_context(c["id"], role=session["role"]) for c in companies}
    labels = {c["id"]: c.get("demo_label") or c.get("okved") for c in companies}
    for item in session["items"]:
        while session["running"] and time.time() - session["started"] < item["due_sec"]:
            time.sleep(0.2)
        if not session["running"]:
            return
        try:
            _process(session, item, contexts, labels)
        except Exception as exc:  # ошибка видна в журнале, сценарий идёт дальше
            item["status"] = "error"
            _step(item, f"Ошибка: {exc}", ok=False)
    session["running"] = False


def _process(session: dict, item: dict, contexts: dict, labels: dict) -> None:
    item["status"] = "processing"
    published = (now_utc() - timedelta(minutes=1)).isoformat(timespec="seconds")
    source = REPEAT_TAG if item["kind"] == "repeat" else SOURCE_TAG
    card = add_live_event(item["title"], item["summary"], source, published, session["id"])
    item["event_id"] = card["id"]
    _step(item, "Новость поступила из тестового источника")
    factors = [f.get("label") or f["factor"] for f in card.get("factors", [])]
    _step(item, "Классификация: " + (", ".join(factors[:3]) if factors else "бизнес-факторов не найдено"))
    if card.get("duplicate_of"):
        item.update(status="merged", duplicate_of=card["duplicate_of"])
        _step(item, "Повтор уже поступившей новости — прикреплён к первой публикации, в ленте одна карточка")
        return
    _step(item, "Повторов не найдено — новая карточка")
    scores = sorted(({"company_id": cid, "label": labels[cid], **_score(ctx, card)} for cid, ctx in contexts.items()),
                    key=lambda x: -x["relevance"])
    item["scores"] = scores
    best = scores[0] if scores else None
    if not best or best["relevance"] < INSIGHT_RELEVANCE:
        item["status"] = "noise"
        _step(item, f"Значимость для компаний не выше {best['relevance'] if best else 0} из 100 — в ленте ниже порога внимания")
        return
    _step(item, f"Значимость: {best['label']} — {best['relevance']} из 100"
          + (f", ещё затронуто компаний: {sum(s['relevance'] >= INSIGHT_RELEVANCE for s in scores) - 1}" if len(scores) > 1 else ""))
    insight = insight_service.get_or_create(best["company_id"], card["id"], session["role"])
    item.update(status="ready", insight_id=insight["id"], insight_company=best["company_id"])
    _step(item, "Разбор готов: " + ("черновик на правилах, AI уточняет в фоне" if insight.get("status") == "draft"
                                    else "модель" if insight.get("mode") == "llm" else "аналитик на правилах (без ключа)"))


def _score(ctx: dict, card: dict) -> dict:
    s = score_event(ctx, card)
    return {"relevance": s["relevance"], "impact": s["impact"]}

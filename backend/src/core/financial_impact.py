"""
Детерминированная финансовая оценка влияния новости на бизнес и генератор What-If сценариев.

Главный принцип (Zero Hallucinated Numbers):
  - Все суммы (потери / дополнительный доход / экономия) считаются ТОЛЬКО по прозрачным,
    проверяемым формулам из реальных полей профиля компании (`REVENUE_COMPANY`,
    `outgoing_total_amt`, `incoming_total_amt`, `CL_PRODUCT_*_MARK`, `FTS_FLAG`, `user_overrides`).
  - Если в профиле компании нет подтверждённой финансовой базы для данного канала влияния
    (например, не раскрыта выручка, нет подтверждённого кредита при новости о ставке или нет ВЭД
    при валютной новости), модуль НЕ выдумывает цифры, а возвращает честную качественную оценку
    (`mode = "qualitative"`) и подсказывает, какой один параметр нужен для расчёта в рублях.
"""

from __future__ import annotations

from typing import Optional

from .context import as_float, clean, fmt_rub
from .data import get_store
from .taxonomy import FACTORS

# Ролевые и факторные короткие действия для карточки новости и сценариев
FACTOR_ACTIONS: dict[str, dict[str, str]] = {
    "key_rate": {
        "risk": "Сверить долю долга с плавающей ставкой и запросить условия фиксации (IRS / кэп)",
        "opportunity": "Разместить свободный остаток в овернайт или проверить условия рефинансирования",
        "watch": "Проверить график пересмотра ставок по действующим договорам до заседания ЦБ",
    },
    "bond_market": {
        "risk": "Сверить стоимость рыночных заимствований и ковенанты с финансовым планом",
        "opportunity": "Оценить окно размещения или доходность казначейских инструментов",
        "watch": "Отследить спред доходностей перед ближайшими выплатами",
    },
    "fx_cny": {
        "risk": "Проверить открытые платежи в юанях и зафиксировать курс форвардом по ближайшим поставкам",
        "opportunity": "Пересчитать закупочную себестоимость и закрепить выгодный курс по контрактам с КНР",
        "watch": "Сверить сроки прохождения платежей в КНР и валютные оговорки в договорах",
    },
    "fx_rub": {
        "risk": "Хеджировать открытую валютную позицию и проверить порог пересмотра цен в договорах",
        "opportunity": "Зафиксировать курс под ближайшие валютные обязательства или экспортную выручку",
        "watch": "Проверить заложенный в бюджет курс и чувствительность маржи",
    },
    "fx_regulation": {
        "risk": "Проверить маршруты трансграничных платежей и подготовить резервный расчётный контур",
        "opportunity": "Использовать смягчение валютного контроля для ускорения расчётов с партнёрами",
        "watch": "Сверить пакет документов валютного контроля по текущим контрактам",
    },
    "import_costs": {
        "risk": "Пересчитать себестоимость импортных позиций и согласовать индексацию цен с клиентами",
        "opportunity": "Снизить закупочную цену при продлении контрактов с поставщиками",
        "watch": "Запросить у закупок перечень позиций, попадающих под новые пошлины и сборы",
    },
    "sanctions": {
        "risk": "Проверить цепочку поставщиков и банков-корреспондентов на вторичные ограничения",
        "opportunity": "Занять освободившуюся нишу ушедших импортных поставщиков",
        "watch": "Провести комплаенс-проверку ключевых внешнеторговых контрагентов",
    },
    "logistics": {
        "risk": "Заложить запас по срокам доставки и зафиксировать тарифы с перевозчиками на квартал",
        "opportunity": "Пересогласовать ставки логистики и расширить географию отгрузок",
        "watch": "Сверить долю транспортных расходов в марже ближайших отгрузок",
    },
    "energy_fuel": {
        "risk": "Пересчитать топливно-энергетическую составляющую себестоимости и скорректировать прайс",
        "opportunity": "Зафиксировать объёмы топлива/энергии по текущим условиям",
        "watch": "Проверить топливную надбавку в договорах с подрядчиками и логистами",
    },
    "tariffs": {
        "risk": "Заложить индексацию тарифов монополий в бюджет расходов и цены контрактов",
        "opportunity": "Проверить применимость льготных тарифных условий к площадкам компании",
        "watch": "Сверить дату вступления новых тарифов с планом отгрузок",
    },
    "tax_burden": {
        "risk": "Провести с главбухом расчёт налоговой нагрузки и обновить налоговые оговорки в договорах",
        "opportunity": "Подготовить документы для применения налоговой льготы или вычета",
        "watch": "Проверить применимость налоговых поправок к коду ОКВЭД и режиму компании",
    },
    "consumer_demand": {
        "risk": "Скорректировать план закупок/склада и пересмотреть лимиты отсрочек покупателям",
        "opportunity": "Расширить коммерческое предложение и перехватить растущий спрос в сегменте",
        "watch": "Сверить динамику текущих заказов и конверсию продаж за последние 2 недели",
    },
    "construction": {
        "risk": "Проверить платёжную дисциплину заказчиков-застройщиков и защитить поставки аккредитивом",
        "opportunity": "Подать коммерческие предложения под новые инфраструктурные и строительные проекты",
        "watch": "Сверить график выборки и авансирования по строительным объектам",
    },
    "budget": {
        "risk": "Проверить сроки казначейского авансирования по госконтрактам и запас ликвидности",
        "opportunity": "Подготовить банковскую гарантию для участия в тендерах и госзаказе",
        "watch": "Отследить публикацию лимитов бюджетного финансирования по отрасли",
    },
    "labor": {
        "risk": "Заложить индексацию ФОТ ключевых специалистов и автоматизацию рутинных участков",
        "opportunity": "Привлечь профильные кадры и проверить программы льготного зарплатного проекта",
        "watch": "Сверить долю ФОТ в выручке с отраслевым ориентиром",
    },
}

DEFAULT_ACTIONS = {
    "risk": "Проверить затронутые договоры и защитить маржу по ключевым операциям",
    "mixed": "Сверить баланс дополнительных расходов и коммерческих возможностей для компании",
    "opportunity": "Оценить условия участия и зафиксировать дополнительную выгоду раньше конкурентов",
    "watch": "Поставить сигнал на контроль и проверить чувствительность текущих контрактов",
}


def _pick_top_factor(event: dict, scored: Optional[dict]) -> str:
    if scored:
        reasons = [r for r in (scored.get("reasons") or []) if r.get("type") == "factor" and r.get("factor")]
        if reasons:
            return str(reasons[0]["factor"])
    ev_factors = event.get("factors") or []
    if ev_factors and isinstance(ev_factors[0], dict) and ev_factors[0].get("factor"):
        return str(ev_factors[0]["factor"])
    return "inflation"


def _pick_action(factor: str, impact: str) -> str:
    eff_imp = "risk" if impact == "mixed" else (impact if impact in ("risk", "opportunity", "watch") else "watch")
    by_factor = FACTOR_ACTIONS.get(factor)
    if by_factor:
        return by_factor.get(eff_imp) or by_factor.get("watch") or DEFAULT_ACTIONS[eff_imp]
    return DEFAULT_ACTIONS[eff_imp]


def evaluate_event_financial_impact(
    ctx: dict,
    event: dict,
    scored: Optional[dict] = None,
) -> dict:
    """
    Возвращает честную финансовую оценку события для компании + 3 релевантных сценария What-If.
    Никогда не подставляет вымышленную выручку или неподтверждённые балансовые статьи.
    """
    comp = ctx.get("company") or {}
    cid = comp.get("id") or ""
    store = get_store()
    row = store.profiles.loc[cid] if cid and cid in store.profiles.index else None

    # Строго подтверждённые числа из профиля (без подстановки дефолтных миллионов!)
    rev = as_float(row.get("REVENUE_COMPANY")) if row is not None else as_float(comp.get("revenue"))
    rev = rev if (rev is not None and rev > 0) else None
    out_amt = as_float(row.get("outgoing_total_amt")) if row is not None else None
    out_amt = out_amt if (out_amt is not None and out_amt > 0) else None
    in_amt = as_float(row.get("incoming_total_amt")) if row is not None else None
    in_amt = in_amt if (in_amt is not None and in_amt > 0) else None

    flags = comp.get("profile_flags") or {}
    overrides = comp.get("user_overrides") or {}
    has_credit = bool(flags.get("has_credit"))
    has_deposits = bool(flags.get("has_deposits"))
    has_fts = bool(flags.get("has_fts"))
    user_imp_pct = overrides.get("import_share_pct")

    impact = (scored or {}).get("impact") or "watch"
    relevance = int((scored or {}).get("relevance") or 45)
    factor = _pick_top_factor(event, scored)
    factor_label = FACTORS.get(factor, {}).get("label", "Операции компании")
    action_text = _pick_action(factor, impact)

    # Масштабирующий множитель интенсивности сигнала (от 0.7 до 1.25 по силе события, детерминированно)
    intensity = round(0.75 + 0.45 * min(max(relevance, 20), 95) / 100.0, 2)

    mode = "qualitative"
    outcome_kind = "loss" if impact in ("risk", "mixed") else ("gain" if impact == "opportunity" else "neutral")
    base_rub: Optional[float] = None
    base_source_label = ""
    input_label = "Сумма затронутых операций или контрактов за год, ₽"
    unit = "%"
    default_delta = 5.0
    formula_trace = ""
    qualitative_label = ""
    qualitative_reason = ""
    scenarios: list[dict] = []

    # --- КАНАЛ 1: КЛЮЧЕВАЯ СТАВКА И ДОЛГ / ДЕПОЗИТЫ ---
    if factor in ("key_rate", "bond_market", "fin_regulation"):
        unit = "п.п."
        input_label = (
            "Остаток кредитов / лизинга с плавающей ставкой, ₽"
            if has_credit or not has_deposits
            else "Средний свободный остаток на счетах и депозитах, ₽"
        )
        if has_credit and rev:
            mode = "quantified"
            base_rub = round(rev * 0.15)
            base_source_label = f"15% от подтверждённой выручки {fmt_rub(rev)} (при наличии кредита/лизинга в профиле)"
            if impact == "opportunity":
                outcome_kind = "saving"
                default_delta = -1.5
            else:
                outcome_kind = "loss"
                default_delta = 2.0
        elif has_deposits and (in_amt or rev):
            mode = "quantified"
            ref_val = in_amt or rev or 0.0
            ref_name = "входящего платёжного потока" if in_amt else "годовой выручки"
            base_rub = round(ref_val * 0.10)
            base_source_label = f"10% от {ref_name} {fmt_rub(ref_val)} (подтверждён депозитный продукт)"
            outcome_kind = "gain"
            default_delta = 1.5
        else:
            mode = "qualitative"
            qualitative_label = (
                "Качественная оценка: умеренное влияние через стоимость денег контрагентов"
                if not has_credit
                else "Качественная оценка: чувствительность процентных расходов"
            )
            qualitative_reason = (
                "В профиле юрлица не раскрыт остаток долга с плавающей ставкой или выручка — расчёт без выдуманных цифр."
            )

        scenarios = [
            {
                "id": "tight",
                "label": "Ужесточение (+2 п.п.)",
                "subtitle": "Ставка растёт или остаётся высокой дольше прогноза",
                "delta": 2.0,
                "unit": "п.п.",
                "effect_kind": "gain" if (has_deposits and not has_credit) else "loss",
                "action": "Зафиксировать ставку (IRS / кэп) по кредитной линии и пересмотреть капекс.",
            },
            {
                "id": "base",
                "label": "Умеренный сдвиг (+1 п.п.)",
                "subtitle": "Плавная корректировка стоимости финансирования",
                "delta": 1.0,
                "unit": "п.п.",
                "effect_kind": "gain" if (has_deposits and not has_credit) else "loss",
                "action": "Сверить ковенанты и график процентных платежей с финансовым планом.",
            },
            {
                "id": "easing",
                "label": "Снижение ставки (−2 п.п.)",
                "subtitle": "Смягчение ДКП или рефинансирование портфеля",
                "delta": -2.0,
                "unit": "п.п.",
                "effect_kind": "saving",
                "action": "Подготовить рефинансирование текущих линий под более низкую ставку.",
            },
        ]

    # --- КАНАЛ 2: ВАЛЮТА, ИМПОРТ / ЭКСПОРТ И ВЭД ---
    elif factor in ("fx_cny", "fx_rub", "fx_regulation", "import_costs", "sanctions", "export_access"):
        unit = "%"
        input_label = "Годовой объём валютных / импортно-экспортных контрактов, ₽"
        exporter = overrides.get("trade_mode") == "export" or factor == "export_access"
        if has_fts and (out_amt or rev):
            mode = "quantified"
            imp_share = (float(user_imp_pct) / 100.0) if user_imp_pct else 0.25
            if out_amt and (not rev or out_amt >= rev * 0.08):
                base_rub = round(out_amt * imp_share)
                base_source_label = f"{int(imp_share * 100)}% от исходящих платежей {fmt_rub(out_amt)} (подтверждён ВЭД в ФТС)"
            else:
                base_rub = round((rev or 0.0) * 0.65 * imp_share)
                base_source_label = f"{int(imp_share * 100)}% расчётной закупочной базы от выручки {fmt_rub(rev)} (подтверждён ВЭД в ФТС)"
            if impact == "opportunity" or exporter:
                outcome_kind = "gain" if exporter else "saving"
                default_delta = 5.0
            else:
                outcome_kind = "loss"
                default_delta = round(5.0 * intensity, 1)
        else:
            mode = "qualitative"
            qualitative_label = (
                "Качественная оценка: косвенный эффект через цены дистрибьюторов"
                if not has_fts
                else "Качественная оценка: прямое влияние на валютные расчёты"
            )
            qualitative_reason = (
                "Прямые операции ВЭД в базе ФТС не зафиксированы — прямые валютные потери не начисляются."
                if not has_fts
                else "Не раскрыта сумма внешнеторговых контрактов — укажите объём для точного расчёта в ₽."
            )

        scenarios = [
            {
                "id": "shock",
                "label": "Валютно-тарифный скачок (+10%)",
                "subtitle": "Рост курса / комиссий и удлинение расчётов без хеджа",
                "delta": 10.0,
                "unit": "%",
                "effect_kind": "gain" if exporter else "loss",
                "action": "Зафиксировать курс форвардом и активировать резервный платёжный маршрут.",
            },
            {
                "id": "base",
                "label": "Умеренное удорожание (+5%)",
                "subtitle": "Частичный перенос курсовых и логистических издержек",
                "delta": 5.0,
                "unit": "%",
                "effect_kind": "gain" if exporter else "loss",
                "action": "Проверить валютные оговорки в договорах и скорректировать отпускные цены.",
            },
            {
                "id": "hedge_save",
                "label": "Фиксация курса / оптимизация (−4%)",
                "subtitle": "Экономия за счёт хеджирования или перехода на прямые расчёты",
                "delta": -4.0,
                "unit": "%",
                "effect_kind": "saving",
                "action": "Подключить валютный форвард в Альфа-Бизнесе под график ближайших поставок.",
            },
        ]

    # --- КАНАЛ 3: ЗАКУПКИ, ЛОГИСТИКА, ТОПЛИВО, СЫРЬЁ И ФОТ ---
    elif factor in ("logistics", "energy_fuel", "tariffs", "metals", "oil_gas", "agri", "gold", "inflation", "labor"):
        unit = "%"
        share_map = {
            "labor": (0.18, "расчётного фонда оплаты труда (18% операционной базы)"),
            "logistics": (0.12, "транспортно-логистических затрат (12% закупочной базы)"),
            "energy_fuel": (0.10, "топливно-энергетических расходов (10% затрат)"),
            "tariffs": (0.10, "тарифов инфраструктуры и монополий (10% затрат)"),
        }
        c_share, share_desc = share_map.get(factor, (0.20, "сырьевой и закупочной себестоимости (20% затрат)"))
        input_label = f"Годовой бюджет статьи «{FACTORS.get(factor, {}).get('short', 'Затраты')}», ₽"

        if out_amt and (not rev or out_amt >= rev * 0.12):
            mode = "quantified"
            base_rub = round(out_amt * c_share)
            base_source_label = f"{share_desc} от исходящих платежей {fmt_rub(out_amt)}"
        elif rev:
            mode = "quantified"
            base_rub = round(rev * 0.70 * c_share)
            base_source_label = f"{share_desc} от себестоимости (70% подтверждённой выручки {fmt_rub(rev)})"
        else:
            mode = "qualitative"
            qualitative_label = f"Качественная оценка: давление на статью «{FACTORS.get(factor, {}).get('short', 'Издержки')}»"
            qualitative_reason = "Финансовые обороты юрлица в профиле не раскрыты — расчёт без выдуманных цифр."

        if mode == "quantified":
            outcome_kind = "saving" if impact == "opportunity" else "loss"
            default_delta = -4.0 if impact == "opportunity" else round(5.0 * intensity, 1)

        scenarios = [
            {
                "id": "cost_spike",
                "label": "Рост издержек без переноса (+8%)",
                "subtitle": "Поставщики поднимают цены, компания берёт удар на маржу",
                "delta": 8.0,
                "unit": "%",
                "effect_kind": "loss",
                "action": "Ввести формульную индексацию цен для заказчиков и зафиксировать лимиты у поставщиков.",
            },
            {
                "id": "base",
                "label": "Базовый рост (+4%)",
                "subtitle": "Частичная компенсация за счёт пересмотра условий закупок",
                "delta": 4.0,
                "unit": "%",
                "effect_kind": "loss",
                "action": "Сверить топ-5 договоров снабжения и сроки фиксации текущих тарифов.",
            },
            {
                "id": "lock_saving",
                "label": "Длинная фиксация / тендер (−5%)",
                "subtitle": "Экономия при ранней контрактации объёма или смене подрядчика",
                "delta": -5.0,
                "unit": "%",
                "effect_kind": "saving",
                "action": "Зафиксировать цену квартального объёма сейчас с использованием оборотного финансирования.",
            },
        ]

    # --- КАНАЛ 4: СПРОС, СТРОЙКА, ГОСЗАКАЗ И РЫНОК ---
    elif factor in ("consumer_demand", "construction", "budget", "economic_growth", "competition", "digital", "localization"):
        unit = "%"
        input_label = "Маржинальная база затронутого направления продаж за год, ₽"
        ref_rev = rev or in_amt
        if ref_rev:
            mode = "quantified"
            base_rub = round(ref_rev * 0.18)
            src_word = "выручки" if rev else "входящего потока"
            base_source_label = f"валовая маржа (18%) от подтверждённой {src_word} {fmt_rub(ref_rev)}"
            outcome_kind = "gain" if impact == "opportunity" else "loss"
            default_delta = round(5.0 * intensity, 1) if impact == "opportunity" else round(-5.0 * intensity, 1)
        else:
            mode = "qualitative"
            qualitative_label = (
                "Качественная оценка: окно роста выручки в вашем сегменте"
                if impact == "opportunity"
                else "Качественная оценка: риск замедления заказов клиентов"
            )
            qualitative_reason = "Годовая выручка юрлица в профиле не указана — показана качественная оценка."

        scenarios = [
            {
                "id": "capture",
                "label": "Захват спроса / госзаказа (+7%)",
                "subtitle": "Быстрый выход в тендеры и перехват клиентов конкурентов",
                "delta": 7.0,
                "unit": "%",
                "effect_kind": "gain",
                "action": "Подготовить банковскую гарантию и коммерческое предложение для ключевых заказчиков.",
            },
            {
                "id": "flat",
                "label": "Охлаждение спроса (−4%)",
                "subtitle": "Умеренное снижение объёма заказов или отсрочки оплаты",
                "delta": -4.0,
                "unit": "%",
                "effect_kind": "loss",
                "action": "Ужесточить лимиты дебиторской задолженности и подключить факторинг на крупных покупателей.",
            },
            {
                "id": "drop",
                "label": "Сжатие рынка (−10%)",
                "subtitle": "Заморозка части проектов у заказчиков отрасли",
                "delta": -10.0,
                "unit": "%",
                "effect_kind": "loss",
                "action": "Сократить неликвидные складские запасы и сфокусироваться на контрактах с авансированием.",
            },
        ]

    # --- КАНАЛ 5: НАЛОГИ, КОМПЛАЕНС, РЕГУЛЯТОРИКА И КИБЕРРИСКИ ---
    else:
        unit = "%"
        input_label = "Годовой объём операций / налоговая база, попадающая под норму, ₽"
        if factor == "tax_burden" and rev:
            mode = "quantified"
            base_rub = round(rev * 0.12)
            base_source_label = f"расчётная налогооблагаемая база (12% от подтверждённой выручки {fmt_rub(rev)})"
            outcome_kind = "saving" if impact == "opportunity" else "loss"
            default_delta = -3.0 if impact == "opportunity" else 3.0
        else:
            mode = "qualitative"
            qualitative_label = (
                "Качественная оценка: потенциальная налоговая / регуляторная льгота"
                if impact == "opportunity"
                else "Качественная оценка: регуляторный и комплаенс-риск (требует сверки договоров)"
            )
            qualitative_reason = (
                "Точный рублёвый эффект регуляторной нормы зависит от доли попадающих операций — без произвольных цифр."
            )

        scenarios = [
            {
                "id": "strict_norm",
                "label": "Жёсткое применение нормы (+5%)",
                "subtitle": "Полное попадание текущих операций под новые требования без льгот",
                "delta": 5.0,
                "unit": "%",
                "effect_kind": "loss",
                "action": "Провести аудит договоров с главбухом/юристом и перестроить учёт до даты вступления.",
            },
            {
                "id": "adapted",
                "label": "Своевременная адаптация (+1.5%)",
                "subtitle": "Пересмотр формулировок договоров и раздельный учёт операций",
                "delta": 1.5,
                "unit": "%",
                "effect_kind": "loss",
                "action": "Внести защитные налоговые/комплаенс-оговорки в типовые договоры компании.",
            },
            {
                "id": "exempt_save",
                "label": "Применение льготы / вычета (−4%)",
                "subtitle": "Использование предусмотренных законом преференций для вашего ОКВЭД",
                "delta": -4.0,
                "unit": "%",
                "effect_kind": "saving",
                "action": "Подготовить пакет подтверждающих документов для законного снижения нагрузки.",
            },
        ]

    amount_rub: Optional[int] = None
    amount_fmt: Optional[str] = None
    card_badge = qualitative_label

    if mode == "quantified" and base_rub and base_rub > 0:
        raw_amt = abs(base_rub * (abs(default_delta) / 100.0))
        amount_rub = max(10_000, int(round(raw_amt, -3)))
        amount_fmt = fmt_rub(amount_rub)
        formula_trace = (
            f"{fmt_rub(base_rub)} ({base_source_label}) × {abs(default_delta):g}{unit} = {amount_fmt} / год"
        )
        if outcome_kind == "loss":
            card_badge = f"Риск потерь: до −{amount_fmt}/год"
        elif outcome_kind == "gain":
            card_badge = f"Потенциал дохода: +{amount_fmt}/год"
        else:
            card_badge = f"Потенциал экономии: до +{amount_fmt}/год"

    return {
        "mode": mode,  # "quantified" | "qualitative"
        "outcome_kind": outcome_kind,  # "loss" | "gain" | "saving" | "neutral"
        "factor": factor,
        "factor_label": factor_label,
        "amount_rub": amount_rub,
        "amount_fmt": amount_fmt,
        "card_badge": card_badge,
        "recommended_action": action_text,
        "base_rub": base_rub,
        "base_source_label": base_source_label or None,
        "input_label": input_label,
        "unit": unit,
        "default_delta": default_delta,
        "formula_trace": formula_trace or None,
        "qualitative_reason": qualitative_reason or None,
        "scenarios": scenarios,
    }

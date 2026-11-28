"""
PDF-отчёты: разбор события и сводка за период. Строятся на сервере (reportlab), поэтому файл скачивается
сразу, без диалога печати браузера. Шрифт Carlito (SIL OFL, метрики Calibri) лежит в backend/assets/fonts:
кириллица не зависит от шрифтов системы, на которой запущен сервис.
"""

from __future__ import annotations

import io
from pathlib import Path
from xml.sax.saxutils import escape

from datetime import datetime

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Flowable, KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from .text_utils import is_cmi_boilerplate, tidy_quote

FONTS = Path(__file__).resolve().parents[2] / "assets" / "fonts"
RED, INK, MUTED, LINE = colors.HexColor("#EF3124"), colors.HexColor("#0B1F35"), colors.HexColor("#6F7A86"), colors.HexColor("#E3E6EA")
VIOLET, GREEN, AMBER = colors.HexColor("#6D2FD0"), colors.HexColor("#3C6A00"), colors.HexColor("#9A5A00")
IMPACT = {"risk": ("Риск", "#FFF0EE", "#D52B1E"), "opportunity": ("Возможность", "#EEF9D4", "#3C6A00"),
          "mixed": ("Риски и возможности", "#FFF3DC", "#9A5A00"), "watch": ("Под наблюдением", "#ECEEF1", "#3C4B5C")}
SEV = {"high": "высокая значимость", "medium": "средняя значимость", "low": "низкая значимость"}
CONF = {"high": "высокая", "medium": "средняя", "low": "низкая"}
OWNER = {"cfo": "Финдиректор", "treasurer": "Казначейство", "ceo": "Гендиректор", "accountant": "Главбух", "owner": "Собственник"}
ORIGIN = {"fact": ("Факт", "#3C4B5C"), "bank": ("Альфа-Банк", "#D52B1E"), "ai": ("Вывод AI", "#6D2FD0")}

_ready = False



def _href(url) -> str:
    """Ссылка в PDF: только http(s), кавычки экранированы (атрибут в одинарных кавычках)."""
    u = str(url or "").strip()
    return escape(u, {"'": "&apos;", '"': "&quot;"}) if u.lower().startswith(("http://", "https://")) else ""

def _fonts() -> None:
    global _ready
    if _ready:
        return
    for name, f in (("Carlito", "Carlito-Regular.ttf"), ("Carlito-Bold", "Carlito-Bold.ttf"), ("Carlito-Italic", "Carlito-Italic.ttf")):
        pdfmetrics.registerFont(TTFont(name, str(FONTS / f)))
    pdfmetrics.registerFontFamily("Carlito", normal="Carlito", bold="Carlito-Bold", italic="Carlito-Italic", boldItalic="Carlito-Bold")
    _ready = True


def _styles() -> dict[str, ParagraphStyle]:
    base = dict(fontName="Carlito", textColor=INK, alignment=TA_LEFT, wordWrap="CJK" if False else None)
    base.pop("wordWrap")
    return {
        "title": ParagraphStyle("title", fontSize=19, leading=23, fontName="Carlito-Bold", textColor=INK, spaceAfter=6),
        "meta": ParagraphStyle("meta", fontSize=9.5, leading=13, fontName="Carlito", textColor=MUTED, spaceAfter=8),
        "h2": ParagraphStyle("h2", fontSize=13, leading=16, fontName="Carlito-Bold", textColor=INK, spaceBefore=12, spaceAfter=5),
        "body": ParagraphStyle("body", fontSize=10.5, leading=15, fontName="Carlito", textColor=INK, spaceAfter=3),
        "item": ParagraphStyle("item", fontSize=10.5, leading=15, fontName="Carlito", textColor=INK, leftIndent=10, bulletIndent=0, spaceAfter=4),
        "small": ParagraphStyle("small", fontSize=9, leading=12.5, fontName="Carlito", textColor=MUTED, spaceAfter=2),
        "quote": ParagraphStyle("quote", fontSize=10.5, leading=15, fontName="Carlito-Italic", textColor=INK, leftIndent=10, spaceAfter=2),
        "src": ParagraphStyle("src", fontSize=9.5, leading=13, fontName="Carlito", textColor=INK, leftIndent=18, firstLineIndent=-18, spaceAfter=4),
    }


def _p(text: str) -> str:
    return escape(str(text or "")).replace("\n", "<br/>")


class _Cites:
    """Нумерация источников по порядку первого упоминания — как на экране."""
    def __init__(self):
        self.map: dict[str, int] = {}

    def __call__(self, ids) -> str:
        nums = []
        for i in dict.fromkeys(ids or []):
            self.map.setdefault(i, len(self.map) + 1)
            nums.append(self.map[i])
        return (" <font size=7 color='#6D2FD0'><super>" + ",".join(f"[{n}]" for n in sorted(nums)) + "</super></font>") if nums else ""


def _tag(label: str, bg: str, fg: str) -> Table:
    t = Table([[Paragraph(f"<font color='{fg}' size=8.5><b>{_p(label.upper())}</b></font>", ParagraphStyle("t", fontName="Carlito-Bold", fontSize=8.5, leading=10))]])
    t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), colors.HexColor(bg)), ("LEFTPADDING", (0, 0), (-1, -1), 6),
                           ("RIGHTPADDING", (0, 0), (-1, -1), 6), ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3)]))
    return t


def _badges(items: list[tuple[str, str, str]]) -> Table:
    t = Table([[_tag(*i) for i in items]], hAlign="LEFT", colWidths=[None] * len(items))
    t.setStyle(TableStyle([("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 5), ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]))
    return t


def _origin(o: str) -> str:
    lbl, col = ORIGIN.get(o, ORIGIN["ai"])
    return f"<font color='{col}' size=8><b>{lbl.upper()}</b></font> "


def _sources_block(S: dict, cites: _Cites, st: dict, title: str = "Источники"):
    if not cites.map:
        return []
    rows = [Paragraph(title, st["h2"])]
    for key, n in sorted(cites.map.items(), key=lambda x: x[1]):
        s = S.get(key) or {}
        line = f"<b>[{n}]</b> {_p(s.get('title') or key)}"
        meta = " · ".join(x for x in [s.get("source") or s.get("kind_label"), str(s.get("date") or "")[:10]] if x)
        if meta:
            line += f" <font color='#6F7A86'>({_p(meta)})</font>"
        if _href(s.get("link")):
            line += f" <link href='{_href(s['link'])}' color='#EF3124'>оригинал</link>"
        rows.append(Paragraph(line, st["src"]))
    return rows


def _page(title_left: str):
    def draw(canv, doc):
        canv.saveState()
        w, h = A4
        canv.setFillColor(RED)
        canv.rect(0, h - 5 * mm, w, 5 * mm, stroke=0, fill=1)
        canv.setFont("Carlito-Bold", 9)
        canv.setFillColor(INK)
        canv.drawString(18 * mm, h - 11 * mm, "Альфа-Бизнес · Бизнес-радар")
        canv.setFont("Carlito", 9)
        canv.setFillColor(MUTED)
        canv.drawRightString(w - 18 * mm, h - 11 * mm, title_left)
        canv.setStrokeColor(LINE)
        canv.line(18 * mm, 14 * mm, w - 18 * mm, 14 * mm)
        canv.setFont("Carlito", 8)
        canv.drawString(
            18 * mm,
            9.5 * mm,
            "Выводы ИИ не являются официальной позицией Альфа-Банка или индивидуальной инвестиционной рекомендацией.",
        )
        canv.drawRightString(w - 18 * mm, 9.5 * mm, f"Стр. {doc.page}")
        canv.restoreState()
    return draw


def _build(story: list, header_right: str) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=20 * mm, bottomMargin=20 * mm,
                            title="Альфа-Бизнес · Бизнес-радар", author="Q-Leap")
    draw = _page(header_right)
    doc.build(story, onFirstPage=draw, onLaterPages=draw)
    return buf.getvalue()


def _accent_card(
    eyebrow: str,
    body_flowables: list,
    *,
    accent: str = "#EF3124",
    bg: str = "#F7F8FA",
    eyebrow_color: str = "#EF3124",
) -> Table:
    """Корпоративная карточка с тонкой цветной полосой слева (стиль Альфа-Бизнес)."""
    head = Paragraph(
        f"<font color='{eyebrow_color}' size=8.5><b>{_p(eyebrow.upper())}</b></font>",
        ParagraphStyle("card_eye", fontName="Carlito-Bold", fontSize=8.5, leading=11, spaceAfter=4),
    )
    t = Table([["", [head, *body_flowables]]], colWidths=[3.0 * mm, 171.0 * mm])
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (0, 0), colors.HexColor(accent)),
        ("BACKGROUND", (1, 0), (1, 0), colors.HexColor(bg)),
        ("LEFTPADDING", (0, 0), (0, 0), 0),
        ("RIGHTPADDING", (0, 0), (0, 0), 0),
        ("LEFTPADDING", (1, 0), (1, 0), 11),
        ("RIGHTPADDING", (1, 0), (1, 0), 11),
        ("TOPPADDING", (1, 0), (1, 0), 9),
        ("BOTTOMPADDING", (1, 0), (1, 0), 9),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
    ]))
    return t


# --------------------------------------------------------------------------- #
def insight_pdf(d: dict) -> bytes:
    _fonts()
    st = _styles()
    cites = _Cites()
    ev, c = d.get("event") or {}, d.get("company") or {}
    imp = IMPACT.get(d.get("impact"), IMPACT["watch"])
    created = str(d.get("created_at") or "")[:16].replace("T", " ")
    S = {}
    for k, v in (d.get("evidence") or {}).items():
        S[k] = {
            "title": v.get("title"),
            "date": v.get("date"),
            "link": v.get("link"),
            "source": {
                "news": "Новость",
                "related_news": "Связанная новость",
                "bank_research": "Аналитика Альфа-Банка",
                "company": "Данные о компании",
                "exposure": "Модель экспозиций",
                "counterparty": "Платёжные связи",
            }.get(v.get("type"), ""),
        }

    bs = d.get("business_signal") or {}
    comp_label = c.get("demo_label") or c.get("okved") or c.get("id") or "компании"
    horizon_clean = str(d.get("horizon") or "").split("(")[0].strip()
    eff_dates = [x for x in (ev.get("effective_dates") or []) if x]
    if bs.get("effective_date") and bs["effective_date"] not in eff_dates:
        eff_dates.insert(0, bs["effective_date"])

    # 1. Верхние бейджи (без «низкая значимость» и визуального шума)
    badge_items: list[tuple[str, str, str]] = [(imp[0], imp[1], imp[2])]
    if eff_dates:
        badge_items.append((f"С {_ru_day(eff_dates[0])}", "#FFF0EE", "#D52B1E"))
    if horizon_clean:
        badge_items.append((f"Горизонт: {horizon_clean}", "#F1F3F6", "#3C4B5C"))

    title_text = bs.get("headline") or d.get("headline") or ev.get("title") or "Разбор события"
    src_meta = " · ".join(
        x for x in [
            ev.get("source_tag") or "Источник СМИ",
            _ru_day(ev.get("published")) if ev.get("published") else "",
            comp_label[:56] if comp_label else "",
        ] if x
    )

    story: list = [
        _badges(badge_items),
        Spacer(1, 5),
        Paragraph(_p(title_text), st["title"]),
        Paragraph(_p(src_meta), st["meta"]),
    ]

    # 2. Блок «Ключевые тезисы» (3 пункта с жирными якорями — как на экране)
    wh = d.get("what_happened") or {}
    why_list = d.get("why_it_matters") or []
    tldr_rows: list = []
    if ev.get("title"):
        link_html = f" · <link href='{_href(ev['link'])}' color='#EF3124'>первоисточник</link>" if _href(ev.get("link")) else ""
        tldr_rows.append(Paragraph(f"<b>Что изменилось:</b> {_p(ev['title'])}{link_html}", st["body"]))
    impact_summary = bs.get("effect") or wh.get("summary") or (why_list[0].get("text") if why_list else "")
    if impact_summary:
        tldr_rows.append(Paragraph(f"<b>Влияние на бизнес:</b> {_p(impact_summary)}", st["body"]))
    basis = bs.get("basis") or (why_list[0].get("text") if why_list else "")
    if basis and basis.strip().lower() != str(impact_summary or "").strip().lower():
        tldr_rows.append(Paragraph(f"<b>Основание по профилю:</b> {_p(basis)}", st["body"]))
    if tldr_rows:
        story += [_accent_card("Главное по событию", tldr_rows, accent="#0B1F35", bg="#F6F7F9", eyebrow_color="#3C4B5C"), Spacer(1, 8)]

    # 3. Выделенный блок «Рекомендуемый шаг» (на первом экране PDF)
    actions = [a for a in (d.get("actions") or []) if not a.get("product")]
    products = [a for a in (d.get("actions") or []) if a.get("product")]
    if actions:
        top_a = actions[0]
        owner = OWNER.get(top_a.get("owner_role"), "Ответственному")
        step_body = [
            Paragraph(
                f"<b>{_p(owner)}:</b> {_p(top_a.get('text'))}{cites(top_a.get('evidence'))}",
                st["body"],
            )
        ]
        for extra_a in actions[1:4]:
            ex_owner = OWNER.get(extra_a.get("owner_role"), "")
            tag = f" <font size=9 color='#6F7A86'>[{_p(ex_owner)}]</font>" if ex_owner else ""
            step_body.append(
                Paragraph(f"{_p(extra_a.get('text'))}{cites(extra_a.get('evidence'))}{tag}", st["item"], bulletText="•")
            )
        for prod in products[:2]:
            step_body.append(
                Paragraph(
                    f"<font color='#EF3124' size=8.5><b>ИНСТРУМЕНТ АЛЬФА-БАНКА</b></font> {_p(prod['product'])}",
                    st["item"],
                    bulletText="•",
                )
            )
        story += [
            KeepTogether([_accent_card("Рекомендуемый следующий шаг", step_body, accent="#EF3124", bg="#FFF6F5", eyebrow_color="#D52B1E")]),
            Spacer(1, 8),
        ]

    # 4. Позиция Альфа-Банка (ЦМИ) — поднята высоко и очищена от OCR-дисклеймеров
    bv = d.get("bank_view") or {}
    clean_bank_items = []
    for x in bv.get("items") or []:
        txt = tidy_quote(str(x.get("text") or ""))
        if len(txt) > 20 and not is_cmi_boilerplate(txt):
            clean_bank_items.append((txt, x.get("evidence") or []))
    if clean_bank_items:
        bank_body = []
        for txt, ev_ids in clean_bank_items[:2]:
            src_rec = next((S[i] for i in ev_ids if i in S and S[i].get("source") == "Аналитика Альфа-Банка"), None)
            bank_body.append(Paragraph(f"«{_p(txt)}»{cites(ev_ids)}", st["quote"]))
            if src_rec:
                src_line = " · ".join(z for z in [src_rec.get("title"), str(src_rec.get("date") or "")[:10]] if z)
                bank_body.append(Paragraph(_p(src_line), st["small"]))
        story += [
            KeepTogether([_accent_card("Позиция Альфа-Банка (ЦМИ)", bank_body, accent="#EF3124", bg="#F8F9FB", eyebrow_color="#EF3124")]),
            Spacer(1, 8),
        ]
    elif bv.get("note"):
        story += [Paragraph(_p(bv["note"]), st["small"]), Spacer(1, 4)]

    # 5. Контур влияния на бизнес
    if why_list:
        story.append(Paragraph("Контур влияния на бизнес", st["h2"]))
        for x in why_list:
            story.append(Paragraph(f"{_p(x.get('text'))}{cites(x.get('evidence'))}", st["item"], bulletText="•"))

    # 6. Риски и возможности (в 2 колонки, если есть оба блока)
    cons = d.get("consequences") or {}
    risks = cons.get("risks") or []
    opps = cons.get("opportunities") or []
    if risks or opps:
        story.append(Paragraph("Риски и возможности", st["h2"]))

        def _col_flows(title_col: str, color_hex: str, rows: list[dict]) -> list:
            out = [Paragraph(f"<font color='{color_hex}'><b>{_p(title_col)}</b></font>", st["body"])]
            for x in rows:
                extra = ""
                if x.get("mechanism"):
                    extra = f"<br/><font size=8.5 color='#6F7A86'>{_p(x['mechanism'])}</font>"
                out.append(Paragraph(f"{_p(x.get('text'))}{cites(x.get('evidence'))}{extra}", st["item"], bulletText="•"))
            return out

        if risks and opps:
            col_table = Table(
                [[_col_flows("Риски", "#D52B1E", risks), "", _col_flows("Возможности", "#2B7A0B", opps)]],
                colWidths=[84 * mm, 6 * mm, 84 * mm],
            )
            col_table.setStyle(TableStyle([
                ("BACKGROUND", (0, 0), (0, 0), colors.HexColor("#FFF7F6")),
                ("BACKGROUND", (2, 0), (2, 0), colors.HexColor("#F4FAF0")),
                ("LEFTPADDING", (0, 0), (0, 0), 9),
                ("RIGHTPADDING", (0, 0), (0, 0), 9),
                ("LEFTPADDING", (2, 0), (2, 0), 9),
                ("RIGHTPADDING", (2, 0), (2, 0), 9),
                ("TOPPADDING", (0, 0), (-1, -1), 8),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ]))
            story += [col_table, Spacer(1, 6)]
        elif risks:
            story.append(_accent_card("Риски", _col_flows("", "#D52B1E", risks)[1:], accent="#D52B1E", bg="#FFF7F6", eyebrow_color="#D52B1E"))
            story.append(Spacer(1, 6))
        elif opps:
            story.append(_accent_card("Возможности", _col_flows("", "#2B7A0B", opps)[1:], accent="#2B7A0B", bg="#F4FAF0", eyebrow_color="#2B7A0B"))
            story.append(Spacer(1, 6))

    # 7. Сценарии развития
    if d.get("scenarios"):
        story.append(Paragraph("Сценарии развития", st["h2"]))
        scen_rows = []
        for s_ in d["scenarios"]:
            line = f"<b>{_p(s_.get('name'))}:</b> {_p(s_.get('trigger'))}"
            if s_.get("effect"):
                line += f" — {_p(s_['effect'])}"
            scen_rows.append(Paragraph(line, st["item"], bulletText="•"))
        story.extend(scen_rows)

    if wh.get("unknowns") or d.get("open_questions"):
        notes = list(wh.get("unknowns") or []) + list(d.get("open_questions") or [])
        story += [
            Spacer(1, 4),
            Paragraph("<b>Требует уточнения:</b> " + _p("; ".join(notes[:4])), st["small"]),
        ]

    # 8. Источники и доказательства
    story += _sources_block(S, cites, st, "Источники и доказательства")
    return _build(story, f"{c.get('id', '')} · {created}")


def brief_pdf(d: dict) -> bytes:
    _fonts()
    st = _styles()
    cites = _Cites()
    S = {}
    for k, e in (d.get("events") or {}).items():
        S[k] = {"title": e.get("title"), "date": e.get("published"), "link": e.get("link"), "source": e.get("source_tag")}
    for k, b in (d.get("bank") or {}).items():
        S[k] = {"title": b.get("title"), "date": b.get("date"), "source": "Аналитика Альфа-Банка"}
    w = d.get("window") or {}
    ref = lambda x: cites((x.get("events") or []) + (x.get("bank") or []))  # noqa: E731
    if (executive := d.get("executive")) and not any(d.get(section) for section in ("risks", "opportunities", "bank_view", "caveats")):
        story = [
            Paragraph("Короткая сводка", st["title"]),
            Paragraph(_p(f"{d.get('company_id', '')} · {str(d.get('period_label') or '')} · "
                         f"{str(w.get('from', ''))[:10]} — {str(w.get('to', ''))[:10]}"), st["meta"]),
            Paragraph(_p(executive["takeaway"]), st["body"]),
        ]
        if d.get("mode") == "deterministic":
            story.append(Paragraph("Сводка составлена на правилах", st["small"]))
        for card in executive["signals"]:
            impact = IMPACT.get(card["impact"], IMPACT["watch"])
            lines = [
                Spacer(1, 4), _badges([(impact[0], impact[1], impact[2])]),
                Spacer(1, 4), Paragraph(f"<b>{_p(card['headline'])}</b>", st["body"]),
                Paragraph(f"{_p(card['explanation'])}{ref(card)}", st["body"]),
            ]
            if card.get("effective_date"):
                lines.append(Paragraph(_p(f"Срок {_ru_day(card['effective_date'])}"), st["small"]))
            if step := card.get("next_step"):
                owner = OWNER.get(step.get("owner_role"), "Что поручить")
                lines.append(Paragraph(f"<b>{_p(owner)}</b> {_p(step['text'])}", st["body"]))
            story.append(KeepTogether(lines))
            for bank_id in card.get("bank") or []:
                report = (d.get("bank") or {}).get(bank_id)
                if report:
                    story.append(Paragraph(
                        f"{_origin('bank')}{_p(report.get('quote'))}{cites([bank_id])}", st["small"],
                    ))
            for note in card.get("limitations") or []:
                story.append(Paragraph(_p(note), st["small"]))
        story += _sources_block(S, cites, st, "Источники сводки")
        return _build(story, f"{d.get('company_id', '')} · {str(d.get('generated_at') or '')[:10]}")
    story = [Paragraph(_p(d.get("headline")), st["title"]),
             Paragraph(_p(f"Сводка за период: {str(d.get('period_label') or '').lower()} · {d.get('company_id', '')} · "
                          f"{str(w.get('from', ''))[:16].replace('T', ' ')} — {str(w.get('to', ''))[:16].replace('T', ' ')}"), st["meta"]),
             Paragraph(_p(d.get("overview")), st["body"])]
    if d.get("mode") == "deterministic":
        story.append(Paragraph("Сводка составлена на правилах", st["small"]))
    for t in d.get("themes") or []:
        imp = IMPACT.get(t.get("impact"), IMPACT["watch"])
        story.append(KeepTogether([Spacer(1, 4), _badges([(imp[0], imp[1], imp[2])]), Spacer(1, 3),
                                   Paragraph(f"<b>{_p(t.get('title'))}</b>", st["body"]),
                                   Paragraph(f"{_p(t.get('text'))}{ref(t)}", st["body"])]))
    for key, label, origin in (("risks", "Риски", "ai"), ("opportunities", "Возможности", "ai"), ("bank_view", "Позиция Альфа-Банка", "bank")):
        xs = d.get(key) or []
        if xs:
            story.append(Paragraph(label, st["h2"]))
            for x in xs:
                story.append(Paragraph(f"{_origin(origin)}{_p(x.get('text'))}{ref(x)}", st["item"], bulletText="•"))
    if d.get("actions"):
        story.append(Paragraph("Что сделать", st["h2"]))
        for a in d["actions"]:
            owner = OWNER.get(a.get("owner_role"), "")
            story.append(Paragraph(f"{_p(a.get('text'))}{ref(a)} <font size=9 color='#6F7A86'>[{owner}{', в первую очередь' if a.get('priority') == 'high' else ''}]</font>", st["item"], bulletText="•"))
    for cav in d.get("caveats") or []:
        story.append(Paragraph(_p(cav), st["small"]))
    story += _sources_block(S, cites, st, "Источники сводки")
    return _build(story, f"{d.get('company_id', '')} · {str(d.get('generated_at') or '')[:16].replace('T', ' ')}")


_DG = (
    ("risk", "Риски", "#EF3124"),
    ("opportunity", "Возможности", "#2B9A3E"),
    ("mixed", "Риски и возможности", "#F0A000"),
    ("watch", "Под наблюдением", "#8A96A3"),
)
_MONTHS = "января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split()


def _ru_day(iso) -> str:
    s = str(iso or "")[:10]
    try:
        y, m, d = s.split("-")
        return f"{int(d)} {_MONTHS[int(m) - 1]} {y}"
    except (ValueError, IndexError):
        return s


def _clip(text: str, n: int = 180) -> str:
    text = " ".join(str(text or "").split())
    if len(text) <= n:
        return text
    cut = text[:n].rsplit(" ", 1)[0]
    return (cut or text[:n]).rstrip(".,;:") + "…"


def _plural(n: int, a: str, b: str, c: str) -> str:
    m, k = n % 100, n % 10
    word = c if 10 < m < 20 else a if k == 1 else b if 2 <= k <= 4 else c
    return f"{n} {word}"


class _Donut(Flowable):
    """Кольцевая диаграмма распределения событий и легенда справа."""

    def __init__(self, slices: list[tuple[str, str, int]]):
        super().__init__()
        self.slices = [(lbl, col, n) for lbl, col, n in slices if n > 0]
        self.width = 174 * mm
        self.height = 48 * mm

    def draw(self):
        c = self.canv
        cx, cy, r = 24 * mm, 24 * mm, 16 * mm
        total = sum(n for _, _, n in self.slices)
        c.setLineWidth(7 * mm)
        c.setLineCap(0)
        if not total:
            c.setStrokeColor(LINE)
            c.circle(cx, cy, r, stroke=1, fill=0)
        elif len(self.slices) == 1:
            c.setStrokeColor(colors.HexColor(self.slices[0][1]))
            c.circle(cx, cy, r, stroke=1, fill=0)
        else:
            start, gap = 90.0, 3.0
            for _, col, n in self.slices:
                extent = -360.0 * n / total
                c.setStrokeColor(colors.HexColor(col))
                c.arc(cx - r, cy - r, cx + r, cy + r, start - gap / 2, extent + gap)
                start += extent
        c.setFillColor(INK)
        c.setFont("Carlito-Bold", 16)
        c.drawCentredString(cx, cy + 1.2 * mm, str(total))
        c.setFillColor(MUTED)
        c.setFont("Carlito", 7.5)
        c.drawCentredString(cx, cy - 3.2 * mm, "событий" if total != 1 else "событие")
        y = self.height - 10 * mm
        shown = self.slices or [("Событий за период нет", "#8A96A3", 0)]
        for lbl, col, n in shown:
            c.setFillColor(colors.HexColor(col))
            c.roundRect(56 * mm, y, 3.4 * mm, 3.4 * mm, 0.7 * mm, stroke=0, fill=1)
            c.setFillColor(INK)
            c.setFont("Carlito", 10.5)
            c.drawString(62 * mm, y + 0.3 * mm, lbl)
            c.setFont("Carlito-Bold", 11)
            c.drawRightString(168 * mm, y + 0.2 * mm, str(n))
            y -= 9 * mm


def _stat_boxes(items: list[tuple[str, str, str]], st: dict) -> Table:
    cells = []
    for num, label, col in items:
        cells.append([
            Paragraph(f"<font color='{col}' size='16'><b>{_p(num)}</b></font>", st["body"]),
            Paragraph(_p(label), st["small"]),
        ])
    t = Table([cells], colWidths=[42.5 * mm] * 4)
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F4F6F8")),
        ("BOX", (0, 0), (-1, -1), 0, colors.white),
        ("LINEAFTER", (0, 0), (-2, -1), 3, colors.white),
        ("LEFTPADDING", (0, 0), (-1, -1), 8),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 8),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
    ]))
    return t


def _bar_card(title: str, meta: str, color: str, st: dict) -> Table:
    body = [Paragraph(f"<b>{_p(title)}</b>", st["body"])]
    if meta:
        body.append(Paragraph(_p(meta), st["small"]))
    t = Table([["", body]], colWidths=[2.6 * mm, 168 * mm])
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (0, 0), colors.HexColor(color)),
        ("BACKGROUND", (1, 0), (1, 0), colors.HexColor("#F4F6F8")),
        ("LEFTPADDING", (0, 0), (0, 0), 0),
        ("RIGHTPADDING", (0, 0), (0, 0), 0),
        ("LEFTPADDING", (1, 0), (1, 0), 8),
        ("RIGHTPADDING", (1, 0), (1, 0), 8),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
    ]))
    return t


def digest_pdf(d: dict) -> bytes:
    """Дайджест за день или неделю: кольцевая диаграмма, цифры, главное, сроки и прогнозы банка."""
    _fonts()
    st = _styles()
    c = d.get("counts") or {}
    company = d.get("company") or {}
    period = "за день" if d.get("period") == "day" else "за неделю"
    name = company.get("okved") or company.get("id") or ""
    parts = [f"{label.lower()} — {c.get(key, 0)}" for key, label, _ in _DG if c.get(key)]
    if d.get("quiet"):
        lead = "За период значимых для компании событий не было — менять планы не нужно. Ниже — что остаётся в фокусе."
        bag: dict[str, int] = {}
        for t in d.get("top") or []:
            bag[t.get("impact") or "watch"] = bag.get(t.get("impact") or "watch", 0) + 1
        slices = [(label, col, bag.get(key, 0)) for key, label, col in _DG]
    else:
        text = ", ".join(parts)
        lead = (text[:1].upper() + text[1:] + ". ") if text else ""
        if d.get("focus"):
            lead += f"Фокус для роли «{d.get('role_label', '')}»: {d.get('focus')}."
        slices = [(label, col, int(c.get(key) or 0)) for key, label, col in _DG]
    created = datetime.now().strftime("%d.%m.%Y")
    story = [
        Paragraph(_p(f"Дайджест {period}"), st["title"]),
        Paragraph(_p(f"{name} · {company.get('id', '')} · {d.get('role_label', '')} · {created}"), st["meta"]),
        _Donut(slices),
        Spacer(1, 2 * mm),
        Paragraph(_p(lead), st["body"]),
        Spacer(1, 2 * mm),
        _stat_boxes([
            (str(int(c.get("risk") or 0) + int(c.get("mixed") or 0)), "риски", "#EF3124"),
            (str(int(c.get("opportunity") or 0)), "возможности", "#2B9A3E"),
            (str(int(c.get("watch") or 0)), "под наблюдением", "#5C6B7A"),
            (str(len(d.get("dates") or [])), "сроки", "#0B1F35"),
        ], st),
    ]
    colors_by = {k: col for k, _, col in _DG}
    labels = {k: lab for k, lab, _ in _DG}
    story.append(Paragraph("Главное", st["h2"]))
    top = d.get("top") or []
    if not top:
        story.append(Paragraph("Событий нет.", st["small"]))
    for t in top:
        imp = t.get("impact") or "watch"
        meta = " · ".join(x for x in [
            labels.get(imp, ""),
            f"значимость {t['relevance']}" if t.get("relevance") is not None else "",
            _ru_day(t.get("published")),
            "демо" if t.get("demo") else "",
            _clip(t.get("why") or ""),
        ] if x)
        story.append(Spacer(1, 1.5 * mm))
        story.append(_bar_card(t.get("title") or "", meta, colors_by.get(imp, "#8A96A3"), st))
    if d.get("dates"):
        story.append(Paragraph("Сроки", st["h2"]))
        for x in d["dates"]:
            story.append(Paragraph(
                f"<b>{_p(_ru_day(x.get('date')))}</b> — через {_plural(int(x.get('days') or 0), 'день', 'дня', 'дней')}: {_p(x.get('title'))}",
                st["item"], bulletText="•"))
    if d.get("stories"):
        story.append(Paragraph("Сюжеты из нескольких источников", st["h2"]))
        for x in d["stories"]:
            src = ", ".join(x.get("sources") or [])
            story.append(Paragraph(f"<b>{_p(x.get('title'))}</b>" + (f"<br/><font size='9' color='#6F7A86'>{_p(src)}</font>" if src else ""), st["item"], bulletText="•"))
    if d.get("bank_revisions"):
        story.append(Paragraph("Альфа-Банк пересмотрел прогнозы", st["h2"]))
        for x in d["bank_revisions"]:
            meta = " · ".join(p for p in [x.get("title"), str(x.get("date") or "")[:10]] if p)
            story.append(Spacer(1, 1.5 * mm))
            story.append(_bar_card(x.get("topic") or "Прогноз", f"«{x.get('quote') or ''}»" + (f" — {meta}" if meta else ""), "#EF3124", st))
    story.append(Spacer(1, 4 * mm))
    story.append(Paragraph("Подготовлено сервисом «Бизнес-радар» Альфа-Бизнес. Не является инвестиционной рекомендацией.", st["small"]))
    return _build(story, f"{company.get('id', '')} · {created}")

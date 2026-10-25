"""
PDF-отчёты: разбор события и сводка за период. Строятся на сервере (reportlab), поэтому файл скачивается
сразу, без диалога печати браузера. Шрифт Carlito (SIL OFL, метрики Calibri) лежит в backend/assets/fonts:
кириллица не зависит от шрифтов системы, на которой запущен сервис.
"""

from __future__ import annotations

import io
from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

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
        canv.drawString(18 * mm, 9.5 * mm, "Выводы AI требуют проверки по источникам.")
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
        S[k] = {"title": v.get("title"), "date": v.get("date"), "link": v.get("link"),
                "source": {"news": "Новость", "related_news": "Связанная новость", "bank_research": "Аналитика Альфа-Банка",
                           "company": "Данные о компании", "exposure": "Модель экспозиций", "counterparty": "Платёжные связи"}.get(v.get("type"), "")}
    story = [Paragraph(_p(d.get("headline")), st["title"]),
             Paragraph(_p(f"{c.get('id', '')} · {c.get('okved', '')} · {d.get('role_label', '')} · {created}"), st["meta"]),
             _badges([(imp[0], imp[1], imp[2]), (SEV.get(d.get("severity"), ""), "#ECEEF1", "#3C4B5C"),
                      (f"Горизонт: {d.get('horizon', '')}", "#ECEEF1", "#3C4B5C"),
                      (f"Уверенность: {CONF.get((d.get('confidence') or {}).get('level'), '')}", "#ECEEF1", "#3C4B5C")]),
             Spacer(1, 6)]
    if ev.get("title"):
        src = f"{_p(ev.get('source_tag') or '')}, {_p(str(ev.get('published') or '')[:10])}"
        link = f" · <link href='{_href(ev['link'])}' color='#EF3124'>читать оригинал новости</link>" if _href(ev.get("link")) else ""
        story.append(Paragraph(f"<b>Событие:</b> {_p(ev['title'])} <font color='#6F7A86'>({src})</font>{link}", st["body"]))

    wh = d.get("what_happened") or {}
    story += [Paragraph("1. Что произошло", st["h2"]), Paragraph(_p(wh.get("summary")), st["body"])]
    for x in wh.get("facts") or []:
        story.append(Paragraph(f"{_origin(x.get('origin', 'fact'))}{_p(x.get('text'))}{cites(x.get('evidence'))}", st["item"], bulletText="•"))
    if wh.get("unknowns"):
        story.append(Paragraph("Не известно из источника: " + _p("; ".join(wh["unknowns"])), st["small"]))

    story.append(Paragraph(f"2. Почему это важно для {_p(c.get('id', ''))}", st["h2"]))
    for x in d.get("why_it_matters") or []:
        story.append(Paragraph(f"{_origin(x.get('origin', 'ai'))}{_p(x.get('text'))}{cites(x.get('evidence'))}", st["item"], bulletText="•"))

    cons = d.get("consequences") or {}
    story.append(Paragraph("3. Какие последствия возможны", st["h2"]))
    for key, label in (("risks", "Риски"), ("opportunities", "Возможности")):
        xs = cons.get(key) or []
        if xs:
            story.append(Paragraph(f"<b>{label}</b>", st["body"]))
            for x in xs:
                extra = f"<br/><font size=9 color='#6F7A86'>Механизм: {_p(x['mechanism'])}{'. Горизонт: ' + _p(x['horizon']) if x.get('horizon') else ''}</font>" if x.get("mechanism") else ""
                story.append(Paragraph(f"{_origin(x.get('origin', 'ai'))}{_p(x.get('text'))}{cites(x.get('evidence'))}{extra}", st["item"], bulletText="•"))
    if d.get("scenarios"):
        story.append(Paragraph("<b>Сценарии</b>", st["body"]))
        for s_ in d["scenarios"]:
            story.append(Paragraph(f"<b>{_p(s_.get('name'))}:</b> {_p(s_.get('trigger'))}{(' ' + _p(s_['effect'])) if s_.get('effect') else ''}", st["item"], bulletText="•"))

    story.append(Paragraph("4. Что можно сделать", st["h2"]))
    for a in d.get("actions") or []:
        if a.get("product"):
            story.append(Paragraph(f"<font color='#EF3124' size=8><b>ПРЕДЛОЖЕНИЕ АЛЬФА-БАНКА</b></font> {_p(a['product'])}", st["item"], bulletText="•"))
            continue
        owner = OWNER.get(a.get("owner_role"), "")
        prio = ", в первую очередь" if a.get("priority") == "high" else ""
        story.append(Paragraph(f"{_p(a.get('text'))}{cites(a.get('evidence'))} <font size=9 color='#6F7A86'>[{owner}{prio}]</font>", st["item"], bulletText="•"))
    if d.get("open_questions"):
        story.append(Paragraph("Стоит уточнить: " + _p("; ".join(d["open_questions"])), st["small"]))

    story.append(Paragraph("5. Как это оценивает Альфа-Банк", st["h2"]))
    bv = d.get("bank_view") or {}
    for x in bv.get("items") or []:
        story.append(Paragraph(f"«{_p(x.get('text'))}»{cites(x.get('evidence'))}", st["quote"]))
    if not bv.get("items"):
        story.append(Paragraph(_p(bv.get("note") or "Актуальной аналитики банка по теме нет."), st["small"]))
    elif bv.get("note"):
        story.append(Paragraph(_p(bv["note"]), st["small"]))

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
    story = [Paragraph(_p(d.get("headline")), st["title"]),
             Paragraph(_p(f"Сводка за период: {str(d.get('period_label') or '').lower()} · {d.get('company_id', '')} · "
                          f"{str(w.get('from', ''))[:16].replace('T', ' ')} — {str(w.get('to', ''))[:16].replace('T', ' ')}"), st["meta"]),
             Paragraph(f"{_origin('ai')}{_p(d.get('overview'))}", st["body"])]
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

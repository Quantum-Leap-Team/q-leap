"""Сравнение рекомендаций на фиксированной разметке реальных новостей из архива.

Передайте --repo с путём к чистому checkout базовой версии, чтобы сравнить выдачу.
Параметр --visible проверяет карточки в обычной ленте после объединения сюжетов.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from contextlib import redirect_stdout
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
LABELED_AS_OF = datetime(2026, 10, 24, 10, 24, 32)

# ID закрепляют одну и ту же пару «профиль × публикация» во всех прогонах.
CASES = [
    ("Металлургия", "U_240816", "ev_8d5fd8ba78", False, "Кинопрокат не связан с рынком металла"),
    ("Металлургия", "U_240816", "ev_0176962b32", False, "Локализация препаратов в другой подотрасли"),
    ("Автоперевозки", "U_3263", "ev_7537b341d7", False, "Сбор на буровое оборудование"),
    ("Автоперевозки", "U_3263", "ev_1fc729d193", False, "Санкции США на российские энергоносители без связи с перевозчиком"),
    ("Фармдистрибуция", "U_10529", "ev_76e6a90040", False, "Общие правила торговых площадок"),
    ("Фармдистрибуция", "U_10529", "ev_ffdc6ae9e9", False, "Иностранная ставка без экспозиции в Турции"),
    ("Оптовая торговля", "U_408263", "ev_905efeaa3e", False, "ВВП Франции без экспозиции во Франции"),
    ("Оптовая торговля", "U_408263", "ev_abe6bf3ad0", False, "Межбанковский своп в юанях без расчётов в CNY"),
    ("Интернет-торговля", "U_187823", "ev_1fc729d193", False, "Импорт нефти не относится к ассортименту магазина"),
    ("Производство оборудования", "U_213930", "ev_de7e4c693d", False, "Торговый тариф между США и Канадой"),
    ("Производство оборудования", "U_213930", "ev_7537b341d7", True, "Утильсбор для оборудования из отрасли компании"),
    ("Автоперевозки", "U_3263", "ev_eeb23d07d4", True, "Изменение условий утильсбора влияет на стоимость автопарка"),
    ("Фармдистрибуция", "U_10529", "ev_0176962b32", True, "Российская локализация лекарственного производства"),
    ("Интернет-торговля", "U_187823", "ev_76e6a90040", True, "Качество товаров на маркетплейсах"),
    ("Девелопмент", "U_408046", "ev_ca0ca2ccb0", True, "Объём льготной ипотеки влияет на спрос на жильё"),
    ("Металлургия", "U_240816", "ev_8be2f08bc3", True, "Решение Банка России влияет на стоимость финансирования"),
    ("Розничная торговля моторным топливом", "U_19717", "ev_ebe9d3904d", True, "Отмена лимитов влияет на продажи топлива"),
]


def evaluate(*, visible: bool = False) -> dict:
    from backend.src.core import feed
    from backend.src.core.events import parse_date
    from backend.src.core.news_service import all_events

    events = all_events(include_demo=False)
    by_id = {e["id"]: e for e in events}
    absent = {event_id for _, _, event_id, _, _ in CASES if event_id not in by_id}
    if absent:
        raise RuntimeError(f"В архиве нет размеченных событий: {', '.join(sorted(absent))}")
    anchor = max(d for e in events if (d := parse_date(e.get("published"))))
    rows = []
    feeds = {}
    top_three = {}
    with patch.object(feed, "now_utc", return_value=anchor):
        for profile, uid, event_id, relevant, reason in CASES:
            if uid not in feeds:
                items = feed.company_feed(uid, "cfo", "week", limit=len(events), demo=False,
                                          collapse_stories=visible)["items"]
                feeds[uid] = {x["event"]["id"]: x for x in items}
                top_three[uid] = [
                    {"id": x["event"]["id"], "title": x["event"]["title"], "relevance": x["relevance"],
                     "factor": next((r["factor"] for r in x["reasons"] if r["type"] == "factor"), None)}
                    for x in items[:3]
                ]
            shown = feeds[uid].get(event_id)
            rows.append({
                "profile": profile,
                "company_id": uid,
                "event_id": event_id,
                "title": by_id[event_id]["title"],
                "relevant": relevant,
                "label_reason": reason,
                "rank": shown["rank"] if shown else None,
                "relevance": shown["relevance"] if shown else None,
            })
    return {
        "archive_size": len(events),
        "as_of_utc": anchor.isoformat(),
        "profiles": len(feeds),
        "labeled_pairs": len(rows),
        "irrelevant_shown": sum(not row["relevant"] and row["rank"] is not None for row in rows),
        "irrelevant_in_top5": sum(not row["relevant"] and 1 <= (row["rank"] or 0) <= 5 for row in rows),
        "relevant_shown": sum(row["relevant"] and row["rank"] is not None for row in rows),
        "relevant_in_top5": sum(row["relevant"] and 1 <= (row["rank"] or 0) <= 5 for row in rows),
        "collapsed_stories": visible,
        "top3_by_company": top_three,
        "cases": rows,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=ROOT)
    parser.add_argument("--visible", action="store_true", help="проверить ленту с объединёнными сюжетами")
    args = parser.parse_args()
    sys.path.insert(0, str(args.repo.resolve()))
    with TemporaryDirectory() as runtime:
        os.environ.update(QLEAP_DENSE="0", QLEAP_OFFLINE="1", QLEAP_RSS_REFRESH_MIN="0", QLEAP_RUNTIME_DIR=runtime)
        from backend.src.core import news_service
        from backend.src.core.events import parse_date

        snapshot = Path(runtime) / "news_archive.jsonl"
        with news_service.RSS_ARCHIVE.open(encoding="utf-8") as archive, snapshot.open("w", encoding="utf-8") as out:
            for line in archive:
                try:
                    published = parse_date(json.loads(line).get("published"))
                except (AttributeError, ValueError):
                    continue
                if published and published <= LABELED_AS_OF:
                    out.write(line)
        with patch.object(news_service, "RSS_ARCHIVE", snapshot), redirect_stdout(sys.stderr):
            report = evaluate(visible=args.visible)
        print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()

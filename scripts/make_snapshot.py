"""
Снапшот ответов моделей для проверки без ключа LLM.

  ALPHA_API_KEY=... python scripts/make_snapshot.py            # топ-3 событий недели для компаний всех демо-учёток
  ALPHA_API_KEY=... python scripts/make_snapshot.py --events 5

Строит полные разборы на живых разрешённых моделях и кладёт их в data/snapshot/insights/.
Без ключа сервис отдаёт эти разборы для тех же компании, события и роли (с пометкой
«Сохранённый ответ модели»), а для новых запросов честно работает на правилах.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--events", type=int, default=3)
    ap.add_argument("--period", default="week")
    args = ap.parse_args()

    from backend.src.agent.insight_agent import SNAPSHOT_DIR, InsightAgent
    from backend.src.agent.llm import AgentLLM
    from backend.src.api.routes.v2.deps import demo_users
    from backend.src.core.context import build_context
    from backend.src.core.news_service import all_events
    from backend.src.core.periods import in_window, now_utc
    from backend.src.core.ranking import rank_events

    llm = AgentLLM()
    if not llm.available:
        print("Нужен ключ LLM: задайте ALPHA_API_KEY (и уберите QLEAP_OFFLINE).")
        return 1
    SNAPSHOT_DIR.mkdir(parents=True, exist_ok=True)
    events = in_window(all_events(include_demo=True), args.period, now_utc())
    done, seen = 0, set()
    for user in demo_users():
        for c in user["companies"]:
            key = (c["id"], user["role"])
            if key in seen:
                continue
            seen.add(key)
            for x in rank_events(build_context(c["id"], role=user["role"]), events)[: args.events]:
                res = InsightAgent(llm=AgentLLM()).run(c["id"], x["event"]["id"], role=user["role"], status="final")
                if res.get("mode") != "llm":
                    print(f"  пропуск (модель не ответила): {c['id']} · {x['event']['title'][:60]}")
                    continue
                (SNAPSHOT_DIR / f"{res['id']}.json").write_text(json.dumps(res, ensure_ascii=False, default=str), encoding="utf-8")
                done += 1
                print(f"  {c['id']} · {user['role']} · {x['event']['title'][:60]} → {res['usage']['cost_rub']} ₽")
    print(f"Готово: {done} разборов в {SNAPSHOT_DIR.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

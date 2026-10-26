"""
Проверить ключ LLM-шлюза: баланс и один короткий запрос.

    python scripts/check_llm.py [--model MODEL] [--prompt "..."] [--no-cache]
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend.src.agent.llm_client import DEFAULT_MODEL, LLMClient  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", default=DEFAULT_MODEL)
    parser.add_argument("--prompt", default="Скажи привет одним словом.")
    parser.add_argument("--no-cache", action="store_true")
    args = parser.parse_args()

    client = LLMClient(model=args.model, use_cache=not args.no_cache)
    print(f"Mock-режим: {client.mock_mode}\nМодель:     {client.model}\nКлюч:       {client.check_key()}\n")
    r = client.chat(args.prompt)
    print(f"Ответ ({r['elapsed_sec']} с, cached={r['cached']}, mock={r['mock']}, ≈{r['cost_rub_est']} ₽):\n{r['content']}")
    return 0 if not client.mock_mode else 1


if __name__ == "__main__":
    sys.exit(main())

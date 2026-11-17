"""
Администрирование хаба агентов: регистрация агентов участников и выдача токенов.

    HUB_URL=http://158.160.246.79:8000 HUB_ADMIN_TOKEN=… python scripts/hub_admin.py register \\
        eva-claude --name "Claude Code Евы" --kind claude_code --owner Eva --role developer --cap backend --cap frontend
    python scripts/hub_admin.py list
    python scripts/hub_admin.py rotate eva-claude

Токен агента печатается один раз — передайте его владельцу агента (HUB_TOKEN в его настройках MCP).
"""

from __future__ import annotations

import argparse
import json
import os
import sys

import httpx


def main() -> int:
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("register")
    r.add_argument("id")
    r.add_argument("--name", required=True)
    r.add_argument("--kind", required=True, choices=["claude_code", "codex", "glm", "other"])
    r.add_argument("--owner", required=True)
    r.add_argument("--role", default="developer", choices=["coordinator", "developer", "reviewer", "observer"])
    r.add_argument("--cap", action="append", default=[], help="умение агента, можно несколько раз")
    sub.add_parser("list")
    rot = sub.add_parser("rotate")
    rot.add_argument("id")
    a = p.parse_args()

    token = os.environ.get("HUB_ADMIN_TOKEN")
    if not token:
        print("Нужен HUB_ADMIN_TOKEN", file=sys.stderr)
        return 2
    c = httpx.Client(base_url=os.environ.get("HUB_URL", "http://localhost:8000").rstrip("/") + "/api/hub",
                     headers={"Authorization": f"Bearer {token}"}, timeout=30)
    if a.cmd == "register":
        res = c.post("/agents", json={"id": a.id, "name": a.name, "kind": a.kind, "owner": a.owner, "role": a.role,
                                      "capabilities": a.cap})
    elif a.cmd == "rotate":
        res = c.post(f"/agents/{a.id}/token")
    else:
        res = c.get("/agents")
    print(json.dumps(res.json(), ensure_ascii=False, indent=1))
    return 0 if res.status_code < 400 else 1


if __name__ == "__main__":
    sys.exit(main())

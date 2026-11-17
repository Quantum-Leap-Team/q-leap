"""MCP-сервер хаба по настоящему протоколу: хаб на uvicorn, MCP-сервер — отдельный процесс (stdio), клиент — MCP SDK."""

import asyncio
import json
import os
import socket
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

import helpers

helpers.setup_env()

import httpx
import uvicorn
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

ROOT = Path(__file__).resolve().parent.parent


class McpServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        os.environ.update(DATABASE_URL=f"sqlite+aiosqlite:///{Path(cls.tmp.name) / 'mcp.db'}", HUB_ADMIN_TOKEN="mcp-admin",
                          HUB_COORDINATOR_SEC="0")
        os.environ.pop("HUB_GITHUB_TOKEN", None)
        from backend.src.api.main import app
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            cls.port = s.getsockname()[1]
        cls.server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=cls.port, log_level="warning"))
        threading.Thread(target=cls.server.run, daemon=True).start()
        for _ in range(600):
            if cls.server.started:
                break
            time.sleep(0.1)
        hub = httpx.Client(base_url=f"http://127.0.0.1:{cls.port}/api/hub", headers={"Authorization": "Bearer mcp-admin"})
        cls.token = hub.post("/agents", json={"id": "mu-codex", "name": "Codex", "kind": "codex", "owner": "mu",
                                              "role": "developer", "capabilities": ["backend"]}).json()["token"]

    @classmethod
    def tearDownClass(cls):
        cls.server.should_exit = True
        time.sleep(0.5)
        for k in ("DATABASE_URL", "HUB_ADMIN_TOKEN", "HUB_COORDINATOR_SEC"):
            os.environ.pop(k, None)
        cls.tmp.cleanup()

    def test_tools_over_stdio(self):
        async def run():
            params = StdioServerParameters(command=sys.executable, args=["-m", "backend.src.hub.mcp_server"], cwd=str(ROOT),
                                           env={**os.environ, "HUB_URL": f"http://127.0.0.1:{self.port}", "HUB_TOKEN": self.token})
            async with stdio_client(params) as (r, w), ClientSession(r, w) as s:
                init = await s.initialize()
                self.assertEqual(init.serverInfo.name, "q-leap-hub")
                names = {t.name for t in (await s.list_tools()).tools}
                self.assertGreaterEqual(names, {"hub_whoami", "hub_take_task", "hub_handoff", "hub_submit_pr", "hub_memory_put"})
                call = lambda name, **a: s.call_tool(name, a)  # noqa: E731
                me = json.loads((await call("hub_whoami")).content[0].text)
                self.assertEqual((me["agent"]["id"], me["github"]["enabled"]), ("mu-codex", False))
                t = json.loads((await call("hub_create_task", title="Проверка MCP", capabilities=["backend"])).content[0].text)
                tasks = json.loads((await call("hub_tasks", status="open")).content[0].text)["items"]
                self.assertEqual([x["id"] for x in tasks], [t["id"]])
                json.loads((await call("hub_take_task", task_id=t["id"])).content[0].text)
                no_github = await call("hub_start_branch", task_id=t["id"])   # без токена GitHub — честная ошибка
                self.assertTrue(no_github.isError)
                self.assertIn("HUB_GITHUB_TOKEN", no_github.content[0].text)
                done = json.loads((await call("hub_complete", task_id=t["id"], result="ok")).content[0].text)
                self.assertEqual(done["status"], "done")
        asyncio.run(run())

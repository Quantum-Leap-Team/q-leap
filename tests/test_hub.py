"""Хаб AI-агентов: регистрация и права, задачи от постановки до влитого PR, передача, координатор, память."""

import asyncio
import json
import os
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

import helpers

helpers.setup_env()

import httpx
from fastapi.testclient import TestClient

from backend.src.api.main import app
from backend.src.hub import github

ADMIN = "test-admin-token"


class FakeGitHub:
    """Минимальный GitHub REST API в памяти: refs, pulls, слияние — для проверки хаба без сети и токена."""

    def __init__(self):
        self.refs = {"main": "a" * 40}
        self.pulls = {}

    def handler(self, req: httpx.Request) -> httpx.Response:
        path, m = req.url.path, req.method
        if m == "GET" and "/git/ref/heads/" in path:
            name = path.split("/git/ref/heads/", 1)[1]
            return httpx.Response(200, json={"object": {"sha": self.refs[name]}}) if name in self.refs else httpx.Response(404, json={"message": "Not Found"})
        if m == "POST" and path.endswith("/git/refs"):
            body = json.loads(req.content)
            self.refs[body["ref"].removeprefix("refs/heads/")] = body["sha"]
            return httpx.Response(201, json={})
        if m == "GET" and path.endswith("/pulls"):
            head = req.url.params["head"].split(":", 1)[1]
            return httpx.Response(200, json=[p for p in self.pulls.values() if p["head"] == head and p["state"] == "open"])
        if m == "POST" and path.endswith("/pulls"):
            body = json.loads(req.content)
            n = len(self.pulls) + 1
            self.pulls[n] = {"number": n, "html_url": f"https://github.com/o/r/pull/{n}", "head": body["head"],
                             "state": "open", "merged": False}
            return httpx.Response(201, json=self.pulls[n])
        if m == "GET" and "/pulls/" in path:
            return httpx.Response(200, json=self.pulls[int(path.rsplit("/", 1)[1])])
        return httpx.Response(404, json={"message": f"{m} {path}"})


class HubFlowTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.env = {k: os.environ.get(k) for k in ("DATABASE_URL", "HUB_ADMIN_TOKEN", "HUB_GITHUB_TOKEN", "HUB_COORDINATOR_SEC")}
        os.environ.update(DATABASE_URL=f"sqlite+aiosqlite:///{Path(cls.tmp.name) / 'hub.db'}", HUB_ADMIN_TOKEN=ADMIN,
                          HUB_GITHUB_TOKEN="test", HUB_COORDINATOR_SEC="0")
        cls.gh = FakeGitHub()
        cls.orig_client = github._client
        github._client = lambda: httpx.AsyncClient(base_url="https://api.github.test", transport=httpx.MockTransport(cls.gh.handler))
        cls.client = TestClient(app).__enter__()
        cls.tokens = {}
        for aid, kind, role, caps in [("lead", "claude_code", "coordinator", []), ("eva-claude", "claude_code", "developer", ["backend", "frontend"]),
                                      ("mu-codex", "codex", "developer", ["backend"]), ("glm-review", "glm", "reviewer", ["review"]),
                                      ("watcher", "other", "observer", []), ("anyone", "other", "developer", [])]:
            r = cls.client.post("/api/hub/agents", headers=cls.h(ADMIN), json={"id": aid, "name": aid, "kind": kind, "owner": "team",
                                                                                "role": role, "capabilities": caps})
            assert r.status_code == 200, r.text
            cls.tokens[aid] = r.json()["token"]

    @classmethod
    def tearDownClass(cls):
        cls.client.__exit__(None, None, None)
        github._client = cls.orig_client
        for k, v in cls.env.items():
            os.environ.pop(k, None) if v is None else os.environ.__setitem__(k, v)
        cls.tmp.cleanup()

    @staticmethod
    def h(token):
        return {"Authorization": f"Bearer {token}"}

    def call(self, who, method, path, body=None, status=200):
        r = self.client.request(method, "/api/hub" + path, headers=self.h(self.tokens[who]), json=body)
        self.assertEqual(r.status_code, status, f"{who} {method} {path}: {r.text}")
        return r.json()

    def test_auth_and_roles(self):
        self.assertEqual(self.client.get("/api/hub/agents").status_code, 401)
        self.assertEqual(self.client.get("/api/hub/agents", headers=self.h("hub_forged")).status_code, 401)
        self.call("watcher", "POST", "/tasks", {"title": "x"}, status=403)       # наблюдатель только читает
        self.call("eva-claude", "POST", "/agents", {"id": "z", "name": "z", "kind": "other", "owner": "z"}, status=403)
        me = self.call("eva-claude", "GET", "/me")
        self.assertEqual(me["agent"]["kind"], "claude_code")
        self.assertIn("pr", me["can"])

    def test_code_task_lifecycle_through_merged_pr(self):
        t = self.call("lead", "POST", "/tasks", {"title": "Rate limit for /api/v2/assist", "capabilities": ["backend"], "priority": 1})
        self.assertEqual(t["status"], "open")
        self.call("lead", "POST", "/coordinator/run")                            # оба backend-агента на связи
        t = self.call("lead", "GET", f"/tasks/{t['id']}")
        worker = t["assignee"]
        self.assertIn(worker, ("eva-claude", "mu-codex"))
        self.assertTrue(any(m["kind"] == "handoff" for m in self.call(worker, "GET", "/messages/inbox")["items"]))
        self.call("glm-review", "POST", f"/tasks/{t['id']}/take", status=409)    # чужая задача
        self.call(worker, "POST", f"/tasks/{t['id']}/take")
        b = self.call(worker, "POST", f"/tasks/{t['id']}/branch")
        self.assertTrue(b["branch"].startswith(f"agent/{worker}/{t['id']}-rate-limit"))
        self.assertIn(b["branch"], self.gh.refs)                                  # ветка создана в GitHub
        self.call(worker, "POST", f"/tasks/{t['id']}/complete", {"result": "x"}, status=409)  # код — только через PR
        pr = self.call(worker, "POST", f"/tasks/{t['id']}/pr", {"summary": "Добавлен лимит запросов"})
        self.assertEqual(pr["status"], "review")
        self.gh.pulls[pr["pr_number"]].update(state="closed", merged=True)
        res = self.call("lead", "POST", "/coordinator/run")
        self.assertEqual(res["prs"], {str(t["id"]): "merged"})
        self.assertEqual(self.call("lead", "GET", f"/tasks/{t['id']}")["status"], "done")

    def test_handoff_between_agents_with_note(self):
        t = self.call("eva-claude", "POST", "/tasks", {"title": "Ревью миграции 0002", "capabilities": ["review"]})
        self.call("eva-claude", "POST", f"/tasks/{t['id']}/handoff", {"to": "glm-review", "note": ""}, status=403)  # не своя
        t = self.call("lead", "POST", f"/tasks/{t['id']}/handoff", {"to": "glm-review", "note": "Проверь индексы"})
        self.assertEqual((t["assignee"], t["status"]), ("glm-review", "assigned"))
        inbox = self.call("glm-review", "GET", "/messages/inbox")["items"]
        self.assertTrue(any("Проверь индексы" in m["body"] for m in inbox))
        self.call("glm-review", "POST", f"/tasks/{t['id']}/take")
        done = self.call("glm-review", "POST", f"/tasks/{t['id']}/complete", {"result": "Индексы на месте, замечаний нет"})
        self.assertEqual(done["status"], "done")

    def test_expired_lease_returns_task_to_queue(self):
        from backend.src.db.engine import session
        from backend.src.db.models import HubTask
        t = self.call("mu-codex", "POST", "/tasks", {"title": "Брошенная задача"})
        self.call("mu-codex", "POST", f"/tasks/{t['id']}/take")

        async def age():
            async with session() as s:
                (await s.get(HubTask, t["id"])).lease_until = datetime.now() - timedelta(minutes=1)
        asyncio.run(age())
        self.assertGreaterEqual(self.call("lead", "POST", "/coordinator/run")["expired"], 1)
        t2 = self.call("lead", "GET", f"/tasks/{t['id']}")
        self.assertNotEqual((t2["status"], t2["assignee"]), ("in_progress", "mu-codex"))

    def test_memory_scopes_and_versions(self):
        m = self.call("eva-claude", "PUT", "/memory/project/api-style", {"value": "Роуты тонкие, логика в core/"})
        self.call("mu-codex", "PUT", "/memory/project/api-style", {"value": "чужая правка", "expected_version": 0}, status=409)
        self.call("mu-codex", "PUT", "/memory/project/api-style", {"value": "+ async def", "expected_version": m["version"]})
        self.call("eva-claude", "PUT", "/memory/decisions/db", {"value": "PostgreSQL"}, status=403)   # только координатор
        self.call("lead", "PUT", "/memory/decisions/db", {"value": "PostgreSQL в Docker, SQLite локально"})
        self.call("eva-claude", "PUT", "/memory/private:eva-claude/todo", {"value": "личное"})
        self.call("mu-codex", "GET", "/memory/private:eva-claude/todo", status=403)
        found = {(x["scope"], x["key"]) for x in self.call("mu-codex", "GET", "/memory?q=")["items"]}
        self.assertIn(("decisions", "db"), found)
        self.assertNotIn(("private:eva-claude", "todo"), found)

    def test_agent_without_labels_takes_any_task(self):
        t = self.call("lead", "POST", "/tasks", {"title": "Задача с меткой", "capabilities": ["frontend"]})
        self.call("mu-codex", "POST", f"/tasks/{t['id']}/take", status=409)    # у mu-codex метки есть, frontend нет
        self.assertEqual(self.call("anyone", "POST", f"/tasks/{t['id']}/take")["assignee"], "anyone")

    def test_dashboard_overview_and_page(self):
        d = self.call("watcher", "GET", "/overview")
        self.assertEqual({"agents", "tasks", "counts", "progress", "messages", "memory", "github"} - set(d), set())
        self.assertIn("Хаб AI-агентов", self.client.get("/hub").text)


class AdapterRepoTests(unittest.TestCase):
    """Клон репозитория у адаптера: пути только внутри, .git закрыт, пуш — только в ветку задачи (настоящий git)."""

    def setUp(self):
        import subprocess
        self.tmp = tempfile.TemporaryDirectory()
        d = Path(self.tmp.name)
        run = lambda *a, cwd=d: subprocess.run(a, cwd=cwd, check=True, capture_output=True)  # noqa: E731
        run("git", "init", "-q", "--bare", "-b", "main", "origin.git")
        run("git", "clone", "-q", str(d / "origin.git"), "work")
        w = d / "work"
        for k, v in (("user.email", "agent@example.com"), ("user.name", "agent")):
            run("git", "config", k, v, cwd=w)
        (w / "README.md").write_text("q-leap\n")
        run("git", "add", "-A", cwd=w)
        run("git", "commit", "-q", "-m", "init", cwd=w)
        run("git", "push", "-q", "origin", "main", cwd=w)
        run("git", "push", "-q", "origin", "main:agent/glm/7-fix", cwd=w)   # ветку создал хаб (GitHub API)
        self.origin, self.work = d / "origin.git", w

    def tearDown(self):
        self.tmp.cleanup()

    def test_paths_branch_and_push(self):
        import subprocess
        from backend.src.hub.adapters.openai_agent import Repo
        repo = Repo(str(self.work))
        for bad in ("../outside.txt", ".git/config", "/etc/passwd"):
            with self.assertRaises(ValueError):
                repo.call("repo_read", {"path": bad})
        with self.assertRaises(ValueError):
            repo.call("repo_commit_push", {"message": "x"})                   # без ветки задачи пушить нельзя
        repo.switch("agent/glm/7-fix")
        repo.call("repo_write", {"path": "docs/note.md", "content": "сделано агентом\n"})
        res = repo.call("repo_commit_push", {"message": "Заметка агента"})
        self.assertTrue(res["pushed"])
        log = subprocess.run(["git", "log", "--oneline", "agent/glm/7-fix"], cwd=self.origin, capture_output=True, text=True).stdout
        self.assertIn("Заметка агента", log)
        main = subprocess.run(["git", "log", "--oneline", "main"], cwd=self.origin, capture_output=True, text=True).stdout
        self.assertNotIn("Заметка агента", main)                              # main не тронут
        self.assertEqual(repo.call("repo_list", {"path": "docs"}), ["note.md"])

"""
Архитектурные и регрессионные тесты: безопасность (SSRF в robots.txt),
потокобезопасность LLMClient, атомарность и LRU AtomicJsonStore,
иммутабельность кешированного инсайта в Q&A, HTTP-наблюдаемость (X-Request-ID).
"""

from __future__ import annotations

import tempfile
import unittest
import warnings
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

import helpers

helpers.setup_env()

from fastapi.testclient import TestClient

from backend.src.agent import insight_agent
from backend.src.agent.llm_client import LLMClient
from backend.src.api.main import app
from backend.src.config import get_settings
from backend.src.core import article, periods
from backend.src.repositories.file_store import AtomicJsonStore


class ArchitectureTests(unittest.TestCase):
    def test_ssrf_blocked_before_robots_txt_fetch(self):
        """robots_allowed и fetch_full_text обязаны блокировать внутренние IP ДО сетевого вызова."""
        with patch("requests.get") as mocked_get:
            with self.assertRaises(ValueError):
                article.robots_allowed("http://127.0.0.1:8000/secret")
            with self.assertRaises(ValueError):
                article.fetch_full_text("http://169.254.169.254/latest/meta-data/")
            mocked_get.assert_not_called()

    def test_llm_client_chat_is_thread_safe_and_does_not_mutate_model(self):
        """Параллельные вызовы LLMClient.chat с разными model не мутируют self.model."""
        client = LLMClient(api_key=None, model="z-ai/glm-5.3-flash", use_cache=False, mock_mode=True)
        models = ["google/gemma-4-26b-a4b-it", "z-ai/glm-5.3-flash", "deepseek/deepseek-v4.1-flash"]

        def worker(idx: int):
            target = models[idx % len(models)]
            res = client.chat(f"Тест {idx}", model=target)
            return target, res["model"], client.model

        with ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(worker, range(30)))

        for target, got_model, client_default in results:
            self.assertEqual(got_model, target)
            self.assertEqual(client_default, "z-ai/glm-5.3-flash")

    def test_atomic_json_store_lru_eviction_and_corruption_resilience(self):
        """AtomicJsonStore ограничивает размер LRU-кеша, атомарно пишет на диск и переживает битый JSON."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            store = AtomicJsonStore(
                directory_provider=lambda: root,
                id_pattern=r"doc_[0-9]+",
                glob_pattern="doc_*.json",
                max_cache_items=3,
            )
            for i in range(6):
                store.save(f"doc_{i}", {"id": f"doc_{i}", "val": i})
            self.assertLessEqual(len(store._cache), 3)
            # Самый старый документ вытеснен из RAM, но доступен с диска
            self.assertEqual(store.get("doc_0")["val"], 0)
            # Повреждённый файл не роняет чтение
            (root / "doc_999.json").write_text("{corrupt json", encoding="utf-8")
            self.assertIsNone(store.get("doc_999"))

    def test_insight_ask_does_not_mutate_cached_evidence(self):
        """Уточняющий вопрос (ask) не должен загрязнять исходный insight['evidence'] ключами Q1..Q3."""
        sample = {
            "id": "ins_0123456789",
            "headline": "Ключевая ставка повышена",
            "role": "cfo",
            "role_label": "Финансовый директор",
            "company": {"okved": "Оптовая торговля"},
            "evidence": {
                "N1": {"type": "news", "title": "Ставка", "text": "ЦБ повысил ставку до 18%", "used": True}
            },
            "counterparty_impact": [],
        }
        before_keys = set(sample["evidence"].keys())
        ans = insight_agent.ask(sample, "Что банк ожидает по ключевой ставке?")
        self.assertIn("answer", ans)
        self.assertEqual(set(sample["evidence"].keys()), before_keys)

    def test_periods_no_utcnow_deprecation_warnings(self):
        """periods.now_utc() и news_as_of() не должны генерировать DeprecationWarning в Python 3.12+."""
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            periods.now_utc()
            periods.news_as_of()
        dep_warnings = [w for w in caught if issubclass(w.category, DeprecationWarning)]
        self.assertEqual(dep_warnings, [])

    def test_http_observability_headers_and_settings(self):
        """Каждый HTTP-ответ содержит X-Request-ID и X-Process-Time-Ms; Settings валидны."""
        cfg = get_settings()
        self.assertGreater(cfg.thread_pool, 0)
        self.assertGreater(cfg.daily_budget_rub, 0)
        with TestClient(app) as client:
            r = client.get("/health", headers={"X-Request-ID": "audit-req-42"})
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.headers.get("X-Request-ID"), "audit-req-42")
            self.assertIn("X-Process-Time-Ms", r.headers)

    def test_audit_tail_skips_corrupted_jsonl_and_auth_secret_persists(self):
        """_audit_tail устойчив к битым строкам JSONL, а .auth_secret сохраняет токены между перезапусками."""
        from backend.src.api.routes.v2 import quality as api_quality
        from backend.src.core import users as core_users

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audit_file = root / "tool_calls.jsonl"
            audit_file.write_text(
                '{"tool": "first", "ms": 5}\n'
                '{truncated_json_line\n'
                '{"tool": "second", "ms": 12}\n',
                encoding="utf-8",
            )
            with patch.object(api_quality, "AUDIT_FILE", audit_file):
                tail = api_quality._audit_tail(10)
            self.assertEqual([x["tool"] for x in tail], ["second", "first"])

            with patch.object(core_users, "RUNTIME_DIR", root), \
                    patch.dict("os.environ", {"QLEAP_SECRET": ""}):
                s1 = core_users._load_or_create_secret()
                s2 = core_users._load_or_create_secret()
            self.assertEqual(s1, s2)
            self.assertGreaterEqual(len(s1), 32)


if __name__ == "__main__":
    unittest.main()

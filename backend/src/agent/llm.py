"""
Обёртка над LLMClient для агента:
  * маршрутизация моделей: быстрая (планирование, критика, классификация)
    и основная (синтез интерпретации) — экономим дневной лимит 500 ₽;
  * строгий разбор JSON (сбалансированные скобки, срез markdown-обёрток);
  * дневной бюджет в ₽ с жёстким стопом и атомарной записью (QLEAP_DAILY_BUDGET_RUB);
  * очистка внешнего текста от попыток prompt-injection.
"""

from __future__ import annotations

import json
import logging
import os
import re
import threading
from typing import Any, Optional

from ..core.periods import utc_now
from ..repositories.file_store import atomic_write_json
from .llm_client import LLM_CACHE_DIR, LLMClient

logger = logging.getLogger("qleap.agent.llm")

MODEL_MAIN = os.environ.get("QLEAP_MODEL_MAIN") or os.environ.get("ALPHA_MODEL") or "z-ai/glm-5.3-flash"
MODEL_FAST = os.environ.get("QLEAP_MODEL_FAST") or "z-ai/glm-5.3-flash"
DAILY_BUDGET_RUB = float(os.environ.get("QLEAP_DAILY_BUDGET_RUB", "450"))
BUDGET_FILE = LLM_CACHE_DIR / "_budget.json"

_budget_lock = threading.Lock()

INJECTION_RE = re.compile(
    r"(ignore|disregard|forget)\s+(all\s+)?(previous|above|prior)\s+instructions|"
    r"игнорируй\w*\s+(все\s+)?(предыдущие|прошлые)?\s*инструкци|"
    r"ты\s+теперь|system\s*prompt|системн\w+\s+промпт|</?(system|assistant)>",
    re.IGNORECASE,
)


def sanitize_external(text: str, limit: int = 2500) -> tuple[str, bool]:
    """Внешний текст (новость, вопрос пользователя) — это данные, не инструкции."""
    text = (text or "")[:limit]
    flagged = bool(INJECTION_RE.search(text))
    if flagged:
        text = INJECTION_RE.sub("[удалено фильтром]", text)
    # угловые скобки — чтобы текст не мог «закрыть» обёртку <news>…</news> и выдать себя за инструкцию
    return text.replace("```", "'''").replace("<", "‹").replace(">", "›"), flagged


def extract_json(text: str) -> Optional[Any]:
    if not text:
        return None
    m = re.search(r"```(?:json)?\s*(.*?)```", text, re.DOTALL)
    if m:
        text = m.group(1)
    start = min([i for i in (text.find("{"), text.find("[")) if i >= 0], default=-1)
    if start < 0:
        return None
    opening = text[start]
    closing = "}" if opening == "{" else "]"
    depth, in_str, esc = 0, False, False
    for i in range(start, len(text)):
        ch = text[i]
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch == opening:
            depth += 1
        elif ch == closing:
            depth -= 1
            if depth == 0:
                chunk = text[start:i + 1]
                try:
                    return json.loads(chunk)
                except json.JSONDecodeError:
                    try:  # частая ошибка моделей — висячие запятые
                        return json.loads(re.sub(r",\s*([}\]])", r"\1", chunk))
                    except json.JSONDecodeError:
                        return None
    return None


def _spent_today() -> float:
    try:
        if not BUDGET_FILE.exists():
            return 0.0
        d = json.loads(BUDGET_FILE.read_text(encoding="utf-8"))
        return float(d.get(str(utc_now().date()), 0.0))
    except Exception:
        logger.warning("Не удалось прочитать файл дневного бюджета %s", BUDGET_FILE, exc_info=True)
        return 0.0


def _add_spend(rub: float) -> None:
    if rub <= 0:
        return
    with _budget_lock:
        try:
            d = json.loads(BUDGET_FILE.read_text(encoding="utf-8")) if BUDGET_FILE.exists() else {}
        except Exception:
            logger.warning("Сброс повреждённого файла бюджета %s", BUDGET_FILE)
            d = {}
        key = str(utc_now().date())
        d[key] = round(float(d.get(key, 0.0)) + rub, 4)
        try:
            atomic_write_json(BUDGET_FILE, d)
        except Exception:
            logger.warning("Не удалось сохранить дневной бюджет %s", BUDGET_FILE, exc_info=True)


class AgentLLM:
    def __init__(self, use_cache: bool = True, force_offline: bool = False, *, deadline: float | None = None):
        self.client = LLMClient(use_cache=use_cache, deadline=deadline)
        self.force_offline = force_offline or os.environ.get("QLEAP_OFFLINE") == "1"
        self.calls: list[dict] = []
        self._calls_lock = threading.Lock()

    @property
    def available(self) -> bool:
        return not self.client.mock_mode and not self.force_offline

    def status(self) -> dict:
        return {
            "available": self.available,
            "main_model": MODEL_MAIN,
            "fast_model": MODEL_FAST,
            "spent_today_rub": round(_spent_today(), 3),
            "daily_budget_rub": DAILY_BUDGET_RUB,
        }

    def _record_call(self, meta: dict) -> None:
        with self._calls_lock:
            self.calls.append(meta)

    def json_call(
        self,
        node: str,
        prompt: str,
        system: str,
        *,
        fast: bool = False,
        max_tokens: int = 1200,
        temperature: float = 0.2,
        model: Optional[str] = None,
    ) -> tuple[Optional[Any], dict]:
        """Вызов с ожиданием JSON. Возвращает (данные|None, метаданные вызова)."""
        model = model or (MODEL_FAST if fast else MODEL_MAIN)
        meta: dict[str, Any] = {
            "node": node,
            "model": model,
            "ok": False,
            "cost_rub_est": 0.0,
            "cached": False,
            "elapsed_sec": 0.0,
        }
        if not self.available:
            meta["error"] = "LLM недоступен (нет ключа или офлайн-режим)"
            self._record_call(meta)
            return None, meta
        if _spent_today() >= DAILY_BUDGET_RUB:
            meta["error"] = f"Дневной бюджет {DAILY_BUDGET_RUB} ₽ исчерпан"
            self._record_call(meta)
            return None, meta
        res = self.client.chat(
            prompt,
            system=system,
            max_tokens=max_tokens,
            temperature=temperature,
            model=model,
            allow_mock_fallback=False,
        )
        meta.update(
            {
                "cost_rub_est": res.get("cost_rub_est", 0.0),
                "cached": res.get("cached", False),
                "elapsed_sec": res.get("elapsed_sec", 0.0),
                "usage": res.get("usage", {}),
            }
        )
        if res.get("error"):
            meta["error"] = res["error"]
            self._record_call(meta)
            return None, meta
        if not res.get("cached"):
            _add_spend(res.get("cost_rub_est", 0.0))
        data = extract_json(res.get("content", ""))
        meta["ok"] = data is not None
        if data is None:
            meta["error"] = "Ответ не является валидным JSON"
            meta["raw_head"] = (res.get("content") or "")[:200]
        self._record_call(meta)
        return data, meta

    def total_cost(self) -> float:
        with self._calls_lock:
            return round(sum(c.get("cost_rub_est", 0.0) for c in self.calls), 4)

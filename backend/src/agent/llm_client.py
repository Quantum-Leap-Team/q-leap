"""
Потокобезопасный LLM-клиент для разрешённых моделей через API Альфа-Хак.

Особенности:
- Потокобезопасен: `chat(..., model=...)` НЕ мутирует `self.model` (критично при параллельных
  вызовах из ThreadPoolExecutor).
- Отказоустойчивость: автоматический failover между шлюзами + повтор с экспоненциальной задержкой
  при транзиентных HTTP-ошибках (429 / 502 / 503 / 504).
- Атомарный дисковый кеш (data/llm_cache/) — повторные одинаковые промпты не тратят бюджет.
- Mock-режим при отсутствии ALPHA_API_KEY / API_TOKEN.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import threading
import time
from pathlib import Path
from typing import Optional

import requests

from ..repositories.file_store import atomic_write_json

logger = logging.getLogger("qleap.agent.llm_client")

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent.parent
LLM_CACHE_DIR = PROJECT_ROOT / "data" / "llm_cache"

API_BASE_URLS = [
    "https://api.alfahack-gateway26.ru/v1",  # РФ-доступный (приоритетный)
    "https://changellenge.up.railway.app/v1",  # резервный (требует VPN из РФ)
]

_BASE_FROM_ENV = os.environ.get("ALPHA_API_BASE_URL", "").strip()
if _BASE_FROM_ENV and _BASE_FROM_ENV not in API_BASE_URLS:
    API_BASE_URLS.insert(0, _BASE_FROM_ENV)

DEFAULT_MODEL = os.environ.get("ALPHA_MODEL", "").strip() or "z-ai/glm-5.3-flash"

# Уровень рассуждений для reasoning-моделей (low | medium | high; пусто — не передавать).
REASONING_EFFORT = os.environ.get("QLEAP_REASONING_EFFORT", "low").strip()
# Запас токенов на скрытые рассуждения по провайдеру модели (ограничиваем, чтобы не тратить 20-30с на thought-токены).
REASONING_HEADROOM = {"z-ai": 600, "deepseek": 800, "moonshotai": 1500, "qwen": 600, "google": 600}
_NO_REASONING_PARAM: set[str] = set()
_NO_REASONING_LOCK = threading.Lock()

# Ориентировочные цены в ₽ за 1М токенов (вход / выход), по данным организаторов
MODEL_PRICING = {
    "google/gemma-4-26b-a4b-it": (4.48, 23.00),
    "z-ai/glm-5.3-flash": (5.10, 17.00),
    "qwen/qwen3.6-35b-a3b": (5.33, 74.00),
    "deepseek/deepseek-v4.1-flash": (10.00, 21.00),
    "qwen/qwen3-vl-30b-a3b-instruct": (14.30, 57.10),
    "moonshotai/kimi-k2.6": (51.00, 270.00),
}

_TRANSIENT_STATUSES = frozenset({429, 502, 503, 504})
_HTTP = requests.Session()
LLM_TIMEOUT = (5, float(os.environ.get("QLEAP_LLM_TIMEOUT_SEC", "60")))
LLM_MAX_RETRIES = int(os.environ.get("QLEAP_LLM_MAX_RETRIES", "2"))


class LLMClient:
    """Потокобезопасный клиент к LLM-шлюзу Альфа-Хак с атомарным кешем, retry и mock-режимом."""

    def __init__(
        self,
        api_key: Optional[str] = None,
        model: str = DEFAULT_MODEL,
        use_cache: bool = True,
        mock_mode: Optional[bool] = None,
        deadline: float | None = None,
    ):
        self.api_key = api_key or os.environ.get("ALPHA_API_KEY") or os.environ.get("API_TOKEN")
        self.model = model
        self.deadline = deadline
        self.use_cache = use_cache
        # mock_mode=True — принудительно mock. None — авто (mock если нет ключа).
        self.mock_mode = mock_mode if mock_mode is not None else (not self.api_key)

        if self.use_cache:
            LLM_CACHE_DIR.mkdir(parents=True, exist_ok=True)

    # ----------------------------------------------------------------- #
    # Публичный API
    # ----------------------------------------------------------------- #

    def chat(
        self,
        prompt: str,
        system: Optional[str] = None,
        max_tokens: int = 800,
        temperature: float = 0.4,
        model: Optional[str] = None,
        allow_mock_fallback: bool = True,
    ) -> dict:
        """Однотурновый chat completion (потокобезопасен, не мутирует self.model)."""
        effective_model = model or self.model
        if self.mock_mode:
            if not allow_mock_fallback:
                return {
                    "error": "LLM не настроен (нет ALPHA_API_KEY)",
                    "mock": True,
                    "content": "",
                    "usage": {},
                    "model": effective_model,
                    "cached": False,
                    "elapsed_sec": 0.0,
                    "cost_rub_est": 0.0,
                }
            return self._mock_response(prompt, system, model=effective_model)

        return self._chat_real(
            prompt, system, max_tokens, temperature, effective_model, allow_mock_fallback
        )

    def _chat_real(
        self,
        prompt: str,
        system: Optional[str],
        max_tokens: int,
        temperature: float,
        effective_model: str,
        allow_mock_fallback: bool,
    ) -> dict:
        cache_key = self._cache_key(prompt, system, max_tokens, temperature, model=effective_model)
        if self.use_cache:
            cached = self._cache_get(cache_key, model=effective_model)
            if cached is not None:
                cached["cached"] = True
                return cached

        messages = []
        if system:
            messages.append({"role": "system", "content": system})
        messages.append({"role": "user", "content": prompt})

        budget = max_tokens + REASONING_HEADROOM.get(effective_model.split("/")[0], 0)
        payload: dict = {
            "model": effective_model,
            "messages": messages,
            "max_tokens": budget,
            "temperature": temperature,
        }
        with _NO_REASONING_LOCK:
            use_reasoning = bool(REASONING_EFFORT and effective_model not in _NO_REASONING_PARAM)
        if use_reasoning:
            payload["reasoning"] = {"effort": REASONING_EFFORT}

        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }

        last_err = None
        # The interactive budget includes time already spent preparing evidence.
        # Keep the usual failover/retry path for other callers.
        bases = API_BASE_URLS[:1] if self.deadline is not None else API_BASE_URLS
        retries = 1 if self.deadline is not None else max(1, LLM_MAX_RETRIES)
        for base in bases:
            url = base.rstrip("/") + "/chat/completions"
            for attempt in range(retries):
                try:
                    t0 = time.time()
                    timeout = LLM_TIMEOUT
                    if self.deadline is not None:
                        remaining = self.deadline - time.monotonic()
                        if remaining < 0.3:
                            return self._fallback_or_error(prompt, system, effective_model, "Время уточнения истекло", allow_mock_fallback)
                        timeout = (min(LLM_TIMEOUT[0], remaining / 3), min(LLM_TIMEOUT[1], remaining * 2 / 3))
                    r = _HTTP.post(url, json=payload, headers=headers, timeout=timeout)
                    if self.deadline is not None and time.monotonic() >= self.deadline:
                        return self._fallback_or_error(prompt, system, effective_model, "Время уточнения истекло", allow_mock_fallback)
                    elapsed = time.time() - t0
                    if self.deadline is None and r.status_code in (400, 422) and "reasoning" in payload:
                        with _NO_REASONING_LOCK:
                            _NO_REASONING_PARAM.add(effective_model)
                        payload.pop("reasoning", None)
                        r = _HTTP.post(url, json=payload, timeout=LLM_TIMEOUT, headers=headers)
                        elapsed = time.time() - t0
                    if r.status_code in _TRANSIENT_STATUSES and attempt + 1 < retries:
                        last_err = f"{r.status_code}: {r.text[:200]}"
                        backoff = 0.6 * (2 ** attempt)
                        logger.warning(
                            "Транзиентная ошибка шлюза %s (%s) для %s — повтор через %.1f с",
                            base, r.status_code, effective_model, backoff,
                        )
                        time.sleep(backoff)
                        continue
                    if r.status_code != 200:
                        last_err = f"{r.status_code}: {r.text[:200]}"
                        break
                    data = r.json()
                    choice = data.get("choices", [{}])[0]
                    content = (choice.get("message", {}).get("content") or "").strip()
                    if not content and choice.get("finish_reason") == "length":
                        last_err = (
                            "ответ пуст: лимит токенов израсходован на рассуждения модели "
                            f"(max_tokens={budget})"
                        )
                        # Не ретраим ту же проблему лимита на других шлюзах
                        return self._fallback_or_error(
                            prompt, system, effective_model, last_err, allow_mock_fallback
                        )
                    usage = data.get("usage", {})
                    result = {
                        "content": content,
                        "usage": usage,
                        "model": effective_model,
                        "cached": False,
                        "mock": False,
                        "elapsed_sec": round(elapsed, 1),
                        "cost_rub_est": self._estimate_cost(usage, model=effective_model),
                        "api_base": base,
                    }
                    if self.use_cache:
                        self._cache_put(cache_key, result, model=effective_model)
                    return result
                except Exception as exc:
                    last_err = str(exc)
                    logger.warning("Сбой вызова LLM (%s, %s): %s", base, effective_model, last_err[:180])
                    break

        return self._fallback_or_error(prompt, system, effective_model, last_err, allow_mock_fallback)

    def _fallback_or_error(
        self,
        prompt: str,
        system: Optional[str],
        effective_model: str,
        last_err: Optional[str],
        allow_mock_fallback: bool,
    ) -> dict:
        if not allow_mock_fallback:
            return {
                "error": f"Шлюз LLM недоступен: {last_err}",
                "mock": False,
                "content": "",
                "usage": {},
                "model": effective_model,
                "cached": False,
                "elapsed_sec": 0.0,
                "cost_rub_est": 0.0,
            }
        logger.warning("Все шлюзы LLM недоступны (%s). Переключаюсь на mock.", last_err)
        return self._mock_response(prompt, system, model=effective_model, fallback_reason=last_err)

    def check_key(self) -> dict:
        """Проверка баланса через /key/info. Только в real-режиме."""
        if self.mock_mode:
            return {"mock": True, "balance_rub": "n/a", "message": "mock-режим"}
        for base in API_BASE_URLS:
            root = base.rstrip("/").removesuffix("/v1")
            url = root + "/key/info"
            try:
                r = _HTTP.get(url, headers={"Authorization": f"Bearer {self.api_key}"}, timeout=15)
                if r.status_code == 200:
                    return {
                        "mock": False,
                        "status": 200,
                        "balance": (
                            r.json()
                            if r.headers.get("content-type", "").startswith("application/json")
                            else r.text
                        ),
                        "api_base": base,
                    }
            except Exception as exc:
                logger.debug("Проверка ключа %s не удалась: %s", base, exc)
                continue
        return {"mock": False, "error": "Все шлюзы недоступны"}

    # ----------------------------------------------------------------- #
    # Внутреннее
    # ----------------------------------------------------------------- #

    def _cache_key(
        self,
        prompt: str,
        system: Optional[str],
        max_tokens: int,
        temperature: float,
        *,
        model: Optional[str] = None,
    ) -> str:
        effective_model = model or self.model
        raw = json.dumps(
            {
                "model": effective_model,
                "prompt": prompt,
                "system": system,
                "max_tokens": max_tokens,
                "temperature": temperature,
            },
            sort_keys=True,
            ensure_ascii=False,
        )
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]

    def _cache_path(self, key: str, *, model: Optional[str] = None) -> Path:
        effective_model = model or self.model
        return LLM_CACHE_DIR / f"{effective_model.replace('/', '_')}__{key}.json"

    def _cache_get(self, key: str, *, model: Optional[str] = None) -> Optional[dict]:
        p = self._cache_path(key, model=model)
        if p.exists():
            try:
                return json.loads(p.read_text(encoding="utf-8"))
            except Exception:
                logger.warning("Повреждённый кеш LLM %s проигнорирован", p)
                return None
        return None

    def _cache_put(self, key: str, value: dict, *, model: Optional[str] = None) -> None:
        p = self._cache_path(key, model=model)
        try:
            atomic_write_json(p, value, indent=2)
        except Exception:
            logger.warning("Не удалось записать кеш LLM %s", p, exc_info=True)

    def _estimate_cost(self, usage: dict, *, model: Optional[str] = None) -> float:
        effective_model = model or self.model
        if not usage or effective_model not in MODEL_PRICING:
            return 0.0
        p_in, p_out = MODEL_PRICING[effective_model]
        in_tok = usage.get("prompt_tokens", 0) or 0
        out_tok = usage.get("completion_tokens", 0) or 0
        return round((in_tok / 1_000_000) * p_in + (out_tok / 1_000_000) * p_out, 4)

    def _mock_response(
        self,
        prompt: str,
        system: Optional[str],
        *,
        model: Optional[str] = None,
        fallback_reason: Optional[str] = None,
    ) -> dict:
        """Заглушка для offline-разработки. Возвращает осмысленный шаблон."""
        effective_model = model or self.model
        prompt_lower = prompt.lower()
        if "инсайт" in prompt_lower or "insight" in prompt_lower:
            content = (
                "[MOCK ИНСАЙТ] На основе макроэкономической обстановки и профиля клиента "
                "рекомендуется рассмотреть возможность хеджирования процентного риска через "
                "процентные свопы. Текущая ключевая ставка ЦБ РФ 14% создаёт давление на "
                "стоимость заимствований. Продукт Альфа-Банка: производные инструменты на "
                "процентную ставку / кредитование с плавающей ставкой."
            )
        elif "продукт" in prompt_lower or "product" in prompt_lower:
            content = (
                "[MOCK ПОДБОР ПРОДУКТА] Рекомендуется: Кредитование оборотного капитала. "
                "Обоснование: компания имеет стабильный входящий денежный поток, но текущие "
                "ставки делают дорогим долгосрочное заимствование. Краткосрочный оборотный "
                "кредит позволит закрыть кассовые разрывы без избыточной долговой нагрузки."
            )
        elif "противореч" in prompt_lower or "verif" in prompt_lower:
            content = (
                "[MOCK ПРОВЕРКА] Противоречий между внешней новостью и аналитикой Альфа-Банка "
                "не обнаружено. Позиция банка: ставка будет удержана на 14% до конца 2026 г. "
                "с возможным снижением в 1К 2027. Уровень доверия: средний."
            )
        else:
            content = (
                "[MOCK] Ответ LLM-модели в offline-режиме. Установите ALPHA_API_KEY для "
                "получения реальных ответов. Промпт: " + prompt[:200]
            )

        return {
            "content": content,
            "usage": {
                "prompt_tokens": len(prompt) // 4,
                "completion_tokens": 80,
                "total_tokens": len(prompt) // 4 + 80,
            },
            "model": effective_model,
            "cached": False,
            "mock": True,
            "elapsed_sec": 0.0,
            "cost_rub_est": 0.0,
            "fallback_reason": fallback_reason,
        }

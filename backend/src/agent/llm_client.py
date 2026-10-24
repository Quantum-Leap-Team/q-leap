"""
LLM-клиент для разрешённых моделей через API Альфа-Хак.

Особенности:
- Если нет API-ключа (ALPHA_API_KEY / API_TOKEN) — работает в mock-режиме,
  возвращая заготовленный ответ. Это позволяет разрабатывать агентный
  пайплайн без реальных запросов к LLM (экономим 500 ₽/день на debug).
- Реальный режим: POST /chat/completions с поддержкой обоих шлюзов
  (РФ-доступный и резервный Railway).
- Все запросы кешируются на диск (data/llm_cache/) — повторные одинаковые
  промпты не тратят бюджет.
- Используем библиотеку `requests` напрямую (не openai-sdk) —
  так короче и нет зависимости от версии openai-пакета.

См. требования кейса:
  - Base URL: https://changellenge.up.railway.app/v1 или
              https://api.alfahack-gateway26.ru/v1
  - Модели: z-ai/glm-5.3-flash, qwen/qwen3.6-35b-a3b,
            deepseek/deepseek-v4.1-flash, google/gemma-4-26b-a4b-it,
            qwen/qwen3-vl-30b-a3b-instruct, moonshotai/kimi-k2.6
  - Лимит 500 ₽/день на команду, обновление в 03:00 МСК
"""

from __future__ import annotations

import hashlib
import json
import os
import time
from pathlib import Path
from typing import Optional

import requests

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent.parent
LLM_CACHE_DIR = PROJECT_ROOT / "data" / "llm_cache"

API_BASE_URLS = [
    "https://api.alfahack-gateway26.ru/v1",  # РФ-доступный (приоритетный)
    "https://changellenge.up.railway.app/v1",  # резервный (требует VPN из РФ)
]

DEFAULT_MODEL = "z-ai/glm-5.3-flash"

# Если переменная не задана или содержит неизвестное имя — fallback на DEFAULT_MODEL.
_DEFAULT_MODEL_FROM_ENV = os.environ.get("ALPHA_MODEL", "").strip()
if _DEFAULT_MODEL_FROM_ENV:
    DEFAULT_MODEL = _DEFAULT_MODEL_FROM_ENV

# Ориентировочные цены в ₽ за 1М токенов (вход / выход), по данным организаторов
MODEL_PRICING = {
    "google/gemma-4-26b-a4b-it": (4.48, 23.00),
    "z-ai/glm-5.3-flash": (5.10, 17.00),
    "qwen/qwen3.6-35b-a3b": (5.33, 74.00),
    "deepseek/deepseek-v4.1-flash": (10.00, 21.00),
    "qwen/qwen3-vl-30b-a3b-instruct": (14.30, 57.10),
    "moonshotai/kimi-k2.6": (51.00, 270.00),
}


class LLMClient:
    """Клиент к LLM-шлюзу Альфа-Хак с кешем и mock-режимом."""

    def __init__(
        self,
        api_key: Optional[str] = None,
        model: str = DEFAULT_MODEL,
        use_cache: bool = True,
        mock_mode: Optional[bool] = None,
    ):
        self.api_key = (
            api_key or os.environ.get("ALPHA_API_KEY") or os.environ.get("API_TOKEN")
        )
        self.model = model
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
    ) -> dict:
        """Однотурновый chat completion. Возвращает dict с ключами:
        content, usage, model, cached, mock, elapsed_sec, cost_rub_est.
        """
        if self.mock_mode:
            return self._mock_response(prompt, system)

        # Кеш.
        cache_key = self._cache_key(prompt, system, max_tokens, temperature)
        if self.use_cache:
            cached = self._cache_get(cache_key)
            if cached is not None:
                cached["cached"] = True
                return cached

        # Реальный запрос.
        messages = []
        if system:
            messages.append({"role": "system", "content": system})
        messages.append({"role": "user", "content": prompt})

        payload = {
            "model": self.model,
            "messages": messages,
            "max_tokens": max_tokens,
            "temperature": temperature,
        }

        last_err = None
        for base in API_BASE_URLS:
            url = base.rstrip("/") + "/chat/completions"
            try:
                t0 = time.time()
                r = requests.post(
                    url,
                    json=payload,
                    headers={
                        "Authorization": f"Bearer {self.api_key}",
                        "Content-Type": "application/json",
                    },
                    timeout=90,
                )
                elapsed = time.time() - t0
                if r.status_code != 200:
                    last_err = f"{r.status_code}: {r.text[:200]}"
                    continue
                data = r.json()
                content = (
                    data.get("choices", [{}])[0].get("message", {}).get("content", "")
                ).strip()
                usage = data.get("usage", {})
                result = {
                    "content": content,
                    "usage": usage,
                    "model": self.model,
                    "cached": False,
                    "mock": False,
                    "elapsed_sec": round(elapsed, 1),
                    "cost_rub_est": self._estimate_cost(usage),
                    "api_base": base,
                }
                if self.use_cache:
                    self._cache_put(cache_key, result)
                return result
            except Exception as exc:
                last_err = str(exc)
                continue

        # Все шлюзы упали — fallback на mock, чтобы пайплайн не падал.
        print(f"[LLMClient] Все шлюзы недоступны ({last_err}). Переключаюсь на mock.")
        return self._mock_response(prompt, system, fallback_reason=last_err)

    def check_key(self) -> dict:
        """Проверка баланса через /key/info. Только в real-режиме."""
        if self.mock_mode:
            return {"mock": True, "balance_rub": "n/a", "message": "mock-режим"}
        for base in API_BASE_URLS:
            root = base.rstrip("/").removesuffix("/v1")
            url = root + "/key/info"
            try:
                r = requests.get(
                    url, headers={"Authorization": f"Bearer {self.api_key}"}, timeout=15
                )
                if r.status_code == 200:
                    return {
                        "mock": False,
                        "status": 200,
                        "balance": (
                            r.json()
                            if r.headers.get("content-type", "").startswith(
                                "application/json"
                            )
                            else r.text
                        ),
                        "api_base": base,
                    }
            except Exception:
                continue
        return {"mock": False, "error": "Все шлюзы недоступны"}

    # ----------------------------------------------------------------- #
    # Внутреннее
    # ----------------------------------------------------------------- #

    def _cache_key(
        self, prompt: str, system: Optional[str], max_tokens: int, temperature: float
    ) -> str:
        raw = json.dumps(
            {
                "model": self.model,
                "prompt": prompt,
                "system": system,
                "max_tokens": max_tokens,
                "temperature": temperature,
            },
            sort_keys=True,
            ensure_ascii=False,
        )
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]

    def _cache_path(self, key: str) -> Path:
        return LLM_CACHE_DIR / f"{self.model.replace('/', '_')}__{key}.json"

    def _cache_get(self, key: str) -> Optional[dict]:
        p = self._cache_path(key)
        if p.exists():
            try:
                return json.loads(p.read_text(encoding="utf-8"))
            except Exception:
                return None
        return None

    def _cache_put(self, key: str, value: dict) -> None:
        p = self._cache_path(key)
        p.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")

    def _estimate_cost(self, usage: dict) -> float:
        if not usage or self.model not in MODEL_PRICING:
            return 0.0
        p_in, p_out = MODEL_PRICING[self.model]
        in_tok = usage.get("prompt_tokens", 0) or 0
        out_tok = usage.get("completion_tokens", 0) or 0
        return round((in_tok / 1_000_000) * p_in + (out_tok / 1_000_000) * p_out, 4)

    def _mock_response(
        self, prompt: str, system: Optional[str], fallback_reason: Optional[str] = None
    ) -> dict:
        """Заглушка для offline-разработки. Возвращает осмысленный шаблон."""
        # Пытаемся вытащить ключевые слова из промпта для контекстного mock-ответа.
        prompt_lower = prompt.lower()
        if "инсайт" in prompt_lower or "insight" in prompt_lower:
            content = (
                "[MOCK ИНСАЙТ] На основе макроэкономической обстановки и профиля клиента "
                "рекомендуется рассмотреть возможность хеджирования процентного риска через "
                "проcentные свопы. Текущая ключевая ставка ЦБ РФ 14% создаёт давление на "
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
            "model": self.model,
            "cached": False,
            "mock": True,
            "elapsed_sec": 0.0,
            "cost_rub_est": 0.0,
            "fallback_reason": fallback_reason,
        }


# --------------------------------------------------------------------------- #
# CLI
# --------------------------------------------------------------------------- #

if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("--api-key", default=None)
    parser.add_argument("--model", default=DEFAULT_MODEL)
    parser.add_argument("--prompt", default="Скажи привет одним словом.")
    parser.add_argument("--no-cache", action="store_true")
    args = parser.parse_args()

    client = LLMClient(
        api_key=args.api_key, model=args.model, use_cache=not args.no_cache
    )
    print(f"Mock-режим: {client.mock_mode}")
    print(f"Модель:     {client.model}")
    print()

    # Сначала проверим ключ.
    key_info = client.check_key()
    print(f"Key info: {key_info}")
    print()

    # Затем — запрос.
    result = client.chat(args.prompt)
    print(
        f"Ответ ({result['elapsed_sec']} сек, "
        f"cached={result['cached']}, mock={result['mock']}, "
        f"cost≈{result['cost_rub_est']} ₽):"
    )
    print(result["content"])
    print(f"\nUsage: {result['usage']}")

ARG DOCKER_MIRROR=dockerhub.timeweb.cloud/library
ARG NPM_REGISTRY=https://registry.npmjs.org

# ---------------------------------------------------------------------------
# Stage 1: Build React 18 + TypeScript + Vite + @alfalab/core-components UI
# ---------------------------------------------------------------------------
FROM ${DOCKER_MIRROR}/node:20-alpine AS frontend-build
ARG NPM_REGISTRY

WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
# В РФ прямые скачивания больших архивов с registry.npmjs.org (Cloudflare) режутся ТСПУ после 16 КБ.
# Зеркало npmmirror отдаёт те же архивы с проверкой SHA-512 integrity из package-lock.json,
# а кэш /root/.npm + --prefer-offline делает повторные сборки мгновенными.
RUN --mount=type=cache,target=/root/.npm \
    sed -i "s|https://registry.npmjs.org/|${NPM_REGISTRY%/}/|g" package-lock.json && \
    npm ci --ignore-scripts --prefer-offline \
      --registry="${NPM_REGISTRY}" \
      --fetch-timeout=60000 --fetch-retries=3

COPY frontend/ ./
RUN npm run build

# ---------------------------------------------------------------------------
# Stage 2: FastAPI Python 3.12 Backend + Built Frontend Static Bundle
# ---------------------------------------------------------------------------
FROM ${DOCKER_MIRROR}/python:3.12-slim

WORKDIR /app

# Системные зависимости — без изменений.
RUN apt-get update && apt-get install -y --no-install-recommends \
    tesseract-ocr \
    tesseract-ocr-rus \
    tesseract-ocr-eng \
    libgl1 \
    libglib2.0-0 \
    build-essential \
    curl \
    && rm -rf /var/lib/apt/lists/*


COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

ENV UV_LINK_MODE=copy \
    UV_COMPILE_BYTECODE=1 \
    UV_PYTHON_DOWNLOADS=never

COPY backend/requirements* /app/backend/

# Зависимости. Если есть lock-файл (scripts/lock.sh) — ставим строго по нему: точные версии и хеши,
# без дорезолвинга; torch — отдельно, CPU-сборка из индекса PyTorch (Intel/AMD и ARM, в т.ч. Mac M1–M4);
# если сборки под платформу нет, образ всё равно собирается, а поиск по смыслу работает в словарном режиме. Иначе — по пинам requirements.txt.
RUN --mount=type=cache,target=/root/.cache/uv \
    if [ -f /app/backend/requirements.lock ]; then \
      uv pip install --system --no-deps --require-hashes -r /app/backend/requirements.lock && \
      { uv pip install --system --no-deps --index-url https://download.pytorch.org/whl/cpu \
          "$(grep -E '^torch==' /app/backend/requirements.txt)" \
        || echo "!! torch не установлен (нет сборки под эту платформу): смысловой поиск будет работать по словам"; }; \
    else \
      uv pip install --system \
        --extra-index-url https://download.pytorch.org/whl/cpu \
        --index-strategy unsafe-best-match \
        -r /app/backend/requirements.txt; \
    fi

COPY backend /app/backend
COPY --from=frontend-build /app/frontend/dist /app/frontend/dist
COPY tests /app/tests
COPY scripts /app/scripts

# Локаль + Tesseract + Python I/O кодировка.
ENV LANG=ru_RU.UTF-8
ENV LC_ALL=ru_RU.UTF-8
ENV LANGUAGE=ru:en
ENV TESSDATA_PREFIX=/usr/share/tesseract-ocr/5/tessdata
ENV PYTHONUNBUFFERED=1
ENV PYTHONIOENCODING=utf-8
ENV PYTHONUTF8=1
ENV PYTHONPATH=/app
ENV EMBED_MODEL=light

EXPOSE 8000

# Healthcheck: проверяем что backend отвечает на /health.
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
    CMD curl -fsS http://localhost:8000/health || exit 1

# Запускаем FastAPI через uvicorn.
CMD ["uvicorn", "backend.src.api.main:app", "--host", "0.0.0.0", "--port", "8000"]

FROM python:3.12-slim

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

# Если есть lock-файл с хешами (task lock) — ставим строго по нему, иначе по пинам.
RUN --mount=type=cache,target=/root/.cache/uv \
    REQ=/app/backend/requirements.txt; \
    if [ -f /app/backend/requirements.lock ]; then REQ=/app/backend/requirements.lock; fi; \
    uv pip install \
    --system \
    --extra-index-url https://download.pytorch.org/whl/cpu \
    --index-strategy unsafe-best-match \
    -r "$REQ"

COPY backend /app/backend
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

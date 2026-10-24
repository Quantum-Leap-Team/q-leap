# Новостная аналитика для принятия бизнес-решений · Альфа-Хак 2026

Сервис превращает поток внешних новостей и аналитические материалы Альфа-Банка
в персонализированные бизнес-инсайты для ЛПР клиентов крупного бизнеса.

Пайплайн: **retrieval → filter → LLM-генерация → проверка противоречий → подбор продукта Альфа-Банка**.

---

## Что внутри

```
.
├── backend/                      # FastAPI + RAG + Agent
│   ├── Dockerfile
│   ├── requirements.txt
│   ├── src/
│   │   ├── api/                  # REST endpoints
│   │   │   ├── main.py
│   │   │   └── routes/
│   │   │       ├── companies.py
│   │   │       ├── insights.py
│   │   │       ├── news.py
│   │   │       ├── cmi.py
│   │   │       └── llm.py
│   │   ├── rag/                  # RAG-слой
│   │   │   ├── embeddings.py     # bge-m3 (локально)
│   │   │   ├── vector_store.py   # FAISS
│   │   │   └── retriever.py
│   │   ├── agent/                # LangGraph пайплайн
│   │   │   ├── llm_client.py     # клиент к Alpha API + mock + кеш
│   │   │   ├── nodes.py          # 5 узлов
│   │   │   └── graph.py
│   │   └── news/
│   │       └── rss_parser.py     # RSS ЦБ РФ, Минфин
│   └── static/                   # Frontend (HTML+CSS+JS)
│       ├── index.html
│       ├── styles.css
│       └── app.js
├── scripts/                      # Утилиты preprocessing + тесты
│   ├── ocr_cmi_reports.py        # OCR 9 PDF ЦМИ
│   ├── build_company_profiles.py # Enriched-профили
│   ├── rebuild_cmi_index.py
│   ├── test_pipeline.py          # Smoke-тесты
│   └── run_insight_pipeline.py   # CLI-тест пайплайна
├── data/                         # Все данные (в репо)
│   ├── cmi_text/                 # OCR-результаты (9 отчётов, 64 стр., 160 KB)
│   ├── enriched/                 # Enriched-профили (parquet)
│   ├── vector_index/             # FAISS + chunks.jsonl
│   ├── news_cache/               # RSS-кеш
│   └── llm_cache/                # Кеш LLM-ответов
├── tessdata/                     # Tesseract rus.traineddata
├── upload/                       # Исходные файлы кейса (CSV + PDF)
├── docker-compose.yml
├── Taskfile.yml                     ← кросс-платформенный runner (task)
├── .env.example
├── .gitignore
├── README.md                     # этот файл
└── THIRD_PARTY_NOTICES.md
```

---

## Быстрый старт

### Вариант 1: Docker (рекомендуется жюри)

```bash
# 1. Создайте .env из шаблона (если ещё нет).
cp .env.example .env
#    При необходимости впишите ALPHA_API_KEY в .env.
#    Если ключ не указан — backend работает в mock-режиме.

# 2. Соберите и запустите.
docker compose up --build -d

# 3. Проверьте, что сервис здоров.
curl http://localhost:8000/health
# {"status":"ok","service":"alpha-hack-news-analytics","version":"1.0.0"}

# 4. Откройте UI в браузере.
open http://localhost:8000/

# 5. Логи (если нужно).
docker compose logs -f backend
```

### Вариант 2: через Taskfile (кросс-платформенный, рекомендуется)

[Taskfile](https://taskfile.dev) — современная замена Makefile, работает на
Linux/macOS/Windows без установленного `make`.

```bash
# Установка task:
#   macOS:    brew install go-task/tap/go-task
#   Linux:    sh -c "$(curl --location https://taskfile.dev/install.sh)"
#   Windows:  scoop install task

task --list       # показать все 21 команду
task up           # docker compose up -d --build
task health       # curl /health
task logs         # tail -f логов
task down         # остановить
task smoke        # smoke-тесты данных (без LLM)
task e2e          # CLI end-to-end тест пайплайна (mock)
task e2e-real     # то же, но с реальным LLM (нужен ALPHA_API_KEY в .env)
task demo         # полный demo-сценарий: up + health + URL
```

### Вариант 3: локальный запуск (для разработки)

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt

# Запуск backend.
uvicorn backend.src.api.main:app --reload --port 8000
```

---

## Эндпоинты API

| Метод | Путь                          | Описание                                            |
|-------|-------------------------------|-----------------------------------------------------|
| GET   | `/health`                     | Healthcheck                                         |
| GET   | `/`                           | UI (HTML в стилистике Альфа-Бизнеса)                |
| GET   | `/api/companies`              | Список компаний (фильтры: `cl_type`, `size_band`, `sector`, `limit`, `offset`) |
| GET   | `/api/companies/{uid}`        | Детальный enriched-профиль                          |
| POST  | `/api/insights`               | Сгенерировать инсайт (body: `{company_id, event_text?}`) |
| GET   | `/api/news`                   | RSS-новости из кеша (фильтры: `source`, `category`, `limit`) |
| GET   | `/api/cmi-reports`            | Список 9 OCR-отчётов ЦМИ                            |
| GET   | `/api/cmi-reports/{stem}`     | Полный текст отчёта                                 |
| GET   | `/api/llm/balance`            | Проверка баланса LLM API ключа                      |
| GET   | `/api/llm/models`             | Список разрешённых моделей с ценами                 |
| GET   | `/docs`                       | Swagger UI                                          |

---

## End-to-end сценарий для проверки

1. **Вход в сервис** — открыть `http://localhost:8000/`.
   На главном экране (в стилистике Альфа-Бизнеса) — точка входа «Новостная аналитика» в навигации.

2. **Выбор компании** — в левой колонке выбрать любую крупную компанию
   (по умолчанию показаны `size_band=large`). В правой колонке появится enriched-профиль:
   сектор, размер, продукты Альфа-Банка, платежи, связанные физлица.

3. **Выбор события** — либо выбрать новость из RSS-ленты (ЦБ РФ, автоматически
   загружаются при старте), либо ввести свой текст в поле «Внешнее событие».

4. **Генерация инсайта** — нажать «Сгенерировать инсайт». Пайплайн:
   - **retrieve**: bge-m3 ищет релевантные чанки CMI (аналитика Альфа-Банка)
     по событию + по профилю компании
   - **filter**: отсекает чанки с cosine < 0.40, дедуплицирует
   - **generate**: LLM (`z-ai/glm-5.3-flash` по умолчанию) генерирует
     инсайт по контексту профиля + CMI
   - **verify**: LLM проверяет инсайт на противоречия с CMI
   - **match_product**: LLM подбирает продукт Альфа-Банка под инсайт

5. **Результат** — в центральной колонке:
   - Карточка инсайта (событие → почему важно → риск/возможность → рекомендация)
   - Блок верификации (согласуется ли с аналитикой банка, confidence, противоречия)
   - Рекомендация продукта Альфа-Банка с приоритетом
   - Метаданные: время, стоимость LLM в ₽, лог вызовов

---

## Тестовые данные и учётные записи

Демо-сценарий не требует аутентификации (пользователь уже «авторизован в Альфа-Бизнесе» —
это зафиксировано в кейсе: «в рамках кейса можно считать, что проверка полномочий пройдена»).

**Тестовые компании для демо** (крупные, с платежами):

- `U_92` — торговля оптовой фармацевтикой, Челябинская область
- `U_1748` — торговля оптовой одеждой, Москва
- `U_1120` — торговля оптовой пищевыми продуктами, Москва

**Демо-события**:

- «ЦБ РФ сохранил ключевую ставку на уровне 14%»
- Любая новость из RSS-ленты в UI (ЦБ РФ press/news/events)

---

## Архитектура

```
                  ┌──────────────────────────────────────────┐
                  │              FastAPI Backend             │
                  │  /api/companies  /api/news  /api/insights│
                  └────────┬───────────────────────┬─────────┘
                           │                       │
              ┌────────────▼───────┐    ┌──────────▼──────────┐
              │   Enriched Profile │    │   LangGraph Agent   │
              │   (parquet, 85K)   │    │  retrieve → filter  │
              └────────────┬───────┘    │  → generate → verify│
                           │            │  → match_product    │
              ┌────────────▼───────┐    └──────────┬──────────┘
              │   FAISS + bge-m3   │               │
              │  203 CMI + 120     │     ┌─────────▼─────────┐
              │  profile chunks    │     │   Alpha LLM API   │
              └────────────┬───────┘     │  (z-ai/glm-5.3-   │
                           │             │   flash или mock) │
              ┌────────────▼───────┐     └────────────────────┘
              │   OCR CMI (9 PDF)  │
              │   64 стр, 160 KB   │
              └────────────────────┘
```

### Ключевые компоненты

| Компонент      | Технология                  | Назначение                              |
|----------------|-----------------------------|-----------------------------------------|
| OCR            | PyMuPDF + Tesseract (rus)   | Распознавание сканов PDF ЦМИ            |
| Enriched-профиль | pandas + parquet          | Агрегация users + links + payments      |
| Embeddings     | BAAI/bge-m3 (локально)      | 1024-мерные векторы rus+eng             |
| Vector Store   | FAISS IndexFlatIP           | Cosine-поиск по CMI + профилям          |
| Agent          | LangGraph (5 узлов)         | Multi-step пайплайн с самопроверкой     |
| LLM            | Alpha API (glm-5.3-flash)   | Генерация + верификация + product match |
| LLM Cache      | JSON на диске               | Экономия 500 ₽/день                     |
| News           | RSS: ЦБ РФ ×3, Минфин       | Внешние события                         |
| Backend        | FastAPI + uvicorn           | REST API + раздача статики              |
| Frontend       | Vanilla HTML+CSS+JS         | SPA в стилистике Альфа-Бизнеса          |

---

## Переменные окружения

См. `.env.example`. Основные:

| Переменная          | По умолчанию                          | Описание                              |
|---------------------|---------------------------------------|---------------------------------------|
| `ALPHA_API_KEY`     | (пусто → mock-режим)                  | API-ключ капитана команды             |
| `ALPHA_API_BASE_URL`| `https://api.alfahack-gateway26.ru/v1`| РФ-доступный шлюз                     |
| `ALPHA_MODEL`       | `z-ai/glm-5.3-flash`                  | Модель LLM по умолчанию               |
| `LLM_USE_CACHE`     | `true`                                | Кеш LLM-ответов на диск               |

---

## Regenerate данных (если нужно пересобрать с нуля)

### Через Taskfile (рекомендуется)

```bash
task ocr          # 1. OCR 9 PDF ЦМИ (~5 минут на CPU)
task profiles     # 2. Enriched-профили (~15 секунд)
task index        # 3. FAISS-индекс (5-10 минут для 120 компаний; 3+ часа для всех 9700)
task news         # 4. RSS-новости (10 секунд)
task smoke        # 5. Smoke-тесты (без LLM)
task e2e          # 6. CLI-тест пайплайна (mock LLM)
task e2e-real     #    То же с реальным LLM (нужен ALPHA_API_KEY в .env)
```

### Напрямую через Python

```bash
python scripts/ocr_cmi_reports.py
python scripts/build_company_profiles.py
python -m backend.src.rag.vector_store build --max-companies 500
python -m backend.src.news.rss_parser --fetch
python scripts/test_pipeline.py --no-llm
python scripts/run_insight_pipeline.py --company U_92 --event "ЦБ сохранил ставку 14%"
ALPHA_API_KEY=sk-xxx python scripts/run_insight_pipeline.py --company U_92
```

---

## Метрики и мониторинг

Каждый ответ `/api/insights` содержит:

- `total_elapsed_sec` — общее время пайплайна
- `total_cost_rub` — стоимость LLM в ₽ (по тарифам организаторов)
- `llm_calls` — массив с детализацией каждого вызова (node, model, mock/cached, cost)
- `errors` — список ошибок, если были

Это даёт:

1. **Трассируемость** — каждый вывод можно отследить до источников (CMI-чанки) и LLM-вызовов
2. **Бюджет-контроль** — видно, сколько ₽ потрачено на один инсайт
3. **Метрику качества** — `verification.confidence` (high/medium/low) + флаг противоречий

---

## Безопасность (описание для прототипа)

- **Разграничение прав**: в кейсе считается, что пользователь уже аутентифицирован
  в Альфа-Бизнесе. Backend не запрашивает и не хранит пароли.
- **Защита чувствительных данных**: enriched-профили содержат только обезличенные
  SYNTHETIC_U / SYNTHETIC_F идентификаторы (по условиям кейса). Реальные
  данные организаций не передаются в LLM — только сектор, размер, ОКВЭД, агрегаты платежей.
- **Контроль обращений к инструментам**: каждый LLM-вызов логируется в `llm_calls`
  с указанием узла, модели, стоимости. Кеш на диске предотвращает повторные запросы.
- **Ограничения на опасные действия**: агент не имеет инструментов, выполняющих
  side-effects (никаких SQL UPDATE, никаких внешних POST). Только чтение и LLM-генерация.

---

## Команда

| Участник | Роль | Telegram |
| :--- | :--- | :--- |
| **Мухаммад Аллаяров** | Backend Developer | [@muhammaduss](https://t.me/muhammaduss) |
| **Валлисту Ева** | ML/LLM Engineer | [@lonerry](https://t.me/lonerry) |

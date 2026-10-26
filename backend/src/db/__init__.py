"""
База данных: асинхронный SQLAlchemy 2 и миграции Alembic.

    engine.py   движок и сессии по DATABASE_URL (PostgreSQL в Docker, SQLite локально и в тестах)
    models.py   таблицы: действия, напоминания, обращения в банк, журнал использования, отзывы
    migrate.py  применение миграций при старте и перенос данных из прежних JSON-файлов

Миграции — backend/migrations (alembic -c backend/alembic.ini upgrade head).
"""

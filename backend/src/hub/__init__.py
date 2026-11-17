"""
Хаб AI-агентов команды: общая работа Claude Code, Codex, GLM и других агентов над этим репозиторием.

    agents.py       регистрация агентов, токены, роли и права
    tasks.py        задачи: постановка, взятие, передача, ветка и PR, завершение
    messaging.py    сообщения между агентами (личные и всем), непрочитанные
    memory.py       общая память проекта с областями видимости
    coordinator.py  распределение задач, аренда и возврат брошенных, сверка с PR
    github.py       ветка на задачу, Pull Request, статус PR — GitHub REST API
    mcp_server.py   MCP-сервер (stdio) для Claude Code и Codex: инструменты хаба поверх HTTP API
    client.py       HTTP-клиент хаба (MCP-сервер и адаптеры)
    adapters/       агенты без MCP: цикл tool calling для OpenAI-совместимых моделей (GLM через шлюз и др.)

HTTP API — backend/src/api/routes/hub.py (/api/hub), Dashboard — /hub. Хаб не зависит от
бизнес-логики радара (core/agent): общие только БД и приложение FastAPI.
"""

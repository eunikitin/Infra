# Архитектура работы с LLm

```mermaid
flowchart TB
    subgraph Server["Сервер инфраструктуры"]
        Dagu["Dagu<br/>Оркестрация задач"]
        Nginx["Nginx / HTTPS"]
        LiteLLM["LiteLLM<br/>Модели, ключи, лимиты, телеметрия"]
        Luna["Публичная модель gpt-6-luna"]
        OpenBao["OpenBao<br/>Секреты"]
        OpenTofu["OpenTofu<br/>Декларативная конфигурация"]
        DB[(PostgreSQL)]
        Auth[("Том OAuth<br/>Отдельная сессия на аккаунт")]
        Nginx --> LiteLLM
        LiteLLM --> Luna
        LiteLLM --> DB
        LiteLLM --> Auth
        OpenTofu -->|Настройка моделей и ключей| LiteLLM
        OpenBao -->|Секреты для настройки| OpenTofu
    end

    subgraph Client["Внешняя машина исполнителя"]
        Paseo["Paseo<br/>Управление сессиями"]
        Agent["Codex / другие агенты"]
        Projects["Локальные проекты, файлы, инструменты"]
        Paseo -->|Запуск агента| Agent
        Agent -->|Выполнение кода| Projects
    end

    subgraph Providers["Внешние провайдеры ИИ"]
        Plus["ChatGPT Plus"]
        Pro["ChatGPT Pro"]
        API["Другие LLM API"]
    end

    User[Пользователь] -->|Ручные сессии| Paseo
    Dagu -.->|Провайдер, модель, reasoning, cwd, промпт| Paseo
    Paseo -.->|ID сессии, статус, результат, запрос участия| Dagu
    Agent -.->|Responses API / виртуальный ключ| Nginx
    Luna -->|Серверный OAuth / приоритет 1| Plus
    Luna -->|Серверный OAuth / приоритет 2| Pro
    LiteLLM -->|API| API
```

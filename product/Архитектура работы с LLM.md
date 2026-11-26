# Архитектура работы с LLm

```mermaid
flowchart TB
    subgraph Server["Сервер инфраструктуры"]
        Dagu["Dagu<br/>Оркестрация задач"]
        Nginx["Nginx / HTTPS"]
        LiteLLM["LiteLLM<br/>Модели, ключи, лимиты, телеметрия"]
        OpenBao["OpenBao<br/>Секреты"]
        OpenTofu["OpenTofu<br/>Декларативная конфигурация"]
        DB[(PostgreSQL)]
        Nginx --> LiteLLM
        LiteLLM --> DB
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
        ChatGPT["ChatGPT Plus / Pro"]
        API["Другие LLM API"]
    end

    User[Пользователь] -->|Ручные сессии| Paseo
    Dagu -.->|Провайдер, модель, reasoning, cwd, промпт| Paseo
    Paseo -.->|ID сессии, статус, результат, запрос участия| Dagu
    Agent -.->|Запросы к моделям / виртуальный ключ| Nginx
    LiteLLM -->|Codex passthrough| ChatGPT
    LiteLLM -->|API| API
```
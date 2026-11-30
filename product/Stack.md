---
status: deprecated
---

> **Устаревший документ.** Перечисляет варианты стека и устаревшие пути исходной конфигурации; не отражает принятые решения об OpenBao, Kopia и вычисляемом environment/ в корне. Список инструментов допустимо использовать как справочный материал, но не как утверждённый состав или архитектуру. Не использовать как источник требований к новой реализации.
>
> Актуальные источники: [Архитектура конфигурации сервисов](./Архитектура%20конфигурации%20сервисов.md), [Архитектура резервного копирования](./Архитектура%20резервного%20копирования.md), [ROADMAP](./ROADMAP.md).

# 🖥 Экосистема разработки и инфраструктуры

## 1. Инфраструктура и виртуализация

- [**Hyper-V**](https://learn.microsoft.com/windows-server/virtualization/hyper-v/overview) — виртуальные машины и изоляция окружений.
- **[Docker](https://www.docker.com/) / [Docker Compose](https://docs.docker.com/compose/)** — контейнеризация и управление сервисами.
- [**OpenTofu**](https://opentofu.org/docs/) — декларативная конфигурация API-ресурсов в составе Environment as Code. Код группируем по компонентам в [infra/environment/](../infra/environment/), рядом с нативными настройками и workflows. Базовый стек OpenBao управляет namespace `infra` и KV v2 mount `kv` внутри него. [Возможности и границы](../InfrastructureAsCode.md) · [Базовый стек OpenBao](../infra/environment/openbao/stacks/base/)
- **[Nginx](https://nginx.org/) / [Caddy](https://caddyserver.com/)** — обратный прокси, HTTPS и маршрутизация запросов.
- [**Portainer CE**](https://www.portainer.io/) — веб-интерфейс управления Docker, контейнерами, volumes и Compose stacks.

## 2. Сеть, безопасность и доступ

- **[CoreDNS](https://coredns.io/) / [AdGuard Home](https://adguard.com/adguard-home/overview.html) / [dnsmasq](https://thekelleys.org.uk/dnsmasq/doc.html)** — локальный DNS, внутренние домены и разрешение имён.
- **[Tailscale](https://tailscale.com/) / [WireGuard](https://www.wireguard.com/) / [Headscale](https://headscale.net/)** — защищённая сеть между домашними устройствами, серверами и VPS.
- [**Authentik**](https://goauthentik.io/) — централизованная аутентификация, авторизация и SSO.
- [**Trivy**](https://trivy.dev/) — сканирование уязвимостей контейнеров, зависимостей и конфигураций.
- [**Gitleaks**](https://github.com/gitleaks/gitleaks) — обнаружение секретов и учётных данных в репозиториях.
- **[Infisical](https://infisical.com/) / [SOPS](https://github.com/getsops/sops) + [age](https://github.com/FiloSottile/age)** — управление секретами, шифрование конфигураций и контроль доступа к ключам.
- [**step-ca**](https://smallstep.com/docs/step-ca/) — собственный центр сертификации и автоматическое управление TLS-сертификатами.

## 3. Хранение, артефакты и резервирование

- **[Kopia](https://kopia.io/) / [Restic](https://restic.net/)** — резервное копирование, шифрование и восстановление данных.
- Внутренний npm-реестр для собственных пакетов проектов. [**Verdaccio**](https://verdaccio.org/)
- [**zot**](https://github.com/project-zot/zot) — локальный OCI registry для контейнерных образов и других OCI-артефактов.
- [**pgBackRest**](https://pgbackrest.org/) — резервное копирование PostgreSQL, управление WAL и восстановление на заданный момент времени.
- [**Garage**](https://garagehq.deuxfleurs.fr/) — распределённое S3-совместимое объектное хранилище.

## 4. Разработка и автоматизация

- [**Kandev**](https://kandev.ai/) — оркестрация ИИ-агентов, выполнение задач и управление процессами разработки.
- **[Windmill](https://www.windmill.dev/) / [Dagu](https://dagu.sh/)** — высокоуровневая автоматизация, интеграции сервисов и административные процессы.
- [**Jira**](https://www.atlassian.com/software/jira) — управление проектами, задачами, статусами и процессами разработки.
- **[Forgejo](https://forgejo.org/) + [Forgejo Actions](https://forgejo.org/docs/latest/user/actions/overview/)** — Git-хостинг, CI/CD, автоматизация сборок и тестирования с собственными runners.
- [**Renovate**](https://docs.renovatebot.com/) — автоматическое отслеживание и обновление зависимостей через pull requests.
- [**Semaphore UI**](https://semaphoreui.com/) — веб-интерфейс для запуска Ansible, OpenTofu и других инфраструктурных сценариев.
- [**Unleash**](https://www.getunleash.io/) — управление feature flags, постепенный выпуск и включение функций без нового деплоя.
- [**GSD**](https://opengsd.net/) - исполнительный Harness агента

## 5. LLM-инфраструктура и MCP

- [**LiteLLM Proxy**](https://docs.litellm.ai/) — единый шлюз к LLM-провайдерам, маршрутизация моделей, учёт использования и MCP Gateway.
- **[Langfuse](https://langfuse.com/) / [Arize Phoenix](https://arize.com/docs/phoenix/)** — трассировка LLM-вызовов, анализ работы агентов, расходов, задержек и качества результатов.
- [**Promptfoo**](https://www.promptfoo.dev/) — автоматическое тестирование LLM, оценка качества ответов и регрессионное тестирование промптов и агентов.

## 6. Документация, требования и управление знаниями

- [**Obsidian**](https://obsidian.md/) — Markdown-редактор, wikilinks, граф связей и навигация по документации.
- [**ReqSeq**](https://github.com/ThomasBirkmaier/ReqSeq) — управление требованиями, идентификаторы, версии и прослеживаемость зависимостей.
- [**StrictDoc**](https://strictdoc-project.github.io/) — структурированная документация и формальное управление требованиями.
- [**SpecForge**](https://github.com/Monotoba/specforge) — связанные спецификации, требования, решения и проектный контекст.
- [**QMD**](https://github.com/tobi/qmd) — локальный поиск по документации и предоставление релевантного контекста ИИ-агентам.
- [**SpecWeave**](https://github.com/anton-abyzov/specweave) — spec-driven разработка, управление спецификациями и синхронизация с задачами.

**Примечание:** ReqSeq, StrictDoc и SpecForge — кандидаты для сравнения, а не обязательно три одновременно нужных инструмента. SpecWeave охватывает более широкий процесс разработки, а QMD решает отдельную задачу поиска контекста.

## 7. Контроль качества, тестирование и политики

- [**markdownlint-cli2**](https://github.com/DavidAnson/markdownlint-cli2) — проверка структуры и оформления Markdown.
- [**Vale**](https://vale.sh/) — проверка стиля текста и соблюдения правил технической документации.
- [**lychee**](https://github.com/lycheeverse/lychee) — поиск битых ссылок.
- **[JSON Schema](https://json-schema.org/) / [CUE](https://cuelang.org/)** — формальная валидация структуры документов, метаданных и требований.
- [**Playwright**](https://playwright.dev/) — автоматизированное браузерное тестирование, E2E-сценарии и визуальные регрессии.
- **[Open Policy Agent](https://www.openpolicyagent.org/) + [Conftest](https://www.conftest.dev/)** — Policy as Code, автоматическая проверка инфраструктурных конфигураций и соблюдения правил.
- [**OWASP ZAP**](https://www.zaproxy.org/) — динамическое тестирование безопасности веб-приложений и API.

## 8. Мониторинг и наблюдаемость

- [**Grafana**](https://grafana.com/grafana/) — визуализация метрик, логов, дашбордов и аналитики.
- [**Prometheus**](https://prometheus.io/) — сбор и хранение метрик инфраструктуры и приложений.
- [**Loki**](https://grafana.com/oss/loki/) — хранение и поиск логов.
- [**Alloy**](https://grafana.com/docs/alloy/latest/) — агент сбора и доставки телеметрии.
- [**Uptime Kuma**](https://github.com/louislam/uptime-kuma) — проверка доступности сайтов, серверов и сервисов, уведомления о сбоях.
- [**Grafana Tempo**](https://grafana.com/oss/tempo/) — распределённая трассировка запросов между сервисами.

## 9. Управление, интерфейсы и уведомления

- [**Homepage**](https://gethomepage.dev/) — единый портал для доступа ко всем сервисам с виджетами и статусами.
- [**ntfy**](https://ntfy.sh/) — централизованная система push-уведомлений через HTTP API для событий, ошибок и результатов автоматизации.

---

## Статус каталога

- Основной список — выбранные для исследования компоненты и альтернативы.
- Инструменты с `/` — варианты для сравнения, а не обязательная совместная установка.
- Перед внедрением необходимо проверить совместимость, требования к ресурсам, лицензии и возможности интеграции.

**Цель экосистемы:** построить переносимую, автоматизированную платформу разработки с ИИ-агентами, сквозной прослеживаемостью требований, контролем качества, управляемыми workflow и минимальным необходимым участием человека.

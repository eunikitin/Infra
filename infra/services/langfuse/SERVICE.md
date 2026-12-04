# Langfuse

## Устройство сервиса

Langfuse — платформа наблюдаемости LLM-приложений, управления промптами, датасетами и оценки качества. Langfuse project является нативной областью данных Langfuse, а не проектом Infra. Один проект Infra может использовать несколько Langfuse projects; методология также может декларировать собственные проекты наблюдаемости.

| Компонент | Назначение |
| --- | --- |
| `@infra/service-langfuse` | TypeScript API деклараций ресурсов и операций |
| `automation/configuration/` | Исходные runtime.env, valkey.conf и настройки адаптеров |
| `environment/langfuse/` | Вычисленные конфигурации и декларации ресурсов |
| langfuse-web | UI, API, приём телеметрии |
| langfuse-worker | Обработка данных и фоновые задачи, включая оценки |
| langfuse-postgres | Метаданные и конфигурация |
| langfuse-clickhouse | Аналитические данные наблюдаемости |
| langfuse-valkey | Очереди и кеш |
| langfuse-s3 | S3-совместимое хранилище SeaweedFS |
| OpenBao | Runtime credentials, OIDC secret, API keys |
| Authentik | Вход в UI по OIDC |
| Nginx | HTTPS по адресу https://langfuse.lan/ |

Текущая версия Langfuse в Compose — 4.88.0. Постоянное состояние хранится в Docker volumes langfuse-postgres, langfuse-clickhouse, langfuse-valkey, langfuse-s3. Исходные конфиги пока находятся в infra/environment/langfuse/.

```mermaid
flowchart TD
    Decl["Декларации ресурсов"] --> G["Generate"]
    B["Базовая конфигурация"] --> G
    G --> C["Runtime config и каталог ресурсов"]
    C --> A["Адаптеры синхронизации"]
    O["OpenBao"] --> A
    A --> W["Langfuse web / worker"]
    W --> P["PostgreSQL"]
    W --> CH["ClickHouse"]
    W --> V["Valkey"]
    W --> S["S3"]
    N["Nginx / Authentik"] --> W
    L["LiteLLM / SDK / OTLP"] --> W
```

### Базовая конфигурация

- Организация infra (Infra), создаваемая при headless initialization.
- OIDC-вход через Authentik; вход по username/password отключён.
- Runtime credentials в infra/kv/langfuse/runtime, OIDC client secret в infra/kv/langfuse/oidc.
- API keys существующих проектов в infra/kv/langfuse/projects/<id>, KV version 1.
- Проекты infra, fatemystery и guildmaster сейчас заданы статическим projects.json; в новой реализации они определяются декларациями и создаются с нуля; перенос прежних dev IDs и credentials не требуется.

Langfuse владеет собственными runtime-настройками и декларирует необходимые интеграции OpenBao и Authentik. Управляющая операция применяет их до запуска зависимых компонентов.

### Механизмы применения

Не все ресурсы Langfuse доступны через один административный API.

| Область | Механизм |
| --- | --- |
| Runtime-конфигурация | Docker Compose |
| Первичная организация, проект и API keys | Headless initialization |
| Административные организации, memberships и управление проектами | Instance Management API / Organization API при наличии необходимых EE-возможностей |
| Промпты, датасеты, оценки и другие ресурсы внутри проекта | Project-scoped Public API / SDK |
| Traces, observations, sessions, scores и результаты экспериментов | Runtime API / OTLP / SDK |

Существует beta Terraform provider langfuse/langfuse. Само наличие провайдера не устраняет ограничения административного API. Не вводить зависимость от Enterprise Edition ради автоматизации текущего OSS-развёртывания. Провайдер допустим для поддерживаемых ресурсов после проверки лицензии, API и работы с секретами. На первом этапе использовать существующий headless initializer и публичный API.

Текущий механизм читает inventory проектов и public keys через SELECT в PostgreSQL, создаёт отсутствующие ключи в OpenBao и запускает временный langfuse-web через Docker Compose run с LANGFUSE_INIT_PROJECT_* и отключёнными миграциями. Основной web/worker не перезапускаются при добавлении проекта. Затем проверяется принадлежность ключей проекту через HTTPS /api/public/projects, временный контейнер останавливается.

Это механизм создания и проверки, не полноценный CRUD. Он не обновляет имя существующего проекта, не управляет всеми API keys, не переносит проект в другую организацию. Прямые записи во внутреннюю БД не являются поддерживаемым API. Чтение inventory инкапсулировать в версионно-зависимом адаптере.

## Ресурсы

В Langfuse проекты принадлежат организациям, а ключи, datasets и другие ресурсы — проектам. Declaration API описывает каждый ресурс самостоятельной декларацией. Методы читают идентичность родительского ресурса и записывают её в новую декларацию. Связи можно задавать самими декларациями. Фактические ресурсы настраиваются при применении. [[product/infra/Ресурсы|Ресурсы]], [[product/infra/services/Declaration API|Declaration API]]

### Organization

```typescript
const organization = langfuse.organization({
  id: 'infra',
  name: 'Infra',
})
```

Организация содержит проекты, членство пользователей, роли и общие настройки. Базовая организация infra доступна как существующая декларация; повторное объявление совместимой конфигурации не создаёт вторую организацию.

Организации и memberships являются фундаментальными сущностями, но полноценное управление ими ограничено доступными административными API. В OSS гарантируемый сценарий — существующая базовая организация и поддерживаемая первичная инициализация. Дополнительные организации, назначения ролей, memberships и изменение настроек объявляются как целевые возможности; при отсутствии адаптера sync сообщает о неподдерживаемом действии, а не игнорирует декларацию.

### Project

```typescript
const project = organization.project({
  id: 'fatemystery',
  name: 'FateMystery',
})
```

Проект — граница хранения трассировок, промптов, оценок и credentials. Идентичность декларации задаётся стабильным логическим ID и принадлежностью организации; Langfuse ID сохраняется при повторном применении. При использовании API, который сам назначает ID, хранить соответствие с логическим ID в защищённом состоянии управления.

Объект предоставляет методы создания API keys, prompts, datasets, score configs, evaluators, LLM connections и других проектных ресурсов.

Исчезновение декларации управляемого проекта означает его удаление после согласования последствий, включая данные проекта, и необходимого резервирования. Удаление и изменение имени выполняются только поддерживаемым адаптером; при отсутствии возможности сообщить об ограничении.

### API key

```typescript
const ingestion = project.apiKey({
  name: 'ingestion',
})
```

API key — пара public key / secret key проекта. Для базового ingestion key определяются стабильные KV paths и начальная версия; при повторном применении новой конфигурации автоматической ротации нет.

Декларация ingestion может экспортироваться и передаваться потребителям. Типизированная runtime-функция langfuse.getApiKey(ingestion, context) возвращает publicKey и secretKey после создания и проверки credentials. Аналогично getProject(project, context) получает фактические параметры проекта. Secret key хранится в OpenBao, не в вычисляемой конфигурации. Источник значений зависит от адаптера: существующий headless initializer допускает заранее сформированные ключи; административный API может выдавать их при создании. При создании через API с однократной выдачей секрета нужно учитывать частичный сбой между выпуском и сохранением.

Дополнительные ключи и их отзыв/ротация требуют поддерживаемого административного API или явной процедуры. Не обещать их автоматическую реализацию через headless initialization. При существующем проекте без соответствующих credentials требуется восстановление, а не молчаливая генерация новой пары.

### Prompt

```typescript
const prompt = project.prompt({
  name: 'requirement-review',
  type: 'text',
  content: 'Review the requirement: {{requirement}}',
  labels: ['production'],
  config: { temperature: 0 },
})
```

Декларирует версионируемый текстовый или chat prompt, config, labels и tags. Синхронизация сравнивает управляемое содержимое с применённой версией. При изменении создаёт новую версию; повторная синхронизация не создаёт дубликатов. Labels продвигаются согласно явной декларации, не перезаписывая чужие изменения без обнаружения конфликта.

Промпты могут принадлежать методологии или проекту. Не каждый промпт Langfuse обязан храниться в Infra: вручную созданные сущности остаются вне управления, пока не импортированы явно.

### Dataset

```typescript
const dataset = project.dataset({
  name: 'requirement-review-cases',
  description: 'Regression cases for requirement review',
})

const item = dataset.item({
  id: 'ambiguous-requirement',
  input: { requirement: 'The service must be fast' },
  expectedOutput: { verdict: 'ambiguous' },
})
```

Dataset содержит тестовые примеры, input, expected output и metadata. Элементы имеют стабильную идентичность для идемпотентной синхронизации. Допускается загрузка набора из исходного файла либо TypeScript-деклараций.

Декларируемые эталонные наборы и данные, собранные в UI из реальных трассировок, имеют разные источники владения. Sync не удаляет внешние и вручную созданные элементы; исчезновение декларации ранее управляемого элемента означает его удаление после согласования и необходимого резервирования, если адаптер это поддерживает. Обновление эталона не уничтожает результаты старых экспериментов. Содержимое тестовых данных не должно включать secrets или неразрешённые персональные данные.

### Score config

```typescript
const quality = project.scoreConfig({
  name: 'requirement-quality',
  dataType: 'NUMERIC',
  minValue: 0,
  maxValue: 1,
})
```

Определяет схему метрики оценки: имя, описание, тип, числовые границы либо категории. Score config — конфигурация, score — полученный результат оценки. Изменение несовместимой схемы требует отдельной версии или миграции, чтобы исторические результаты сохраняли смысл.

### LLM connection и Model definition

```typescript
const judgeConnection = project.llmConnection({
  provider: 'litellm',
  adapter: 'openai',
  baseUrl: 'https://litellm.lan/v1',
  apiKey: judgeKey,
})
```

judgeKey — декларация виртуального ключа LiteLLM; фактическое значение получаем через litellm.getVirtualKey(judgeKey, context) при применении. LLM connection позволяет Langfuse самостоятельно выполнять LLM-вызовы, например в evaluators и experiments. Не путать её с ingestion credentials и конфигурацией стоимости моделей.

project.modelDefinition() описывает модель для учёта usage/cost: идентичность/правило сопоставления, поддерживаемые единицы и цены. Не создавать вторую несовместимую базу цен: согласовать источник данных с LiteLLM и сохранить реально переданную стоимость, если она уже получена при ingestion.

Внутреннее подключение к LiteLLM требует разрешённого сетевого маршрута, TLS trust и проверки ограничений исходящих соединений Langfuse. Конкретные API-параметры и возможность настройки через используемую версию Public API проверяются при реализации.

### Evaluator и Evaluation rule

```typescript
const evaluator = project.evaluator({
  name: 'requirement-review-judge',
  type: 'llm-as-judge',
  prompt: 'Assess clarity of this requirement: {{input}}',
  output: {
    type: 'numeric',
    min: 0,
    max: 1,
  },
  model: {
    connection: judgeConnection,
    name: 'judge-model',
  },
})

const rule = evaluator.rule({
  target: 'observation',
  sampling: 0.1,
  variables: { input: 'input' },
  enabled: false,
})
```

Evaluator описывает алгоритм оценки, входные переменные, структуру результата, модель и при необходимости ссылку на score config. Правило определяет, к каким данным и с какой частотой применяется evaluator, включая фильтры и mapping переменных. Конкретные типы evaluator и targets соответствуют API установленной версии Langfuse.

Разделять шаблон оценки и активную автоматическую обработку. Декларация evaluator не запускает массовую оценку исторических данных. Активация online rules, backfill и дорогостоящих оценок должна быть выражена явно. При наличии поддержки code evaluators допускается отдельный тип, не требующий LLM.

### Annotation queue

```typescript
const queue = project.annotationQueue({
  name: 'requirement-review',
  scoreConfigs: [quality],
})
```

Декларирует очередь ручной оценки и её scoring schema. Наполнение очереди реальными traces/observations, назначения задач и результаты аннотаций относятся к runtime API.

### Другие проектные настройки

| Возможность | Целевой контракт |
| --- | --- |
| Access / membership | Ссылки на пользователей и нативные роли, с учётом EE |
| Retention | Явная политика хранения, без скрытого удаления данных |
| Dashboards | Декларации управляемых представлений при наличии подходящего API |
| Webhooks и интеграции | Нативные настройки и декларации секретов |
| Experiments | Воспроизводимые определения запусков; исполнение отдельной операцией |

Перечень описывает область API, а не обещание поддержки всех операций текущим OSS-адаптером.

### Композиция

```typescript
const organization = langfuse.organization({ id: 'infra', name: 'Infra' })

const project = organization.project({
  id: 'fatemystery',
  name: 'FateMystery',
})

const ingestion = project.apiKey({ name: 'ingestion' })

const quality = project.scoreConfig({
  name: 'implementation-quality',
  dataType: 'NUMERIC',
  minValue: 0,
  maxValue: 1,
})

const dataset = project.dataset({
  name: 'implementation-regression',
})

const key = litellm.virtualKey({
  name: 'paseo-fatemystery',
  langfuse: {
    project,
    apiKey: ingestion,
  },
})

export default defineProject({
  name: 'FateMystery',
  requires: [organization, project, ingestion, quality, dataset, key],
})
```

Пример LiteLLM показывает целевую связь, а не утверждённую сигнатуру его API. LiteLLM не ищет Langfuse project по имени Infra project. Он получает непосредственно декларации project и ingestion, а фактические credentials — через langfuse.getApiKey(config.langfuse.apiKey, context) при применении.

Компонент явно включает в `requires` декларации организации, проекта и каждого нужного ресурса, в том числе элементов datasets и правил evaluators. Langfuse объединяет декларации одной организации по общим для всех источников правилам и проверяет конфликты. [[product/infra/components/Требования|Требования]], [[product/infra/services/Композиция ресурсов|Композиция ресурсов]]

### Runtime API

Traces, observations, sessions, фактические scores и результаты экспериментов относятся к данным выполнения. Их запись, чтение и аналитические запросы выполняются через runtime API.

Для runtime используется официальный SDK, Public API или OTLP, при необходимости предоставляемые через клиентский объект проекта. Не создавать собственную обёртку над каждым методом Langfuse без потребности.

Promptfoo и другие внешние инструменты оценки могут передавать scores и ссылки на результаты при наличии соответствующей интеграции. Langfuse хранит наблюдения и результаты, а не определяет методологию Infra.

## Операции

| Операция | Назначение |
| --- | --- |
| generate | Вычислить runtime-конфигурацию и декларации ресурсов |
| bootstrap | Подготовить credentials и интеграции, запустить компоненты и согласовать ресурсы |
| sync | Применить изменения через доступные адаптеры |
| health | Проверить инфраструктуру, API и управляемые ресурсы |
| backup | Резервировать согласованное постоянное состояние |
| restore | Восстановить состояние и интеграции |
| reset | Явный полный сброс |
| clientConfiguration | Предоставить адрес и разрешённые ссылки на credentials |

### generate

Получить полный набор деклараций. Объединить декларации организаций, проектов и их ресурсов, проверить идентичность, ссылки и параметры. Сформировать runtime.env, valkey.conf, projects.json и декларации проектных ресурсов в environment/langfuse/.

Значения credentials не включаются в файлы. Каталог projects.json больше не редактируется вручную. Runtime API и контейнеры не вызываются.

### bootstrap

```mermaid
flowchart TD
    G["Generate"] --> O["OpenBao: runtime credentials"]
    O --> A["Authentik: OIDC"]
    A --> C["Запуск DB / ClickHouse / Valkey / S3"]
    C --> W["Запуск web и worker"]
    W --> I["Организации / проекты / ключи"]
    I --> P["Ресурсы проектов через Public API"]
    P --> H["Проверка"]
    H --> L["Готовность интеграций LiteLLM / SDK"]
```

Сохранить существующий порядок и механизмы восстановления credentials. Nginx и Authentik управляются своими сервисами; составная операция обеспечивает доступность HTTPS перед проверками API. Основной web выполняет штатные миграции. Временные initializer containers не должны повторно выполнять миграции.

### sync

1. Сопоставить актуальные декларации с применённым состоянием и возможностями адаптеров.
2. Проверить существование организаций, проектов и ключей; создать отсутствующие поддерживаемым способом.
3. После готовности project keys согласовать prompts, datasets, score configs, connections, evaluators и другие управляемые ресурсы через доступный API.
4. Проверить результат и опубликовать применённое представление.

Различать unsupported, failed и успешный no-op. Если нужная административная возможность недоступна, не сообщать об успешной синхронизации ресурса. Не применять заведомо неподдерживаемый или разрушительный план молча.

Для публичных API без полноценного state provider понадобится устойчивое сопоставление логических IDs с удалёнными IDs, версиями и последним применённым состоянием. Конкретный механизм этого хранения определяется общим контрактом Infra; не хранить в вычисляемом environment/. Не делать вывод о владении ресурсом только по совпадению имени.

Добавление проекта и изменение проектных ресурсов не требуют остановки основного Langfuse при использовании текущего initializer или API. Изменения runtime config согласуются отдельно через Compose. Исчезновение декларации управляемого ресурса означает его удаление после согласования плана и необходимого резервирования, в пределах возможностей адаптера. При отсутствии поддерживаемого удаления сообщить об ограничении. Внешние данные и ресурсы не удаляются только из-за отсутствия декларации; каскадные последствия удаления управляемого ресурса отражаются в плане.

### health

Проверить доступность web, worker, PostgreSQL, ClickHouse, Valkey и S3. Проверить HTTPS, идентичность управляемых проектов и действительность API keys через /api/public/projects. При необходимости выполнять контролируемую проверку ingestion и обработки фоновой задачи, учитывая асинхронность.

Не использовать реальные секреты в отчётах и не запускать платную LLM-оценку при обычном healthcheck.

### backup / restore

Резервировать согласованное состояние PostgreSQL, ClickHouse, Valkey и S3, необходимые runtime credentials, API keys и OIDC secret. Учитывать очереди необработанных событий и взаимосвязь метаданных, аналитических данных и объектов S3.

Стратегия согласованной копии и порядок восстановления определяются общей архитектурой backup/restore. После восстановления проверить существующие проекты, ключи, исторические данные, промпты и оценки, не инициируя повторную генерацию credentials.

### reset

Остановить компоненты и явно согласовать удаление только относящихся к Langfuse volumes, состояния адаптеров и связанных credentials. Reset может уничтожить накопленные данные наблюдаемости и результаты оценки; не использовать его для исправления обычного несоответствия конфигурации.

### clientConfiguration

Предоставляет публичный URL Langfuse и сведения о разрешённых проектных интеграциях. Доступ к credentials предоставляется авторизованным потребителям по общей модели Infra API/Client; secret key не публикуется в общедоступном manifest. TypeScript-экспорт декларации сам по себе не предоставляет права доступа.

Для LiteLLM и других серверных потребителей используются декларации ключей конкретного Langfuse project и типизированный runtime API Langfuse. Для клиентского SDK или MCP выдаются только необходимые полномочия. Наличие MCP endpoint и поддерживаемые инструменты сверяются с установленной версией.

---

Документ описывает целевую модель. Текущая реализация управляет runtime credentials и создаёт/проверяет проекты и ingestion keys через headless initialization. Остальные декларативные операции предстоит реализовать. Сигнатуры API проектные, совместимость всех публичных endpoints с версией 4.88.0 и условия лицензии отдельных возможностей требуют проверки. Работающий стек не изменялся.

Источники:

- https://langfuse.com/self-hosting/administration/headless-initialization
- https://langfuse.com/self-hosting/administration/instance-management-api
- https://langfuse.com/docs/administration/scim-and-org-api
- https://github.com/langfuse/terraform-provider-langfuse
- https://langfuse.com/docs/api-and-data-platform/features/public-api
- https://langfuse.com/docs/administration/llm-connection
- https://langfuse.com/docs/evaluation/core-concepts
- https://langfuse.com/docs/evaluation/evaluation-methods/llm-as-a-judge
- https://langfuse.com/docs/evaluation/evaluation-methods/annotation-queues
- https://langfuse.com/docs/evaluation/scores/data-model


## Terraform-провайдер: исследование и направление реализации

Вместо разработки собственного механизма управления состоянием Langfuse целесообразно исследовать расширение существующего Terraform-провайдера. OpenTofu обеспечит state, планирование, граф зависимостей, импорт и обнаружение изменений; провайдер реализует взаимодействие с Langfuse.

Рассмотрены два провайдера:

- [langfuse/langfuse](https://github.com/langfuse/terraform-provider-langfuse) — основной community-maintained провайдер.
- [kenzo0107/langfuse](https://github.com/kenzo0107/terraform-provider-langfuse) — альтернативный провайдер на Go, версия 0.2.1, 18 типов ресурсов по результатам предварительного исследования.

### Сравнение покрытия

| Возможность | Приоритет Infra | langfuse/langfuse | kenzo0107/langfuse |
| --- | --- | --- | --- |
| Organization | Высокий | Да | Нет |
| Project | Высокий | Да | Да |
| API Key | Высокий | Да | Да |
| Score Config | Высокий | Нет | Да |
| Model Definition | Высокий | Нет | Да |
| Dashboard | Высокий | Нет | Нет |
| LLM Connection | Средний | Да | Да |
| Dataset | Средний | Нет | Да |
| Dataset Item | Средний | Нет | Да |
| Evaluator | Средний | Нет | Да |
| Prompt | Низкий | Нет | Да |
| Annotation Queue | Низкий | Нет | Да |

Основной провайдер покрывает 4 из 12 рассматриваемых возможностей, альтернативный — 10 из 12. Альтернативный также содержит ресурс evaluation rule для управления правилами автоматических оценок.

Наличие ресурса означает наличие реализации в провайдере, а не гарантированную доступность в бесплатной редакции Langfuse, полноту CRUD или совместимость с установленной версией 4.88.0.

### Необходимые доработки для OSS

Предварительная оценка при использовании kenzo0107/langfuse как основы:

| Ресурс | Доработка или проверка | Сложность |
| --- | --- | --- |
| Organization | Исследовать создание через headless initialization | Средняя |
| Project | Добавить механизм создания через OSS headless initialization, чтение inventory и импорт | Средняя |
| API Key | Поддержать начальные ключи в OSS и безопасное взаимодействие с OpenBao | Средняя |
| Score Config | Проверить существующую реализацию | Низкая |
| Model Definition | Проверить схему учёта usage/cost, при необходимости расширить | Низкая |
| Dashboard | Реализовать новый ресурс через API dashboards | Средняя |
| Dashboard Widget | Реализовать новый ресурс через API widgets | Средняя |
| LLM Connection | Проверить существующую реализацию и работу с секретами | Низкая |
| Dataset | Проверить существующую реализацию | Низкая |
| Dataset Item | Проверить существующую реализацию и стабильность идентификаторов | Низкая |
| Evaluator / Evaluation Rule | Проверить совместимость с актуальным API | Средняя |
| Prompt | Проверить версионирование и идемпотентность | Низкая |
| Annotation Queue | Проверить существующую реализацию | Низкая |

Оценки качественные, без тестирования исходного кода. Сложность административных ресурсов может оказаться существенно выше, если необходимые операции отсутствуют в OSS API. Форк провайдера не снимает лицензионные и технические ограничения сервера Langfuse.

### Dashboards

По результатам предварительного исследования, 17 июля 2026 года Langfuse добавил публичные endpoints управления dashboards и widgets, включая создание, чтение, обновление и удаление.

Endpoints обозначены как unstable. Перед реализацией проверить их наличие в установленной версии, схему данных, условия доступности и устойчивость идентификаторов. При подтверждении поддержки не требуется прямая запись во внутреннюю БД Langfuse.

### Организации, проекты и ключи

Существующий код configureLangfuseProjects() уже реализует существенную часть необходимой логики:

- чтение inventory проектов и ключей;
- создание отсутствующих credentials через OpenBao;
- запуск временного headless initializer;
- проверку создания проекта и работоспособности ключей;
- сохранение существующих credentials при повторном запуске.

Эту логику можно переиспользовать при реализации Terraform-ресурсов. Необходимо определить границу между провайдером, управляющей операцией Infra и OpenBao, чтобы не сохранять секретные значения в вычисляемой конфигурации и по возможности не записывать их в state.

Headless initialization не является полноценным административным CRUD API. Переименование и удаление проектов, управление дополнительными API keys и их ротация требуют отдельного исследования. Неподдерживаемые операции должны завершаться понятной ошибкой, а не имитировать успешное применение. Прямые изменения внутренней БД не рассматриваются как штатный механизм.

### Предлагаемое направление

Исследовать форк kenzo0107/terraform-provider-langfuse как наиболее полную из найденных реализаций. Публичный TypeScript API Langfuse при этом не меняется: провайдер является внутренним механизмом применения деклараций.

1. Проверить исходный код, лицензию, схемы ресурсов и совместимость с OpenTofu и Langfuse 4.88.0.
2. Проверить готовые ресурсы Score Config и Model Definition.
3. Реализовать недостающие OSS-сценарии Organization, Project и API Key с переиспользованием существующей логики Infra.
4. Добавить Dashboard и Dashboard Widget после проверки публичного API.
5. Проверить создание, импорт существующих ресурсов, повторный apply без изменений, обнаружение drift, обработку неподдерживаемых операций и защиту секретов.
6. Расширять поддержку остальных ресурсов по мере появления сценариев использования.

Первый приоритет — Organization, Project, API Key, Score Config, Model Definition и Dashboard, необходимые для сбора и анализа затрат. Остальные ресурсы не требуют немедленной доработки.

Если подход подтвердится, OpenTofu state заменит необходимость разработки отдельного универсального механизма хранения применённого состояния для ресурсов, которыми управляет провайдер.

Это предварительное направление реализации, уточняющее раздел «Механизмы применения». Форк ещё не создан, провайдер не установлен и не протестирован. Окончательный выбор основы и объём доработок определяются после проверки.

Источники:

- https://registry.terraform.io/providers/langfuse/langfuse/latest/docs
- https://registry.terraform.io/providers/kenzo0107/langfuse/latest/docs
- https://github.com/kenzo0107/terraform-provider-langfuse
- https://langfuse.com/docs/api-and-data-platform/features/public-api
- https://langfuse.com/self-hosting/administration/headless-initialization
- https://langfuse.com/self-hosting/administration/instance-management-api

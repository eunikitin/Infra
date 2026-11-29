# Authentik

## Устройство сервиса

Authentik — централизованный сервис управления идентичностями, аутентификацией, авторизацией и интеграцией приложений. Он предоставляет нативные сущности Authentik, не знает о проектах и методологиях Infra.

| Компонент | Назначение |
| --- | --- |
| `@infra/service-authentik` | TypeScript API расширений и операций |
| `automation/configuration/` | Базовые настройки, исходные OpenTofu-стеки и lock-файлы |
| `environment/authentik/` | Вычисленные конфигурации и параметры OpenTofu |
| authentik | Web/API и embedded outpost |
| authentik-worker | Фоновые операции и первичная инициализация |
| authentik-db | Выделенная PostgreSQL |
| `data/authentik/postgres/` | Постоянные данные Authentik |
| `data/authentik/storage/` | Файловое хранилище |
| OpenBao | Пароли, bootstrap token, secret key, credentials интеграций |
| Nginx | HTTPS по адресу https://authentik.lan/ |
| OpenTofu | Декларативное управление ресурсами через API Authentik |

Пути отражают целевую архитектуру. Текущие стеки находятся в infra/environment/authentik/.

```mermaid
flowchart TD
    E["Расширения"] --> G["Generate"]
    B["Базовые настройки"] --> G
    G --> T["OpenTofu-стеки"]
    T --> A["Authentik API"]
    O["OpenBao / декларации секретов"] --> T
    O --> S["Authentik server / worker"]
    A --> S
    S --> D["PostgreSQL и storage"]
    N["Nginx"] --> S
    S --> C["OIDC / SAML / Proxy / LDAP"]
```

Базовая конфигурация обеспечивает существование административной учётной записи, стандартных flows, группы authentik Admins, signing certificate и embedded outpost. Встроенные сущности используются через ссылки на существующие ресурсы, без повторного создания.

Credentials первичной инициализации сейчас хранятся в OpenBao по адресу infra/kv/authentik: email, password, token, postgres_password, secret_key. Повторная настройка не генерирует новые значения при существующем состоянии. При наличии PostgreSQL без соответствующих credentials требуется восстановление.

Текущие OpenTofu-стеки:

| Стек | Backend schema | Интеграция |
| --- | --- | --- |
| dagu | authentik_dagu | Proxy Forward Auth, приложение, доступ группы администраторов, embedded outpost |
| litellm | authentik_litellm | OIDC, приложение и доступ группы администраторов |
| langfuse | authentik_langfuse | OIDC, приложение и доступ группы администраторов |

Используются goauthentik/authentik 2026.8.2 и для OAuth2-провайдера Langfuse дополнительно magodo/restful 0.26.0 с ephemeral_body. State и сохранённые планы зашифрованы. Новая реализация разворачивается с нуля. Перенос ресурсов, IDs, client IDs, секретов, backend schemas и state прежнего dev-окружения не требуется.

## Расширения

API отражает нативную модель Authentik. Самостоятельные переиспользуемые сущности создаются на уровне сервиса; отношения и подчинённые сущности — через объект владельца отношения. Декларации не обращаются к API, не генерируют секреты и не меняют глобальное состояние.

### User, Group, Role

Управление учётными записями, группами и административными разрешениями.

```typescript
const operators = authentik.group({
  name: 'fatemystery-operators',
})

const user = authentik.user({
  username: 'operator',
  name: 'Operator',
  email: 'operator@example.lan',
  groups: [operators],
})

const role = authentik.role({
  name: 'fatemystery-operator',
})
```

- user: username, имя, email, тип, active, attributes, группы, при необходимости ссылка на начальные credentials.
- group: имя, родительская группа, attributes, членство и роли.
- role: именованная роль Authentik, административные и объектные разрешения.

Членство и назначения ролей декларируются ссылками на объекты. Административные разрешения Authentik не равнозначны доступу к прикладному приложению: последний управляется policy bindings и при необходимости entitlements.

Service account — тип пользователя Authentik. API должен позволять декларировать сервисные учётные записи, назначать им минимальные полномочия, управлять API tokens и app passwords. Учётные данные создаются или предоставляются на этапе sync, сохраняются в OpenBao; обычная синхронизация не ротирует их. Конкретный способ выпуска и сохранения токенов зависит от возможностей API и провайдера.

Реальные пароли, токены и секреты не включаются в декларации. Удаление управляемого пользователя, группы или административной роли при исчезновении декларации отражается в плане, согласуется с учётом зависимостей и требует необходимого резервирования; внешние и вручную созданные пользователи не удаляются из-за отсутствия в декларациях.

### Policy и Policy binding

Политика — самостоятельная переиспользуемая сущность. Она определяет условия доступа или выполнения операции.

```typescript
const policy = authentik.policy({
  name: 'example-policy',
  type: 'expression',
  config: {
    expression: 'return request.user.is_active',
  },
})
```

Типизированные варианты охватывают нативные типы политик, включая expression, password, reputation и другие поддерживаемые Authentik варианты. Конкретные схемы параметров соответствуют типу политики.

Binding декларируется через объект назначения: application, flow, flow-stage binding, source, entitlement и другие нативные цели. Метод возвращает самостоятельное расширение с идентичностью назначения в config и не изменяет объект назначения.

```typescript
const groupBinding = application.bind({
  group: operators,
  order: 0,
})

const policyBinding = application.bind({
  policy,
  order: 10,
})
```

Одна привязка ссылается на одну policy, group или user. Учитываются order, enabled, negate и применимые нативные настройки оценки. Для целей с несколькими привязками задаётся policyEngineMode: all или any. Не подразумевать наличие ограничений при отсутствии bindings; ожидаемая модель доступа должна быть выражена явно.

### Stage и Flow

Stage — переиспользуемый шаг. Flow — последовательность шагов с условиями выполнения. Нельзя считать stage дочерним ресурсом единственного flow: дочерней сущностью является flow-stage binding.

```typescript
const identification = authentik.stage({
  name: 'example-identification',
  type: 'identification',
  config: {
    userFields: ['username', 'email'],
  },
})

const flow = authentik.flow({
  slug: 'example-authentication',
  name: 'Example authentication',
  designation: 'authentication',
})

const step = flow.stage(identification, { order: 10 })
const stepBinding = step.bind({ group: operators, order: 0 })
```

Flow определяет назначение, имя, slug, требования аутентификации и режим оценки политик. Stage имеет типизированную конфигурацию: identification, password, MFA, consent, prompt, user write/login/logout и другие нативные типы.

Flow-stage binding определяет порядок, условия оценки, параметры выполнения и привязки. Один stage можно подключить к разным flows с разными условиями. Пример показывает композицию, а не полный безопасный authentication flow.

### Provider

Provider — самостоятельная конфигурация протокола, используемая приложением.

```typescript
const provider = authentik.provider({
  type: 'oauth2',
  name: 'FateMystery',
  clientType: 'confidential',
  clientId: 'fatemystery',
  credentials: oidcSecret,
  redirectUris: [
    'https://fatemystery.lan/api/auth/callback/authentik',
  ],
  authorizationFlow: authentik.defaults.flows.authorization,
  invalidationFlow: authentik.defaults.flows.invalidation,
  scopes: ['openid', 'profile', 'email'],
  signingKey: authentik.defaults.signingCertificate,
})
```

oidcSecret — декларация секрета OpenBao с полем clientSecret. Authentik получает его значение через openbao.getSecret(config.credentials, context) при применении. defaults — ссылки на уже существующие базовые ресурсы, а не их повторное создание. Строковые scope в примере разрешаются в соответствующие property mappings; дополнительные mappings передаются объектными ссылками.

Поддерживаемые направления API:

| Тип | Назначение |
| --- | --- |
| OAuth2 / OIDC | Вход в приложения, OAuth2 clients, scopes, claims, grant types |
| Proxy | Forward Auth и reverse proxy интеграции |
| SAML | SAML SSO |
| LDAP | Доступ к каталогу через LDAP |
| SCIM | Provisioning пользователей и групп |
| Другие нативные типы | Расширение по модели соответствующего протокола |

Каждый тип провайдера имеет собственную типизированную конфигурацию. Поддержка конкретных полей проверяется для закреплённой версии провайдера; при отсутствии подходящего ресурса используется управляемый API-адаптер, а не фиктивный Terraform resource.

OIDC redirect URI по умолчанию должны задаваться явно со strict matching. Публичные и confidential clients различаются по требованиям к credentials.

### Application

Application связывает прикладное приложение с provider и правилами доступа.

```typescript
const application = authentik.application({
  name: 'FateMystery',
  slug: 'fatemystery',
  provider,
  launchUrl: 'https://fatemystery.lan/',
  policyEngineMode: 'all',
})

const applicationBinding = const applicationBinding = application.bind({ group: operators, order: 0 })
```

Application определяет slug, имя, primary provider, при необходимости backchannel providers, метаданные и доступ. Подчинённые entitlements декларируются через application и могут иметь свои bindings. Entitlement не заменяет прикладную модель авторизации: приложение должно уметь интерпретировать переданные сведения.

Декларация application может экспортироваться и передаваться другим модулям. Известные параметры доступны через config; фактические ID и параметры интеграции, включая issuer/discovery URL, потребитель получает через типизированный runtime API Authentik, например getApplication(application, context), после готовности ресурса.

### Outpost

Outpost обслуживает определённые протоколы и подключённые провайдеры.

```typescript
const proxy = authentik.provider({
  type: 'proxy',
  name: 'Dagu',
  mode: 'forward_single',
  externalHost: 'https://dagu.lan',
  authorizationFlow: authentik.defaults.flows.authorization,
  invalidationFlow: authentik.defaults.flows.invalidation,
})

const attachment = authentik.defaults.embeddedOutpost.attach(proxy)
```

Предусмотреть authentik.outpost() для декларации отдельного outpost, тип, конфигурацию, service connection при необходимости и метод attach для провайдера. Для существующего embedded outpost используется отдельная декларация расширения его attachments, без повторного создания встроенного объекта.

Разные источники могут подключать провайдеры к одному outpost. Генерация объединяет attachments, не заменяя вручную управляемые связи неявно. Управление контейнером отдельного outpost согласуется с Infra, а не запускается из декларации.

### Source

Source — подключение внешнего каталога или поставщика идентичности к самому Authentik. Не путать с provider, через который Authentik обслуживает внешние приложения.

```typescript
const source = authentik.source({
  type: 'oauth',
  name: 'Example identity provider',
  slug: 'example-idp',
  config: {
    consumerKey: 'example-client',
    credentials: externalCredentials,
  },
})
```

Пример показывает форму декларации, а не полную конфигурацию OAuth source. API включает типизированные варианты OAuth, SAML, LDAP и иных поддерживаемых источников, authentication/enrollment flows, mappings, параметры синхронизации и bindings. Подключение источника к authentication flow выполняется отдельно согласно нативной модели Authentik.

### Property mapping, Certificate, Brand

Самостоятельные расширения для общей конфигурации:

| Метод | Назначение |
| --- | --- |
| propertyMapping() | Типизированные mappings для claims/scopes, SAML, LDAP, SCIM и sources |
| certificate() | Signing/encryption certificates и ссылки на их ключи; импорт либо управляемый выпуск |
| brand() | Домен, оформление и flows для соответствующего бренда |

Данные приватных ключей остаются в защищённом runtime-хранилище. Сертификаты подписи токенов не заменяются автоматически при каждом bootstrap. Нативные роли, разрешения, дополнительные типы ресурсов и настройки расширяются без изменения модели проектов.

### Композиция

```typescript
const namespace = openbao.namespace({ path: 'fatemystery' })
const kv = namespace.secretsEngine({
  path: 'kv',
  type: 'kv',
  options: { version: '2' },
})
const oidcSecret = kv.secret({
  path: 'oidc',
  fields: {
    clientSecret: openbao.generatePassword({ length: 64 }),
  },
})

const operators = authentik.group({
  name: 'fatemystery-operators',
})

const provider = authentik.provider({
  type: 'oauth2',
  name: 'FateMystery',
  clientType: 'confidential',
  clientId: 'fatemystery',
  credentials: oidcSecret,
  redirectUris: ['https://fatemystery.lan/api/auth/callback/authentik'],
  authorizationFlow: authentik.defaults.flows.authorization,
  invalidationFlow: authentik.defaults.flows.invalidation,
  scopes: ['openid', 'profile', 'email'],
  signingKey: authentik.defaults.signingCertificate,
})

const application = authentik.application({
  name: 'FateMystery',
  slug: 'fatemystery',
  provider,
  policyEngineMode: 'all',
})

application.bind({ group: operators, order: 0 })

export default defineProject({
  name: 'FateMystery',
  extensions: [namespace, kv, oidcSecret, operators, provider, application, applicationBinding],
})
```

Все декларации, включая bindings, flow-stage bindings, entitlements и outpost attachments, передаются явно в плоском extensions. Методы подставляют идентичность родительского ресурса или назначения в config новой декларации, не изменяя родителя. Ссылки не регистрируют и не создают второй экземпляр ресурса. Встроенные и внешние ресурсы разрешаются отдельно от управляемых деклараций. Идентичность ресурса определяется его типом и стабильным логическим ключом (например, slug приложения), а не порядком объявления.

При генерации объединяются совместимые декларации и связи, проверяются конфликты, ссылки и граф зависимостей. Стек Authentik не содержит логики конкретных приложений. Интеграции Dagu, LiteLLM и Langfuse переезжают в декларации соответствующих потребителей.

## Операции

| Операция | Назначение |
| --- | --- |
| generate | Вычислить конфигурации процесса и OpenTofu-стеков |
| bootstrap | Подготовить данные, credentials, запустить и согласовать Authentik |
| sync | Применить изменения нативных ресурсов |
| health | Проверить готовность Authentik и управляемых интеграций |
| backup | Резервировать постоянные данные |
| restore | Восстановить данные и согласованность интеграций |
| reset | Явный полный сброс |
| clientConfiguration | Предоставить публичные параметры аутентификации для Infra API/Client |

### generate

Собрать полный набор расширений. Валидировать типы, уникальность, ссылки, отношения, параметры протоколов и предполагаемую политику доступа. Развернуть декларации в набор ресурсов OpenTofu, скопировать статические HCL/lock-файлы и сформировать .auto.tfvars.json в environment/authentik/.

Генерация не вызывает API и не получает значения секретов. В config передаются декларации необходимых секретов OpenBao; фактические значения предоставляются только при применении через runtime API. Выбор структуры новых стеков должен обеспечивать устойчивые адреса ресурсов, включая ресурсы разных типов provider, stage и policy.

### bootstrap

```mermaid
flowchart TD
    G["Generate"] --> D["Подготовка PostgreSQL и storage"]
    D --> S["Credentials из OpenBao"]
    S --> C["Запуск DB, server, worker"]
    C --> A["Проверка admin token и базовых ресурсов"]
    A --> O["Настройка embedded outpost"]
    O --> P["OpenTofu plan/apply"]
    P --> H["Проверка интеграций"]
```

Сохранять механизм инициализации credentials и проверку существующей базы. Bootstrap variables передаются worker при первичной настройке, не используются как механизм ротации пароля действующего администратора. OpenBao, PKI, state backend и доступность Nginx обеспечиваются общей управляющей операцией; проверка по HTTPS выполняется после готовности соответствующего маршрута.

### sync

Получить необходимые значения через openbao.getSecret(декларация, context) после готовности OpenBao. Выполнить init при необходимости, plan и согласованный apply. Управляемые пользователи, группы, flows, политики, приложения, провайдеры и attachments обновляются через API без перезапуска Authentik. Изменения runtime-конфигурации контейнеров согласуются отдельно.

Сохранить текущий механизм Langfuse: ephemeral_body и фильтрация ответа REST-провайдера предотвращают запись client secret в state. Текущий LiteLLM использует обычный sensitive client_secret, который может находиться в зашифрованном state; при рефакторинге проверить возможность аналогичной ephemeral/write-only схемы. Не обещать отсутствие секретов в state только на основании sensitive.

Проверять деструктивные планы и изменения доступа: удаление декларации управляемого ресурса означает его удаление после согласования последствий и необходимого резервирования. Не допускать непредусмотренного нарушения интеграций или открытия приложений. При дальнейших изменениях адресов ресурсов нового окружения использовать moved/import или отдельную согласованную процедуру, если необходимо сохранить ресурс. Миграции хранятся отдельно от деклараций.

### health

Проверить PostgreSQL, server и worker, HTTPS, API, наличие управляемых сущностей, связи приложений и провайдеров, доступность OIDC discovery и готовность outpost для соответствующих интеграций. Проверки политики доступа включают разрешённый и запрещённый сценарии, где это возможно. Не выводить credentials в результаты.

### backup / restore

Резервировать согласованное состояние PostgreSQL и data/authentik/storage/. Сохранять связанные credentials OpenBao и зашифрованный state с параметрами расшифровки. После восстановления проверить идентичности приложений, signing keys, OAuth2 clients, административный доступ и работоспособность интеграций. Конкретная процедура определяется общей архитектурой резервирования.

### reset

Полный сброс требует явного согласования, остановки зависимых компонентов и учёта связанного state, credentials и прикладных интеграций. Удаление декларации не является reset. Общие хранилища других сервисов не затрагиваются.

### clientConfiguration

Предоставляет Infra API публичный URL Authentik и разрешённые конкретному клиенту параметры интеграции: client ID, issuer/discovery URL, допустимые scopes и иные публичные сведения. Не включать административные токены, пароли и client secrets в публичный manifest. Механизм выдачи клиентских полномочий определяется общей архитектурой аутентификации Infra Client.

Текущий authentik-mcp — отдельный контейнер, доступный только на localhost. Его публикация и права определяются отдельной интеграцией.

---

Документ описывает целевой API. Текущий код реализует подготовку хранилищ, получение credentials, проверку административного токена, настройку embedded outpost и три OpenTofu-интеграции. Примеры TypeScript не являются реализованными или проверенными сигнатурами. Полнота поддержки отдельных типов ресурсов закреплённым провайдером проверяется при реализации.

Источники для нативной модели:

- https://docs.goauthentik.io/add-secure-apps/bindings-overview/
- https://docs.goauthentik.io/add-secure-apps/flows-stages/stages/
- https://docs.goauthentik.io/add-secure-apps/flows-stages/flow/
- https://docs.goauthentik.io/add-secure-apps/applications/manage_apps/
- https://docs.goauthentik.io/users-sources/user/account-types/service-accounts/
- https://docs.goauthentik.io/users-sources/sources
- https://registry.terraform.io/providers/goauthentik/authentik/latest/docs

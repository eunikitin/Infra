# Configuration API

Configuration API — экспортируемые TypeScript-функции сервисного пакета для вычисления желаемой конфигурации и подготовки реакции на изменения. Используется управляющими сценариями Infra.

| Функция | Назначение |
| --- | --- |
| `generate` | Вычислить файлы из исходной конфигурации и полного набора расширений. |
| `getConfigurationChangeReaction` | Определить необходимые действия с учётом изменений конфигурации и фактического состояния сервиса. |

## Пример

```typescript
const files = await verdaccio.generate(context, {
    extensions: verdaccioExtensions,
});

const changes = await compareConfiguration(
    context.paths.environment + '/verdaccio',
    files,
);

const reaction = await verdaccio.getConfigurationChangeReaction(
    context, { changes },
);
```

`compareConfiguration` — общий инструмент Infra, а не функция отдельного сервиса.

## Граница ответственности

- Генерация и подготовка реакции не изменяют рабочую конфигурацию и фактическое состояние сервиса. Допускаются чтение состояния и подготовка плана.
- Реакция может использовать [[product/infra/services/Operations API|Operations API]]: например, проверять `health()` при подготовке и вызывать `start()` при применении.
- Публикацией файлов, подтверждением, резервированием и вызовом `reaction.apply()` управляет внешний сценарий.
- Функции размещаются в `src/configuration/` и экспортируются из пакета. Универсальный интерфейс Configuration API, классы и механизм регистрации не вводятся.

Подробности: [[product/infra/configuration/Генерация конфигурации|Генерация конфигурации]], [[product/infra/services/Реакции сервисов|Реакции сервисов]], [[product/infra/configuration/Управление конфигурацией|Управление конфигурацией]].

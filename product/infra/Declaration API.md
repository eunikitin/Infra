# Declaration API

Declaration API — публичные типизированные функции и методы сервиса, создающие объекты по контракту [[product/infra/Расширение|ServiceExtension]]. Вызов не изменяет фактическое состояние сервиса.

## Функции декларации

Каждый сервис определяет собственные функции и типы их параметров.

```typescript
export function scope(config: ScopeConfig) {
    return {
        service: 'verdaccio',
        type: 'scope',
        config,
    } as const;
}
```

## Иерархический интерфейс

Декларация может предоставлять методы создания связанных ресурсов. Метод переносит необходимые параметры родительского ресурса в конфигурацию новой декларации.

```typescript
const namespace = openbao.namespace({ path: 'fatemystery' });
const kv = namespace.secretsEngine({ path: 'kv', type: 'kv' });
const credentials = kv.secret({
    path: 'postgres',
    fields: { password: openbao.generatePassword({ length: 32 }) },
});
```

Декларативная часть `credentials`:

```typescript
{
    service: 'openbao',
    type: 'secret',
    config: {
        namespace: 'fatemystery',
        engine: 'kv',
        path: 'postgres',
        fields: { password: openbao.generatePassword({ length: 32 }) },
    },
}
```

В данном примере источник явно передаёт `extensions: [namespace, kv, credentials]`. Если родительский ресурс уже существует, его не требуется объявлять повторно; сервис проверяет необходимые зависимости.

## Ограничения

- Иерархический интерфейс — средство формирования плоских деклараций, а не механизм регистрации или исполнения. Инварианты объектов определены в [[product/infra/Расширение|контракте расширения]].
- Декларативные модули не зависят от runtime-операций. Фактические значения секретов не включаются в декларации.
- Получение фактических значений относится к [[product/infra/Resolve API|Resolve API]], изменение состояния — к [[product/infra/Operations API|Operations API]].

Примеры иллюстрируют форму API; конкретные функции и типы определяются спецификациями сервисов.

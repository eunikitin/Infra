# Declaration API

Declaration API — публичные типизированные функции и методы сервиса, создающие [[product/infra/components/Требования|расширения]] для конфигурации. Вызов не изменяет фактическое состояние сервиса.

## Функции декларации

Каждый сервис определяет собственные функции, типы их параметров и деклараций. Публичные функции Declaration API явно указывают возвращаемый тип, совместимый с `Extension`. [Декларация scope в Verdaccio](../../../infra/services/verdaccio/service/src/declarations/scope.ts)

Стандартное имя получателя можно переопределить при создании декларации. Например, проект передаёт адрес `verdaccio.management` при создании scope для общего Verdaccio. Привязку проект получает при инициализации. [[product/infra/clusters/Адресация|Адресация]]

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

Результат каждого вызова — отдельный объект. Ниже показаны декларативные части всех трёх объектов, без вспомогательных методов:

```typescript
// Результат openbao.namespace(...)
const namespace = {
    name: 'openbao',
    type: 'namespace',
    config: {
        path: 'fatemystery',
    },
};

// Результат namespace.secretsEngine(...)
const kv = {
    name: 'openbao',
    type: 'secretsEngine',
    config: {
        namespace: 'fatemystery',
        path: 'kv',
        type: 'kv',
    },
};

// Результат kv.secret(...)
const credentials = {
    name: 'openbao',
    type: 'secret',
    config: {
        namespace: 'fatemystery',
        engine: 'kv',
        path: 'postgres',
        fields: { password: openbao.generatePassword({ length: 32 }) },
    },
};
```

При создании `kv` путь namespace переносится в `config.namespace`. При создании `credentials` переносятся namespace и путь secrets engine. Дочерние декларации наследуют также адрес экземпляра сервиса из родительской декларации. Родительские декларации остаются неизменными.

В этом примере компонент явно добавляет `namespace`, `kv` и `credentials` в `requires`. Уже существующий родительский ресурс можно использовать без повторного объявления. Сервис проверяет необходимые зависимости.

## Ограничения

- Иерархический интерфейс — средство формирования плоских деклараций, а не механизм регистрации или исполнения. Инварианты объектов определены в [[product/infra/components/Требования|контракте расширения]].
- Декларативные модули не зависят от runtime-операций. Фактические значения секретов не включаются в декларации.
- Получение фактических значений относится к [[product/infra/services/Resolve API|Resolve API]], изменение состояния — к [[product/infra/services/Operations API|Operations API]].

Примеры иллюстрируют форму API; конкретные функции и типы определяются спецификациями сервисов.

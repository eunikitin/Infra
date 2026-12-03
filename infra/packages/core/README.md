# @infra/core

Общие контракты автоматизации Infra. Публичные типы экспортируются через [src/index.ts](./src/index.ts).

`OperationContext` хранит абсолютный путь к корню репозитория Infra в поле `rootDir`. Операции используют его для обращения к конфигурации и файлам независимо от текущего рабочего каталога. При прямом вызове операции вызывающий код создаёт контекст самостоятельно.

`ServiceOperation<TResult>` описывает асинхронную функцию, которая принимает контекст и возвращает результат конкретного сервиса. `HealthOperation`, `BackupOperation`, `RestoreOperation` и `BootstrapOperation` задают имена стандартных операций и также принимают тип результата. Сервисная функция сообщает о неудаче исключением.

`InfraService` связывает имя сервиса с объектом `ServiceOperations`. Поддержка операции определяется наличием функции в этом объекте; дополнительные операции можно экспортировать под своими именами.

```ts
import type { BootstrapOperation, InfraService } from '@infra/core'

interface BootstrapResult {
  configured: boolean
}

const bootstrap: BootstrapOperation<BootstrapResult> = async (context) => {
  // Подготовка сервиса с использованием context.rootDir.
  return { configured: true }
}

export const service = {
  name: 'example',
  operations: { bootstrap },
} satisfies InfraService
```

`ServiceOperationResult<TResult>` описывает итог общего запуска для одного сервиса:

- `success` содержит результат сервисной функции в `result`;
- `unsupported` означает отсутствие функции выбранной операции;
- `failed` содержит текст ошибки в `error`.

Основан на [antfu/starter-ts](https://github.com/antfu/starter-ts/tree/12d7ca9dc6a13e5bfb19e57a2a923232f94c185a).

Из корня workspace:

```sh
pnpm --filter @infra/core build
pnpm --filter @infra/core typecheck
pnpm --filter @infra/core lint
```

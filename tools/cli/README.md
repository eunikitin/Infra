# @infra/cli

Команда `infra` для управления инфраструктурой. Для запуска требуется Node.js 24 или новее. Commander разбирает аргументы и формирует справку. Clack оформляет ошибки в терминале. При перенаправлении `stderr` сообщения выводятся обычным текстом.

## Сборка и запуск

Для сборки используйте Node.js 24.11+ из ветки 24.x или Node.js 26 и новее. Выполните команды из корня репозитория.

```sh
pnpm install --frozen-lockfile
pnpm --filter @infra/cli build
node tools/cli/dist/index.mjs --help
```

## Глобальная установка

Выполните команды из корня репозитория. Упаковка автоматически запускает сборку.

```sh
pnpm --dir tools/cli pack --out dist/infra-cli.tgz
npm install --global ./tools/cli/dist/infra-cli.tgz
```

После установки команды `infra`, `infra --help` и `infra --version` работают из любого каталога.

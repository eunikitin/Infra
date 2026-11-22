# Шаблон TypeScript-пакета

Пустой ESM-пакет со сборкой через tsdown, проверкой типов TypeScript и ESLint.
Основан на [antfu/starter-ts](https://github.com/antfu/starter-ts/tree/12d7ca9dc6a13e5bfb19e57a2a923232f94c185a).

Скопируйте каталог в нужное место workspace, задайте `name` и `description` в [package.json](./package.json), затем выполните `pnpm install` из корня репозитория.

Команды пакета: `build`, `dev`, `typecheck`, `lint`. Точка экспорта — [src/index.ts](./src/index.ts).

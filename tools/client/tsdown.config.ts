import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts'],
  deps: {
    alwaysBundle: ['@infra/hosts', 'commander', 'proper-lockfile', 'smol-toml'],
  },
  dts: false,
  publint: true,
})

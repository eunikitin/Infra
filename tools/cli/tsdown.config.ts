import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: [
    'src/index.ts',
  ],
  deps: {
    alwaysBundle: ['@infra/core', '@infra/operation-runner'],
  },
  dts: false,
  publint: true,
})

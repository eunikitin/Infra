import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    declarations: 'src/declarations/scope.ts',
  },
  dts: true,
  exports: true,
  publint: true,
})

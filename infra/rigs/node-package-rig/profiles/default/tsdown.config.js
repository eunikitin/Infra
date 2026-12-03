// @ts-check
import * as publint from 'publint'
import * as publintUtils from 'publint/utils'
import { defineConfig } from 'tsdown/config'

export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: 'esm',
  outDir: 'dist',
  dts: true,
  exports: true,
  publint: {
    module: [publint, publintUtils],
  },
})

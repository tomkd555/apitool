import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@apitool': resolve(__dirname, '../src')
    }
  },
  test: {
    include: ['tests/unit/**/*.test.ts']
  }
})

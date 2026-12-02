import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.spec.ts',
  timeout: 60000,
  // Each test launches the app on its own user-data folder; one worker keeps the launches apart.
  workers: 1,
  reporter: 'list'
})

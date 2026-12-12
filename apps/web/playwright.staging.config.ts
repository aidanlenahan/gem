import { defineConfig, devices } from '@playwright/test'

// Smoke tests against staging (see e2e/staging/fixtures.ts). Run after
// scripts/deploy-dev.sh: npm --workspace apps/web run test:e2e:staging
export default defineConfig({
  testDir: './e2e/staging',
  timeout: 120_000, // includes browser + demo account setup; pages load slowly on the 2-CPU box
  expect: { timeout: 15_000 }, // real network + 2-CPU staging box
  workers: 1, // each test holds one of staging's 5 demo slots
  retries: 1,
  reporter: [['list']],
  use: {
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
  ],
})

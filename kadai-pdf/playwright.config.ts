import { defineConfig, devices } from '@playwright/test'

// 本番と同じビルド結果に対して試験する（CSPも有効な状態になる）
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 120_000,
  workers: 2,
  use: { baseURL: 'http://localhost:4173', trace: 'retain-on-failure', launchOptions: { env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } } },
  webServer: { command: 'npm run build && npm run preview -- --port 4173 --strictPort', url: 'http://localhost:4173', timeout: 60_000, reuseExistingServer: !process.env.CI },
  projects: [
    { name: 'pc', use: { ...devices['Desktop Chrome'] }, testIgnore: /mobile/ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /mobile/ },
  ],
})

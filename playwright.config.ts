import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:18756'
export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 1,
  use: {
    baseURL,
    locale: 'zh-CN',
    viewport: { width: 1366, height: 850 },
    channel: 'chrome',
    headless: true,
    launchOptions: { args: ['--mute-audio', '--use-fake-device-for-media-stream'] },
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'SPEAKROOM_TEST=1 SPEAKROOM_PORT=18756 ./启动口语练习.command --no-open',
    url: baseURL + '/api/health',
    reuseExistingServer: true,
    timeout: 120000,
  },
})

import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  timeout: 35_000,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:4187', locale: 'en-US', trace: 'retain-on-failure' },
  webServer: process.argv.includes('--project=local')
    ? undefined
    : {
        command: 'npm run preview:demo',
        url: 'http://127.0.0.1:4187',
        reuseExistingServer: false,
      },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testMatch: 'demo.spec.ts' },
    { name: 'android', use: { ...devices['Pixel 7'] }, testMatch: 'mobile.spec.ts' },
    { name: 'ios', use: { ...devices['iPhone 13'] }, testMatch: 'mobile.spec.ts' },
    ...(process.env.CAVILIA_E2E === '1'
      ? [
          {
            name: 'local',
            testMatch: 'local.spec.ts',
            use: {
              ...devices['Desktop Chrome'],
              baseURL: 'http://127.0.0.1:7782',
              launchOptions: {
                args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
              },
            },
          },
        ]
      : []),
  ],
})

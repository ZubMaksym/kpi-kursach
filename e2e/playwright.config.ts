import { defineConfig } from '@playwright/test';

const selected = process.env.TEST_BROWSER || 'chrome';
const browserName = selected === 'webkit' || selected === 'firefox' ? selected : 'chromium';

export default defineConfig({
  testDir: './specs',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'https://localhost:8443',
    ignoreHTTPSErrors: true,
    browserName,
    channel: browserName === 'chromium' ? selected : undefined,
    viewport: { width: 1366, height: 768 },
    locale: 'uk-UA',
    launchOptions: browserName === 'chromium' ? {
      args: [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        '--auto-select-desktop-capture-source=Entire screen',
        '--autoplay-policy=no-user-gesture-required',
      ],
    } : browserName === 'firefox' ? {
      firefoxUserPrefs: {
        'media.navigator.streams.fake': true,
        'media.navigator.permission.disabled': true,
        'media.autoplay.default': 0,
      },
    } : {},
  },
});

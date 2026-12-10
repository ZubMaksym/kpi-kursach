import { appOrigin } from './environment';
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
    baseURL: appOrigin,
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
        // Only this disposable test profile talks to the loopback-only Compose SFU.
        // With an mDNS-only host candidate Firefox cannot pair it with 127.0.0.1.
        'media.peerconnection.ice.loopback': true,
        'media.peerconnection.ice.obfuscate_host_addresses': false,
        'media.autoplay.default': 0,
      },
    } : {},
  },
});

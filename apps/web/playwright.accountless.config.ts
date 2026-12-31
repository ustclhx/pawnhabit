// e2e-target: local-only
import { defineConfig } from '@playwright/test'
import { refuseRemote } from './e2e/local-only.ts'
import { logTo, serverLogPath } from './e2e/server-log.ts'
import base from './playwright.config.ts'

// 不带账号的站（template.config.ts 的 auth.enabled: false）的浏览器用例：开发服务器用本站原样的配置，不需要数据库。
//   pnpm --filter @pawnhabit/web test:e2e:accountless
refuseRemote('Accountless e2e')
if (process.env.CLOUDFLARE_ENV)
  throw new Error('Accountless e2e only supports the isolated local server')

export default defineConfig({
  ...base,
  testMatch: 'accountless.spec.ts',
  testIgnore: [],
  globalSetup: [],
  globalTimeout: 180_000,
  use: { ...base.use, serviceWorkers: 'block' },
  webServer: {
    ...(Array.isArray(base.webServer) ? base.webServer[0] : base.webServer),
    command: logTo('pnpm exec vite dev', serverLogPath('accountless-e2e')),
    env: {
      WRANGLER_SEND_METRICS: 'false',
      UI_PREVIEW: 'false',
    },
    reuseExistingServer: false,
  },
})

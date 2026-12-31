import { expect, test } from '@playwright/test'
import templateConfig from '../../../../template.config.ts'
import { expectStaticFileCaching } from '../static-cache.ts'

// 生产只读冒烟（production-deployment spec「生产冒烟只读」）：只发 GET，
// 不注册、不登录、不支付，也不提交任何表单，生产库中不会留下冒烟数据。

test('首页渲染', async ({ page }) => {
  const response = await page.goto('/')
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.locator('textarea[name="pgn"]')).toBeVisible()
})

test('定价页渲染', async ({ page }) => {
  const response = await page.goto('/pricing')
  expect(response?.status()).toBe(200)
  // 首屏标题随套餐分组变化（订阅与积分包 / 只有订阅 / 只有积分包），只断言 h1 存在
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
})

test('存在的脚本缓存一年，不存在的脚本 404 且不缓存', async ({ request }) => {
  // 合并前的本地冒烟（playwright.smoke.config.ts）也会跑本文件
  test.skip(
    !process.env.PRODUCTION_URL,
    '未设 PRODUCTION_URL：开发服务器的首页没有 /assets/ 下的脚本，只对构建后的站点检查',
  )
  test.setTimeout(120_000)
  await expectStaticFileCaching(request)
})

test('健康接口返回本次版本，数据库状态与本站是否带账号一致', async ({ request }) => {
  const response = await request.get('/api/health')
  expect(response.status()).toBe(200)
  const body = await response.json()
  // 合并前的本地冒烟在带账号的开发服务器上跑（accounts-fixture.ts），线上按本站的配置
  const accounts = !process.env.PRODUCTION_URL || templateConfig.auth.enabled
  expect(body.db?.status).toBe(accounts ? 'up' : 'disabled')
  // 发布流水线传入完整 SHA；本地对其他环境试跑时可不设
  if (process.env.APP_VERSION) expect(body.version).toBe(process.env.APP_VERSION)
})

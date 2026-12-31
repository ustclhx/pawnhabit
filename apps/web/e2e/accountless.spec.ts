import { expect, type Page, test } from '@playwright/test'
import templateConfig from '../../../template.config.ts'
import { IDLE_TIMEOUT_MS } from '../src/features/app-shell/after-idle.ts'
import { hydrated, message } from './fixtures.ts'

// 不带账号的站：公开页不加载横幅脚本，不请求会话、公告等接口，关闭的地址是带站点导航的 404。用 playwright.accountless.config.ts 运行。
test.skip(templateConfig.auth.enabled, '本站带账号')

/**
 * 预渲染的页面可能到第二年才被打开：浏览器的年份与时区都和服务端不同时，水合也不能报错。
 * 渲染时直接取当前时间、本地时区或随机数的组件会在这里失败。
 */
test.use({ timezoneId: 'Pacific/Kiritimati' })
test.beforeEach(async ({ page }) => {
  const later = new Date()
  later.setUTCFullYear(later.getUTCFullYear() + 1)
  await page.clock.setSystemTime(later)
})

/** 记录页面报错、发往服务端接口的请求和横幅脚本 */
function watch(page: Page) {
  const errors: string[] = []
  const requests: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  // 开发版 React 对属性不一致只写控制台，不抛错
  page.on('console', (entry) => {
    if (entry.type() === 'error' && /hydrat/i.test(entry.text())) errors.push(entry.text())
  })
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (/^\/(?:api|_serverFn)\/|\/site-banners\./.test(pathname)) requests.push(pathname)
  })
  return { errors, requests }
}

/** 带账号的站在水合后空闲时（最多等 IDLE_TIMEOUT_MS）才加载横幅并读接口：等过这段时间再看有没有请求 */
async function settled(page: Page) {
  await hydrated(page)
  await page.waitForTimeout(IDLE_TIMEOUT_MS + 1_000)
  await page.waitForLoadState('networkidle')
}

for (const path of [
  '/',
  '/chess-review',
  '/chess-weakness-report',
  '/blunder-puzzles',
  '/pricing',
  '/changelog',
  '/licenses',
  '/legal/privacy',
  '/legal/terms',
  '/legal/refund',
])
  test(`${path} 正常打开，不请求账号接口`, async ({ page }) => {
    const { errors, requests } = watch(page)
    const response = await page.goto(path)
    expect(response?.status()).toBe(200)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await settled(page)
    expect(requests).toEqual([])
    expect(errors).toEqual([])
    expect(
      await page.locator('a[href^="/login"], a[href^="/app"], a[href^="/register"]').count(),
    ).toBe(0)
  })

for (const path of ['/app', '/admin', '/account', '/login'])
  test(`${path} 是 404，按钮回首页`, async ({ page }) => {
    const { errors, requests } = watch(page)
    const response = await page.goto(path)
    expect(response?.status()).toBe(404)
    await settled(page)
    const home = page.getByRole('link', { name: message('marketing_not_found_home'), exact: true })
    await expect(home).toHaveAttribute('href', '/')
    expect(errors).toEqual([])
    expect(requests).toEqual([])
    await home.click()
    await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/)
    await expect(page.locator('textarea[name="pgn"]')).toBeVisible()
  })

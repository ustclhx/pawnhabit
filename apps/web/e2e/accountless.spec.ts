import { expect, type Page, test } from '@playwright/test'
import templateConfig from '../../../template.config.ts'
import { message } from './fixtures.ts'

// 不带账号的站：公开页不请求会话、公告等接口，关闭的地址是带站点导航的 404。用 playwright.accountless.config.ts 运行。
test.skip(templateConfig.auth.enabled, '本站带账号')

/** 记录页面报错与发往服务端接口的请求 */
function watch(page: Page) {
  const errors: string[] = []
  const requests: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (/^\/(?:api|_serverFn)\//.test(pathname)) requests.push(pathname)
  })
  return { errors, requests }
}

for (const path of ['/', '/chess-review', '/chess-weakness-report', '/blunder-puzzles', '/pricing'])
  test(`${path} 正常打开，不请求账号接口`, async ({ page }) => {
    const { errors, requests } = watch(page)
    const response = await page.goto(path)
    expect(response?.status()).toBe(200)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.waitForLoadState('networkidle')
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
    await page.waitForLoadState('networkidle')
    const home = page.getByRole('link', { name: message('marketing_not_found_home'), exact: true })
    await expect(home).toHaveAttribute('href', '/')
    expect(errors).toEqual([])
    expect(requests).toEqual([])
    await home.click()
    await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/)
    await expect(page.locator('textarea[name="pgn"]')).toBeVisible()
  })

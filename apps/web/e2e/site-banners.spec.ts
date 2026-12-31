/// <reference lib="dom" />
import { randomUUID } from 'node:crypto'
import { expect, type Page, test } from '@playwright/test'
import { actor } from './billing-actions-helper.ts'
import {
  adminMessage,
  fixtureDb,
  grantStepUp,
  hydrated,
  message,
  refuseDatabaseConnections,
  register,
  simulateClientIp,
} from './fixtures.ts'
import { deleteLocalCacheKey } from './local-cache.ts'
import { stubTurnstile } from './turnstile.ts'

// 全站横幅（features/app-shell/site-banners-loader.tsx）：公告与代登录提示在公开页、登录后和后台都显示，
// 只在水合后空闲时加载；不进服务端 HTML，不挡页头，手机上不撑出横向滚动；读取失败时页面照常。

// 横幅水合后等空闲（最长 2 秒）才加载，代登录状态再等一次空闲才读，读失败还要退避
const LOADED = { timeout: 20_000 }
const PUBLIC_PAGES = ['/', '/chess-review', '/pricing', '/legal/privacy', '/login']

const announcementBanner = (page: Page) =>
  page.getByRole('status', { name: message('site_announcement') })
const impersonationBanner = (page: Page) =>
  page.getByRole('status', { name: message('impersonation_label') })

async function setAnnouncement(value: string) {
  const sql = fixtureDb()
  try {
    const [before] = await sql`select value from setting where key='site.announcement'`
    const write = async (next: unknown) => {
      await sql`delete from setting where key='site.announcement'`
      if (next !== undefined)
        await sql`insert into setting (id,key,value) values (${randomUUID()},'site.announcement',${sql.json(next as string)})`
      deleteLocalCacheKey('setting:site.announcement')
    }
    await write(value)
    return async () => {
      const restore = fixtureDb()
      try {
        await restore`delete from setting where key='site.announcement'`
        if (before)
          await restore`insert into setting (id,key,value) values (${randomUUID()},'site.announcement',${restore.json(before.value)})`
      } finally {
        await restore.end()
      }
      deleteLocalCacheKey('setting:site.announcement')
    }
  } finally {
    await sql.end()
  }
}

async function admin(page: Page) {
  await simulateClientIp(page)
  await stubTurnstile(page)
  const email = `banner-admin-${randomUUID()}@example.com`
  await register(page, email)
  const identity = await actor(email)
  const sql = fixtureDb()
  try {
    await sql`update "user" set role='admin' where id=${identity.userId}`
    await grantStepUp(sql, identity.userId)
  } finally {
    await sql.end()
  }
  return { ...identity, email }
}

/** 横幅整条在屏幕宽度内，后面的内容（页头、侧栏、正文）从它下面开始，页面不能横向滚动 */
async function expectClearOfPage(page: Page, where: string) {
  const layout = await page.evaluate(() => {
    const banners = [...document.querySelectorAll('aside[role="status"]')].map((element) =>
      element.getBoundingClientRect(),
    )
    const bottom = Math.max(...banners.map((box) => box.bottom))
    const last = [...document.querySelectorAll('aside[role="status"]')].at(-1)
    const covered = [...document.querySelectorAll('header, main, [data-slot="sidebar"], h1')]
      .filter((element) => element.getClientRects().length > 0)
      // 读屏专用的元素（1px）不占版面
      .map((element) => element.getBoundingClientRect())
      .filter((box) => box.width > 1 && box.height > 1 && box.top < bottom - 1)
    return {
      covered: covered.length,
      inside: banners.every((box) => box.left >= 0 && box.right <= window.innerWidth),
      text: last ? last.scrollWidth <= last.clientWidth : false,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  })
  expect(layout, where).toEqual({ covered: 0, inside: true, text: true, overflow: 0 })
}

test('公告在公开页、登录后和后台都显示：不进服务端 HTML，不挡页头，手机上不横向滚动', async ({
  page,
}) => {
  test.setTimeout(240_000)
  // 含一段不带空格的长文字：手机上要换行，不能把页面撑宽
  const announcement = `Maintenance ${randomUUID()} https://status.example.com/${'a'.repeat(80)}`
  const restore = await setAnnouncement(announcement)
  try {
    const { slug } = await admin(page)
    for (const path of [...PUBLIC_PAGES.slice(0, -1), `/app/${slug}`, '/account', '/admin/users']) {
      expect(await (await page.request.get(path)).text(), path).not.toContain(announcement)
      for (const width of [390, 1280]) {
        await page.setViewportSize({ width, height: 844 })
        await page.goto(path)
        await expect(announcementBanner(page), path).toHaveText(announcement, LOADED)
        await expectClearOfPage(page, `${path} ${width}`)
      }
    }
    await page.context().clearCookies()
    await page.goto('/login')
    await expect(announcementBanner(page)).toHaveText(announcement, LOADED)
    await expect(impersonationBanner(page)).toHaveCount(0)
  } finally {
    await restore()
  }
})

test('代登录提示在公开页、登录后和后台地址都显示，不进公开页 HTML，手机上不挡页头', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000)
  const platformAdmin = await admin(page)
  const context = await browser.newContext()
  try {
    const targetPage = await context.newPage()
    await simulateClientIp(targetPage)
    await stubTurnstile(targetPage)
    const email = `banner-target-${randomUUID()}@example.com`
    await register(targetPage, email)
    const target = await actor(email)
    await page.goto(`/admin/users/${target.userId}`)
    await page.getByRole('button', { name: adminMessage('admin_impersonate_user') }).click()
    await expect(page).toHaveURL(new RegExp(`/app/${target.slug}$`))
    // 代登录后没有后台权限，后台地址是 404 页，提示仍要在
    for (const path of ['/', '/pricing', '/chess-review', `/app/${target.slug}`, '/admin/users']) {
      const html = await (await page.request.get(path)).text()
      if (!path.startsWith('/app/')) expect(html, path).not.toContain(email)
      expect(html, path).not.toContain(platformAdmin.email)
      for (const width of [390, 1280]) {
        await page.setViewportSize({ width, height: 844 })
        await page.goto(path)
        await expect(impersonationBanner(page), path).toContainText(email, LOADED)
        await expect(impersonationBanner(page), path).toContainText(platformAdmin.email)
        await expectClearOfPage(page, `${path} ${width}`)
      }
    }
  } finally {
    await context.close()
  }
})

/** 记录脚本报错、控制台报错与整页跳转；浏览器自己对失败请求打印的「Failed to load resource」不算页面报错 */
function watch(page: Page, { ignoreNetwork = false } = {}) {
  const problems: string[] = []
  let documents = 0
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (entry) => {
    if (entry.type() !== 'error') return
    if (ignoreNetwork && entry.text().startsWith('Failed to load resource')) return
    problems.push(entry.text())
  })
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents += 1
  })
  return { problems, documents: () => documents }
}

test('数据库连不上时公开页照常打开，没有横幅，控制台不报错', async ({ page }) => {
  test.slow()
  // 开发服务器先编译好页面与横幅，再断开数据库
  for (const path of PUBLIC_PAGES) {
    await page.goto(path)
    await hydrated(page)
  }
  deleteLocalCacheKey('setting:site.announcement')
  const seen = watch(page)
  const restore = await refuseDatabaseConnections()
  try {
    for (const path of PUBLIC_PAGES) {
      const read = page.waitForResponse(
        (response) => response.url().includes('/_serverFn/'),
        LOADED,
      )
      expect((await page.goto(path))?.status(), path).toBe(200)
      await hydrated(page)
      expect((await read).status(), path).toBe(200)
      // 代登录状态要再等一次空闲才读
      await page.waitForTimeout(3_000)
      await expect(page.locator('aside[role="status"]'), path).toHaveCount(0)
      await expect(page.getByRole('heading', { level: 1 }), path).toBeVisible()
    }
    expect(seen.problems).toEqual([])
    expect(seen.documents()).toBe(PUBLIC_PAGES.length)
  } finally {
    await restore()
  }
})

for (const [name, fail] of [
  ['接口报错', 'error'],
  ['接口一直不返回', 'hang'],
] as const)
  test(`${name}时首页不刷新、不移位、没有页面报错`, async ({ page }) => {
    test.slow()
    const seen = watch(page, { ignoreNetwork: true })
    let calls = 0
    await page.route('**/_serverFn/**', async (route) => {
      calls += 1
      if (fail === 'error') await route.fulfill({ status: 500, body: 'unavailable' })
    })
    await page.goto('/')
    await hydrated(page)
    const heading = page.getByRole('heading', { level: 1 })
    const before = await heading.boundingBox()
    await expect.poll(() => calls, LOADED).toBeGreaterThanOrEqual(2)
    await page.waitForTimeout(1_000)
    expect(await heading.boundingBox()).toEqual(before)
    await expect(page.locator('aside[role="status"]')).toHaveCount(0)
    expect(seen.problems).toEqual([])
    expect(seen.documents()).toBe(1)
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })

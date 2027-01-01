import { readFileSync } from 'node:fs'
import { expect, type Page, test } from '@playwright/test'
import templateConfig from '../../../template.config.ts'
import { hydrated } from './fixtures.ts'
import { interceptPvuv, PVUV_E2E_SITE } from './pvuv-stub.ts'

// 只开 pvuv 的站：全员不用 Cookie、本机不存东西、上报里没有棋手用户名与棋谱，也没有别的统计。
// 用 playwright.accountless.config.ts 运行；PVUV_FJS=<事先下载的 f.js> 时换成真实脚本再跑一遍（docs/runbooks/pvuv-fjs.md）。
test.skip(templateConfig.features.analytics !== 'pvuv', '本站不是只开 pvuv')

const PLAYER = 'Zqxplayer'
const PGN = readFileSync(
  new URL('../src/features/chess/data/sample-1-800-1100.pgn', import.meta.url),
  'utf8',
)
/** 真实 f.js 最多攒 3 秒才发 */
const REPORT = { timeout: 15_000 }

const script = (page: Page) => page.locator('script[src="https://www.pvuv.ai/f.js"]')
const settled = (page: Page) =>
  expect(page.locator('html[data-pvuv-settled]')).toBeAttached({ timeout: 30_000 })

/** 页面发往站外的请求主机 */
function externalHosts(page: Page) {
  const hosts = new Set<string>()
  page.on('request', (request) => {
    const { protocol, hostname } = new URL(request.url())
    if (/^https?:$/.test(protocol) && hostname !== 'localhost') hosts.add(hostname)
  })
  return hosts
}

const stored = (page: Page) =>
  page.evaluate(() => ({
    cookie: document.cookie,
    keys: [...Object.keys(localStorage), ...Object.keys(sessionStorage)],
  }))

for (const path of ['/', '/chess-review', '/pricing', '/legal/privacy', '/not-a-page'])
  test(`${path} 计一次浏览，不写 Cookie 与本机存储，没有其他统计`, async ({ page, context }) => {
    const pvuv = await interceptPvuv(context)
    const hosts = externalHosts(page)
    await page.goto(`${path}?username=${PLAYER}`)
    await hydrated(page)
    await settled(page)
    await expect(script(page)).toHaveCount(1)
    await expect(script(page)).toHaveAttribute('data-cookieless', 'always')
    await expect(script(page)).toHaveAttribute('data-site', PVUV_E2E_SITE)
    await expect.poll(() => pvuv.reports().length, REPORT).toBeGreaterThan(0)
    expect(pvuv.reports().filter(({ e }) => e === 'pageview')).toHaveLength(1)
    expect(new URL(pvuv.reports()[0]?.u ?? '')).toMatchObject({ pathname: path, search: '' })
    expect([...hosts].sort()).toEqual(['in.pvuv.ai', 'www.pvuv.ai'])
    expect(await context.cookies()).toEqual([])
    // 主题选择只在访客点过之后才存；路由自己记的滚动位置除外
    const { cookie, keys } = await stored(page)
    expect(cookie).toBe('')
    expect(keys.filter((key) => !key.startsWith('tsr-scroll'))).toEqual([])
    expect(new URL(page.url()).search).toBe(`?username=${PLAYER}`)
  })

test('站内跳转只加载一次脚本，每页各计一次', async ({ page, context }) => {
  const pvuv = await interceptPvuv(context)
  await page.goto('/')
  await hydrated(page)
  await settled(page)
  for (const path of ['/pricing', '/legal/privacy', '/']) {
    await page.locator(`a[href="${path}"]`).first().click()
    await expect(page).toHaveURL((url) => url.pathname === path)
    await settled(page)
  }
  const views = () =>
    pvuv
      .reports()
      .filter(({ e }) => e === 'pageview')
      .map(({ u }) => new URL(u).pathname)
  await expect.poll(views, REPORT).toEqual(['/', '/pricing', '/legal/privacy', '/'])
  expect(pvuv.scripts()).toBe(1)
  await expect(script(page)).toHaveCount(1)
})

test('填用户名、粘贴棋谱、页面报错后，上报里没有它们', async ({ page, context }) => {
  const pvuv = await interceptPvuv(context)
  await page.route('**/api/chess/import**', (route) =>
    route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: PLAYER } } }),
  )
  await page.goto('/')
  await hydrated(page)
  await settled(page)
  await page.locator('input[name="username"]').fill(PLAYER)
  await page.locator('button[name="platform"]').first().click()
  // 对局列表这类按钮的文字里有棋手名；报错也可能夹带输入
  await page.evaluate(
    ({ player, pgn }) => {
      const button = document.createElement('button')
      button.id = 'e2e-player'
      button.style.cssText = 'position:fixed;inset:0;z-index:9999'
      button.textContent = `${player} 1-0`
      button.onclick = () => button.remove()
      document.body.append(button)
      setTimeout(() => {
        throw new Error(`${player} ${pgn}`)
      })
    },
    { player: PLAYER, pgn: PGN.slice(0, 120) },
  )
  await page.locator('#e2e-player').click()
  await page.locator('textarea[name="pgn"]').fill(PGN)
  await page.locator('form:has(textarea[name="pgn"]) button[type="submit"]').click()
  await expect
    .poll(() => pvuv.reports().filter(({ e }) => e === 'form_submit').length, REPORT)
    .toBeGreaterThan(1)
  // 离开页面时用 sendBeacon 发出，点击与报错的汇总也在这一条里；真的跳走时拦截不一定赶得上，直接触发事件
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await expect.poll(() => pvuv.reports().map(({ e }) => e), REPORT).toContain('page_leave')

  const sent = decodeURIComponent(pvuv.bodies.join('\n')).toLowerCase()
  const secrets = [
    PLAYER,
    ...[...PGN.matchAll(/^\[(?:White|Black|Site|Link) "([^"?]{3,})"\]/gm)].map(
      ([, value]) => value,
    ),
    PGN.split('\n\n')[1]?.slice(0, 20),
  ]
  expect(secrets.length).toBeGreaterThan(3)
  for (const secret of secrets) expect(sent).not.toContain(secret?.toLowerCase())
  expect((await context.cookies()).map(({ name }) => name)).toEqual([])
})

test('浏览器要求不跟踪时不加载、不上报', async ({ page, context }) => {
  const pvuv = await interceptPvuv(context)
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true })
  })
  await page.goto('/')
  await hydrated(page)
  await settled(page)
  await expect(script(page)).toHaveCount(0)
  expect([pvuv.scripts(), pvuv.bodies.length]).toEqual([0, 0])
})

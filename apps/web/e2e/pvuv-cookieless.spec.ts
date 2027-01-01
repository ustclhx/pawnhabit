import { readFileSync } from 'node:fs'
import { expect, type Page, test } from '@playwright/test'
import templateConfig from '../../../template.config.ts'
import { CHESS_PAGES } from '../src/features/chess/pages.ts'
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
/** 真实 f.js 最多攒 3 秒才发，出错后 4 秒重发 */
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

type Pvuv = Awaited<ReturnType<typeof interceptPvuv>>
const views = (pvuv: Pvuv) =>
  pvuv
    .reports()
    .filter(({ e }) => e === 'pageview')
    .map(({ u, r }) => [u, r])
/** 统计脚本已经开始工作：第一次浏览发出来了 */
const counting = (pvuv: Pvuv) => expect.poll(() => views(pvuv).length, REPORT).toBeGreaterThan(0)

/** 统计写进本机的键；路由自己记的滚动位置除外，主题选择只在访客点过之后才存 */
const storedKeys = async (page: Page) => {
  const { cookie, keys } = await stored(page)
  return [cookie, ...keys.filter((key) => !key.startsWith('tsr-scroll'))].filter(Boolean)
}

const stored = (page: Page) =>
  page.evaluate(() => ({
    cookie: document.cookie,
    keys: [...Object.keys(localStorage), ...Object.keys(sessionStorage)],
  }))

/** 打不开的地址记成 /404：内容名写错大小写也算 */
const MISSING = ['/not-a-page', '/legal/Privacy']
for (const path of ['/', '/chess-review', '/pricing', '/legal/privacy', ...MISSING])
  test(`${path} 计一次浏览，不写 Cookie 与本机存储，没有其他统计`, async ({ page, context }) => {
    const pvuv = await interceptPvuv(context)
    const hosts = externalHosts(page)
    const response = await page.goto(`${path}?username=${PLAYER}`)
    expect(response?.status()).toBe(MISSING.includes(path) ? 404 : 200)
    await hydrated(page)
    await settled(page)
    await expect(script(page)).toHaveCount(1)
    await expect(script(page)).toHaveAttribute('data-cookieless', 'always')
    await expect(script(page)).toHaveAttribute('data-site', PVUV_E2E_SITE)
    await expect.poll(() => pvuv.reports().length, REPORT).toBeGreaterThan(0)
    expect(pvuv.reports().filter(({ e }) => e === 'pageview')).toHaveLength(1)
    expect(new URL(pvuv.reports()[0]?.u ?? '')).toMatchObject({
      pathname: MISSING.includes(path) ? '/404' : path,
      search: '',
      hash: '',
    })
    expect([...hosts].sort()).toEqual(['in.pvuv.ai', 'www.pvuv.ai'])
    expect(await context.cookies()).toEqual([])
    expect(await storedKeys(page)).toEqual([])
    expect(new URL(page.url()).search).toBe(`?username=${PLAYER}`)
  })

test('站内跳转只加载一次脚本，每页各计一次，也不写本机存储', async ({ page, context }) => {
  const pvuv = await interceptPvuv(context)
  await page.goto('/')
  await hydrated(page)
  await counting(pvuv)
  for (const path of ['/pricing', '/legal/privacy', '/']) {
    await page.locator(`a[href="${path}"]`).first().click()
    await expect(page).toHaveURL((url) => url.pathname === path)
    await settled(page)
  }
  const paths = () => views(pvuv).map(([u]) => new URL(String(u)).pathname)
  await expect.poll(paths, REPORT).toHaveLength(4)
  expect(pvuv.scripts()).toBe(1)
  await expect(script(page)).toHaveCount(1)
  expect(await context.cookies()).toEqual([])
  expect(await storedKeys(page)).toEqual([])
})

for (const start of [
  `/?username=${PLAYER}&utm_source=${PLAYER}&utm_campaign=${PLAYER}`,
  `/${PLAYER}`,
  '/legal/Privacy',
])
  test(`从 ${start} 跳到定价页，当前地址、来源、离页与重发都不带原地址`, async ({
    page,
    context,
  }) => {
    const pvuv = await interceptPvuv(context, { failFirst: true })
    await page.goto(start)
    await hydrated(page)
    await counting(pvuv)
    // 第一次上报失败，等它重发
    await expect.poll(() => views(pvuv).length, REPORT).toBeGreaterThan(1)
    await page.locator('a[href="/pricing"]').first().click()
    await settled(page)
    const { origin } = new URL(page.url())
    const from = start.startsWith('/?') ? `${origin}/` : `${origin}/404`
    const last = () => pvuv.reports().find(({ u }) => u === `${origin}/pricing`)?.r
    await expect.poll(last, REPORT).toBe(from)
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    await expect.poll(() => pvuv.reports().map(({ e }) => e), REPORT).toContain('page_leave')
    for (const text of [PLAYER.toLowerCase(), '/legal/'])
      expect(pvuv.bodies.join().toLowerCase()).not.toContain(text)
  })

test.describe('访客自己选择不被统计', () => {
  const marker = (page: Page) => page.evaluate(() => localStorage.getItem('pvuv_ignore'))

  for (const path of ['/', '/not-a-page'])
    test(`打开 ${path}#pvuv-ignore 只存一个退出标记，不再上报；#pvuv-track 删掉它`, async ({
      page,
      context,
    }) => {
      const pvuv = await interceptPvuv(context)
      await page.goto(`${path}#pvuv-ignore`)
      await hydrated(page)
      await expect.poll(() => marker(page), REPORT).toBe('true')
      expect(await storedKeys(page)).toEqual(['pvuv_ignore'])
      await page.locator('a[href="/pricing"]').first().click()
      await settled(page)
      // 真实脚本攒批 3 秒，等过这段时间仍没有上报
      await page.waitForTimeout(4_000)
      expect(pvuv.bodies).toEqual([])
      expect(await storedKeys(page)).toEqual(['pvuv_ignore'])
      expect(await context.cookies()).toEqual([])

      await page.goto('/#pvuv-track')
      await hydrated(page)
      await counting(pvuv)
      expect(await storedKeys(page)).toEqual([])
    })

  test('隐私政策里的链接能退出统计，也能恢复', async ({ page, context }) => {
    const pvuv = await interceptPvuv(context)
    await page.goto('/legal/privacy')
    await hydrated(page)
    await counting(pvuv)
    expect(await storedKeys(page)).toEqual([])
    await page.locator('a[href="/#pvuv-ignore"]').click()
    await expect.poll(() => marker(page), REPORT).toBe('true')
    expect(await storedKeys(page)).toEqual(['pvuv_ignore'])
    expect(pvuv.bodies.join()).not.toContain('pvuv-ignore')
    await page.goto('/legal/privacy')
    await hydrated(page)
    await page.locator('a[href="/#pvuv-track"]').click()
    await expect.poll(() => marker(page), REPORT).toBeNull()
  })
})

test('填用户名、粘贴棋谱、页面报错后，上报里没有它们', async ({ page, context }) => {
  const pvuv = await interceptPvuv(context)
  await page.route('**/api/chess/import**', (route) =>
    route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: PLAYER } } }),
  )
  await page.goto('/')
  await hydrated(page)
  await counting(pvuv)
  await page.locator('input[name="username"]').fill(PLAYER)
  await page.locator('button[name="platform"]').first().click()
  // 提交后换到复盘页：地址先变，首页表单随后才换掉。等到只剩复盘页那一份且可以提交再填，否则棋谱会跟着旧表单丢掉
  await page.waitForURL('**/chess-review')
  await expect(page.locator('h1')).toHaveText(CHESS_PAGES.review.h1)
  await expect(page.locator('form:has(textarea[name="pgn"]) button[type="submit"]')).toBeEnabled()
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
  // 访客与会话编号、表单标识、按钮文字、报错原文都不在报文里
  for (const report of pvuv.reports()) {
    for (const field of ['vid', 'sid', 'uid', 'ft']) expect(report).not.toHaveProperty(field)
    expect(Object.keys(report.p ?? {}).filter((key) => key !== 'mm')).toEqual([])
  }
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

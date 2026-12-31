/**
 * 在已经启动的本地站点上，用未登录的无头浏览器把全部页面走一遍：
 * 桌面 1280 与手机 390、浅色与深色各截图；断言没有横向溢出、控制台报错、脚本异常与失败的请求。
 *
 *   node apps/web/scripts/chess-walkthrough.ts --base http://localhost:3471 --out <目录> [--cold]
 *
 * --cold 另外粘贴公开 30 局棋谱，实测这台机器从零算起的用时（与提前算好的示例分开记）。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { loadavg } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { type Browser, chromium, type Page } from '@playwright/test'
import { puzzlesOf } from '../src/features/chess/report/puzzles.ts'
import type { SavedReport } from '../src/features/chess/report/report.ts'

const { values } = parseArgs({
  options: {
    base: { type: 'string', default: 'http://localhost:3471' },
    out: { type: 'string' },
    cold: { type: 'boolean', default: false },
  },
})
if (!values.out) throw new Error('缺少 --out <截图目录>')
const { base, out } = values
mkdirSync(out, { recursive: true })
const data = (name: string) =>
  readFileSync(new URL(`../src/features/chess/data/${name}`, import.meta.url), 'utf8')
const example = JSON.parse(data('prepared-report.json')) as SavedReport
const puzzles = puzzlesOf(example.confirmed ?? [])

const SIZES = {
  desktop: { width: 1280, height: 900 },
  mobile: { width: 390, height: 844 },
} as const
type Size = keyof typeof SIZES
type Theme = 'light' | 'dark'

const problems: string[] = []
const shots: { file: string; about: string }[] = []
const timings: string[] = []
const firstScreens: string[] = []
const touches: string[] = []

async function visitor(browser: Browser, size: Size, theme: Theme) {
  const context = await browser.newContext({
    viewport: SIZES[size],
    colorScheme: theme,
    deviceScaleFactor: 2,
    ...(size === 'mobile' && { isMobile: true, hasTouch: true }),
  })
  const page = await context.newPage()
  const where = () => `${size}/${theme} ${page.url().replace(base, '')}`
  page.on('pageerror', (error) => problems.push(`${where()} 脚本异常：${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`${where()} 控制台报错：${message.text()}`)
  })
  page.on('response', (response) => {
    if (response.status() >= 400)
      problems.push(`${where()} 请求失败 ${response.status()}：${response.url()}`)
  })
  page.on('request', (request) => {
    if (/^https?:/.test(request.url()) && !request.url().startsWith(base))
      problems.push(`${where()} 访问了站外：${request.url()}`)
  })
  return { context, page }
}

async function shot(
  page: Page,
  name: string,
  size: Size,
  theme: Theme,
  about: string,
  full = true,
) {
  const width = await page.evaluate(() => document.documentElement.scrollWidth)
  if (width > SIZES[size].width) problems.push(`${name} ${size}/${theme} 横向溢出：${width}px`)
  const file = `${name}-${size}-${theme}.png`
  // 等棋子滑到位
  await page.waitForTimeout(400)
  // 整页截图会让浏览器退出触屏模式、控件变矮：改为把窗口拉到整页高再拍
  if (full) {
    const height = await page.evaluate(() => document.documentElement.scrollHeight)
    await page.setViewportSize({ width: SIZES[size].width, height })
  }
  await page.screenshot({ path: join(out as string, file), animations: 'disabled' })
  if (full) await page.setViewportSize(SIZES[size])
  shots.push({ file, about })
}

/** 棋盘和下面的列字母要整个落在首屏里 */
async function boardInView(page: Page, name: string, size: Size, theme: Theme) {
  await page.waitForTimeout(400)
  const { top, bottom, scroll } = await page.evaluate(() => {
    const board = document.querySelector('[data-board]')?.getBoundingClientRect()
    return { top: board?.top ?? -1, bottom: board?.bottom ?? 9_999, scroll: window.scrollY }
  })
  const line = `${name}（${size}/${theme}）：棋盘在 ${Math.round(top)}–${Math.round(bottom)} px，首屏高 ${SIZES[size].height} px，页面滚动 ${Math.round(scroll)} px`
  firstScreens.push(line)
  if (top < 0 || bottom > SIZES[size].height) problems.push(`棋盘没有完整落在首屏：${line}`)
}

/**
 * 用手指点：每个控件以中心为准，上下左右各 21 px 都要点得到它自己（44×44 的热区）。
 * 句子里的链接不算控件；棋盘格子另外量边长。
 */
async function touch(page: Page, name: string) {
  const { count, low, bad } = await page.evaluate(async () => {
    const controls = [
      ...document.querySelectorAll<HTMLElement>(
        'a[href], button, input, select, textarea, summary',
      ),
    ].filter((element) => {
      if (element.closest('[data-board]') || element.matches(':disabled')) return false
      const rect = element.getBoundingClientRect()
      if (rect.width < 2 || rect.height < 2 || !element.checkVisibility()) return false
      const prose = element.matches('a') && getComputedStyle(element).display === 'inline'
      return !(prose && element.closest('p, li, dd, figcaption') !== null)
    })
    const bad: string[] = []
    let low = Number.POSITIVE_INFINITY
    for (const element of controls) {
      element.scrollIntoView({ block: 'center', behavior: 'instant' })
      const { left, top, width, height } = element.getBoundingClientRect()
      const x = left + width / 2
      const y = top + height / 2
      const reach = (dx: number, dy: number) => {
        const px = Math.min(Math.max(x + dx, 1), window.innerWidth - 1)
        const hit = document.elementFromPoint(px, y + dy)
        return element.contains(hit)
      }
      const label = (element.getAttribute('aria-label') ?? element.textContent ?? '')
        .trim()
        .slice(0, 30)
      if (
        ![
          [0, -21],
          [0, 21],
          [-21, 0],
          [21, 0],
        ].every(([dx = 0, dy = 0]) => reach(dx, dy))
      )
        bad.push(`${label || element.tagName}（${Math.round(width)}×${Math.round(height)}）`)
      low = Math.min(low, height)
    }
    window.scrollTo(0, 0)
    return { count: controls.length, low: Math.round(low), bad }
  })
  const square = await page
    .locator('[data-square="e4"]')
    .first()
    .boundingBox({ timeout: 500 })
    .catch(() => null)
  touches.push(
    `${name}：${count} 个控件，最矮 ${low} px，热区不足 44×44 或被别的控件盖住的 ${bad.length} 个${square ? `；棋盘每格 ${square.width.toFixed(1)}×${square.height.toFixed(1)} px` : ''}`,
  )
  for (const item of bad) problems.push(`触屏热区不够：${name} ${item}`)
}

/** 点格子走一步 */
async function move(page: Page, uci: string) {
  for (const square of [uci.slice(0, 2), uci.slice(2, 4)])
    await page.locator(`[data-square="${square}"]`).click()
}

async function walk(browser: Browser, size: Size, theme: Theme) {
  const { context, page } = await visitor(browser, size, theme)
  const open = async (path: string) => {
    await page.goto(base + path, { waitUntil: 'networkidle' })
    const floating = await page
      .locator('[data-slot="theme-toggle"]')
      .evaluateAll(
        (all) => all.filter((item) => getComputedStyle(item).position === 'fixed').length,
      )
    if (floating > 0) problems.push(`${path} ${size}/${theme} 还有悬浮的主题切换`)
  }
  await open('/')
  await shot(page, '01-home', size, theme, '首页')

  await open('/chess-review?sample=1100-1400')
  await page.getByTestId('mistake-card').waitFor()
  await boardInView(page, '单局复盘', size, theme)
  await shot(page, '02-first-screen', size, theme, '单局复盘：打开后的首屏', false)
  await shot(page, '02-review-card', size, theme, '单局复盘：示例第 2 盘，精校短卡')
  await page.getByTestId('mistake-card').getByRole('button').first().click()
  await page.waitForTimeout(1_600)
  await shot(page, '03-review-threat', size, theme, '单局复盘：正在演示对手的惩罚', false)

  const started = performance.now()
  await page.goto(`${base}/chess-weakness-report`)
  await page.getByTestId('verdict').waitFor()
  timings.push(
    `提前算好的 30 局示例，打开页面到看见结论（${size}/${theme}）：${Math.round(performance.now() - started)} 毫秒`,
  )
  await page.waitForLoadState('networkidle')
  await shot(page, '04-report', size, theme, '30 局报告：提前算好的公开示例')
  await page.getByTestId('evidence').first().click()
  await page.getByTestId('mistake-card').waitFor()
  await boardInView(page, '从报告进原局', size, theme)
  await page
    .locator('[data-testid="analysis-status"][data-status="done"]')
    .waitFor({ timeout: 300_000 })
  await shot(page, '05-report-to-game', size, theme, '从报告的证据点进原局那一步，整盘分析已算完')

  await open('/blunder-puzzles?example=true')
  const puzzle = page.getByTestId('puzzle')
  await puzzle.waitFor()
  await boardInView(page, '错题练习', size, theme)
  await shot(page, '06-first-screen', size, theme, '错题练习：打开后的首屏', false)
  await shot(page, '06-puzzle', size, theme, '错题练习：第 1 题')
  const state = (value: string) =>
    page.locator(`[data-testid="puzzle"][data-state="${value}"]`).waitFor()
  const [first] = puzzles
  if (!first) throw new Error('示例里没有题')
  await move(page, first.refined.played.uci[0] as string)
  await state('wrong')
  await boardInView(page, '错题练习走错', size, theme)
  await shot(page, '07-puzzle-wrong', size, theme, '错题练习：走错，正在演示对手的应着')
  // 等对手的应着演完、棋盘退回
  await page.waitForTimeout(2_500)
  await page.getByTestId('puzzle-hint').click()
  await page.getByTestId('hint').waitFor()
  await page.getByTestId('puzzle-hint').click()
  await shot(page, '08-puzzle-hints', size, theme, '错题练习：两级提示')
  for (const [index, { refined }] of puzzles.entries()) {
    const id = await puzzle.getAttribute('data-id')
    await move(page, refined.best.uci[0] as string)
    await state('best')
    if (index === 0) {
      await shot(page, '09-puzzle-solved', size, theme, '错题练习：走对后的讲解')
      await page.getByTestId('puzzle-next').scrollIntoViewIfNeeded()
    }
    await page.getByTestId('puzzle-next').click()
    await page.locator(`[data-testid="puzzle"][data-id="${id}"]`).waitFor({ state: 'detached' })
  }
  await shot(page, '10-puzzle-finish', size, theme, '错题练习：做完全部题目')

  await open('/pricing')
  await shot(page, '11-pricing', size, theme, '价格预告，没有购买按钮')
  await open('/licenses')
  await shot(page, '12-licenses', size, theme, '许可与源码（首屏，全文很长）', false)
  for (const [index, slug] of ['privacy', 'terms', 'refund'].entries()) {
    await open(`/legal/${slug}`)
    await shot(page, `${13 + index}-legal-${slug}`, size, theme, `法律页：${slug}`)
  }
  await context.close()
}

/** 390 px 触屏：每个关键状态量一遍热区，途中的操作也全部用手指点。不截图 */
async function touchWalk(browser: Browser) {
  const { context, page } = await visitor(browser, 'mobile', 'light')
  const open = (path: string) => page.goto(base + path, { waitUntil: 'networkidle' })
  const tap = (id: string) => page.getByTestId(id).tap()
  const play = async (uci: string) => {
    for (const square of [uci.slice(0, 2), uci.slice(2, 4)])
      await page.locator(`[data-square="${square}"]`).tap()
  }
  const state = (value: string) =>
    page.locator(`[data-testid="puzzle"][data-state="${value}"]`).waitFor()
  await open('/')
  await touch(page, '首页')
  await page.locator('header nav a[href="/chess-review"]').tap()
  await page.waitForURL('**/chess-review')
  await page.locator('textarea[name="pgn"]').waitFor()
  await touch(page, '单局分析的导入表单')
  await open('/chess-review?sample=1100-1400')
  await page.getByTestId('mistake-card').waitFor()
  await touch(page, '单局分析')
  await page.getByTestId('mistake-card').getByRole('button').nth(1).tap()
  await page.getByTestId('try-status').waitFor()
  await touch(page, '单局分析的重走')
  await open('/chess-weakness-report')
  await page.getByTestId('verdict').waitFor()
  await touch(page, '30 局报告')
  await tap('check-other-games')
  await page.locator('textarea[name="pgn"]').waitFor()
  await touch(page, '30 局报告的导入表单')
  await open('/blunder-puzzles?example=true')
  await page.getByTestId('puzzle').waitFor()
  await touch(page, '错题练习')
  const [first] = puzzles
  if (!first) throw new Error('示例里没有题')
  await play(first.refined.played.uci[0] as string)
  await state('wrong')
  await page.waitForTimeout(2_500)
  await tap('puzzle-hint')
  await page.getByTestId('hint').waitFor()
  await touch(page, '错题练习走错并看提示')
  await play(first.refined.best.uci[0] as string)
  await state('best')
  await touch(page, '错题练习走对后')
  await open('/pricing')
  await touch(page, '价格')
  await context.close()
}

/** 粘贴 30 局从零算起 */
async function cold(browser: Browser, size: Size) {
  const { context, page } = await visitor(browser, size, 'light')
  const both = async (name: string, about: string) => {
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme })
      await page.waitForFunction(
        (dark) => document.documentElement.classList.contains('dark') === dark,
        theme === 'dark',
      )
      await shot(page, name, size, theme, about)
    }
    await page.emulateMedia({ colorScheme: 'light' })
  }
  await page.goto(`${base}/chess-weakness-report`, { waitUntil: 'networkidle' })
  await page.getByTestId('check-other-games').click()
  await page.locator('textarea[name="pgn"]').fill(data('sample-30-games.pgn'))
  const load = loadavg()[0]?.toFixed(0)
  const started = performance.now()
  const since = () => ((performance.now() - started) / 1000).toFixed(1)
  await page.locator('form:has(textarea) button[type="submit"]').click()
  const own = '[data-testid="report"][data-source="own"]'
  await page.locator(`${own} [data-testid="numbers"]`).waitFor()
  const numbers = since()
  await page
    .locator(`${own}[data-stage="first"] [data-testid="verdict"]`)
    .waitFor({ timeout: 600_000 })
  const first = since()
  await both('13-cold-first-look', '冷算：满 10 局的初判')
  await page
    .locator('[data-testid="report-status"][data-status="done"]')
    .waitFor({ timeout: 900_000 })
  const all = since()
  const status = await page.getByTestId('report-status').getAttribute('data-all-ms')
  const habit = await page.getByTestId('verdict').getAttribute('data-habit')
  const close = await page.getByTestId('verdict').getAttribute('data-close')
  await both('14-cold-final', '冷算：30 局终判')
  timings.push(
    `从零计算 30 局（${size}，同一台电脑，系统负载 ${load}）：对局读完并显示统计 ${numbers} 秒，满 10 局初判 ${first} 秒，全部完成 ${all} 秒（其中引擎 ${(Number(status) / 1000).toFixed(1)} 秒）；头号毛病 ${habit}${close === 'true' ? '，与第二名接近' : ''}`,
  )
  await context.close()
}

const browser = await chromium.launch()
await Promise.all([
  touchWalk(browser),
  ...(['desktop', 'mobile'] as const).flatMap((size) =>
    (['light', 'dark'] as const).map((theme) => walk(browser, size, theme)),
  ),
])
// 计时时不同时跑别的
if (values.cold) for (const size of ['desktop', 'mobile'] as const) await cold(browser, size)
await browser.close()

shots.sort((a, b) => a.file.localeCompare(b.file))
writeFileSync(
  join(out, 'manifest.md'),
  [
    '# 全量截图清单',
    '',
    `生成时间 ${new Date().toISOString()}，未登录的无头 Chromium，2 倍像素。desktop 为 1280px 宽，mobile 为 390px 宽。`,
    '',
    `- 横向溢出、控制台报错、脚本异常、失败请求、站外请求：${problems.length === 0 ? '全部为 0' : `${problems.length} 处`}`,
    ...problems.map((problem) => `  - ${problem}`),
    ...timings.map((timing) => `- ${timing}`),
    '',
    '## 首屏棋盘',
    '',
    ...firstScreens.sort().map((line) => `- ${line}`),
    '',
    '## 触屏热区（390 px 触屏模拟）',
    '',
    ...touches.map((line) => `- ${line}`),
    '',
    '## 截图',
    '',
    '| 文件 | 内容 |',
    '|---|---|',
    ...shots.map(({ file, about }) => `| ${file} | ${about} |`),
    '',
  ].join('\n'),
)
for (const timing of timings) console.log(timing)
console.log(`${shots.length} 张截图，问题 ${problems.length} 处`)
for (const problem of problems) console.error(problem)
if (problems.length > 0) process.exitCode = 1

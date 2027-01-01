// 不带账号的站（template.config.ts 的 auth.enabled: false）：在构建产物上只给线上真正有的绑定，逐个地址核对。
// 先 `pnpm build`，再 `pnpm --filter @pawnhabit/web test:accountless`。没有数据库、KV、队列、R2 和任何密钥，不连外部服务。
import assert from 'node:assert/strict'
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import templateConfig from '../../../../template.config.ts'
import {
  freePort,
  HYPERDRIVE,
  localConfig,
  localDirectory,
  startLocalSite,
  startWorker,
} from '../../scripts/local-site.ts'
import { browserPublicPages } from '../../scripts/public-pages.ts'
import { reportCrawlerHit } from '../../src/features/analytics/crawler-hits.ts'
import { pvuvOnlyReport, UNKNOWN_PAGE } from '../../src/features/analytics/pvuv-only.ts'
import { SITE_INDEXABLE } from '../../src/features/seo/indexing.project.ts'
import { CLOSED_ROUTES } from '../../src/server/accountless-routes.project.ts'

if (templateConfig.auth.enabled) {
  console.log('[test:accountless] 本站带账号，跳过')
  process.exit(0)
}
const web = fileURLToPath(new URL('../../', import.meta.url))
if (!existsSync(join(web, 'dist/front/wrangler.json')))
  throw new Error('缺少构建产物，请先运行 pnpm build')
// 本机设置的数据库连接不能混进来
for (const name of ['HYPERDRIVE', 'HYPERDRIVE_CACHED']) delete process.env[HYPERDRIVE + name]
process.env.TMPDIR = localDirectory()

const KEY = '0123456789abcdef0123456789abcdef'
/** 线上主 Worker 只有这些：静态文件、计数、版本号和地址。生产配置多绑一项时 check-wrangler-envs.mjs 会报错 */
function bare(config) {
  for (const key of [
    'kv_namespaces',
    'hyperdrive',
    'queues',
    'r2_buckets',
    'workflows',
    'triggers',
  ])
    delete config[key]
  config.vars = {
    APP_URL: config.vars.APP_URL,
    SENTRY_ENVIRONMENT: 'production',
    INDEXNOW_KEY: KEY,
  }
}

// 没有公告与代登录：横幅的脚本不在产物里
assert.deepEqual(
  readdirSync(join(web, 'dist/client/assets')).filter((name) => name.includes('site-banners')),
  [],
  '浏览器产物里有全站横幅的脚本',
)

let log = ''
const site = await startLocalSite({
  devVars: '',
  database: '',
  prepareMain(config, directory) {
    bare(config)
    const copy = join(directory, 'worker')
    cpSync(join(web, 'dist/server'), copy, { recursive: true })
    cpSync(join(web, 'test/accountless/entry.js'), join(copy, 'accountless-entry.js'))
    config.main = join(copy, 'accountless-entry.js')
  },
  onMainLog: (text) => {
    log += text
  },
})

const problems = []
const request = async (path, init = {}) => {
  const response = await fetch(site.url + path, { redirect: 'manual', ...init })
  // 整站不收录时，页面、跳转、404、接口与文本文件都带同一个标记，各一个
  const robots = response.headers.get('x-robots-tag')
  if (!SITE_INDEXABLE && robots !== 'noindex, nofollow')
    problems.push(`${path} 的 X-Robots-Tag 是 ${robots}，整站不收录时应为 noindex, nofollow`)
  return { status: response.status, headers: response.headers, body: await response.text() }
}
const expectStatus = async (path, expected, init) => {
  const result = await request(path, init)
  if (result.status !== expected)
    problems.push(
      `${init?.method ?? 'GET'} ${path}（accept: ${init?.headers?.accept ?? '默认'}）返回 ${result.status}，应为 ${expected}`,
    )
  return result
}
const HTML = { headers: { accept: 'text/html' } }

// 公开地址：站点地图里的每一页都要能打开
const sitemap = await expectStatus('/sitemap.xml', 200)
const listed = [...sitemap.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
  ([, url]) => new URL(url).pathname,
)
const open = new Set([
  '/',
  '/chess-review',
  '/chess-weakness-report',
  '/blunder-puzzles',
  '/pricing',
  '/licenses',
  '/changelog',
  ...listed,
])
for (const path of open) {
  const { body } = await expectStatus(path, 200, HTML)
  if (/href="\/(?:login|register|app|account|admin)\b/.test(body))
    problems.push(`${path} 里有指向登录或应用区的链接`)
}
// 预渲染的页面可能到第二年才被打开：浏览器的年份与时区都和构建时不同，水合也不能报错。
// 渲染时直接取当前时间、本地时区或随机数的组件会在这里失败
const prerendered = readdirSync(join(web, 'dist/client'), { recursive: true })
  .map(String)
  .filter((file) => file.endsWith('.html'))
  .map((file) => `/${file.replace(/(?:^index)?\.html$/, '')}`)
for (const path of ['/', '/changelog', '/legal/privacy', '/legal/terms', '/legal/refund'])
  assert.ok(prerendered.includes(path), `${path} 没有预渲染`)
const browser = await chromium.launch()
try {
  const context = await browser.newContext({ timezoneId: 'Pacific/Kiritimati' })
  const later = new Date()
  later.setUTCFullYear(later.getUTCFullYear() + 1)
  await context.clock.setSystemTime(later)
  for (const path of prerendered) {
    const page = await context.newPage()
    page.on('pageerror', (error) => problems.push(`下一年打开 ${path} 报错：${error.message}`))
    // 直接用 Playwright 时默认一直等；页面脚本没起来就永远等不到，要有上限并说明是哪一页
    page.setDefaultTimeout(30_000)
    try {
      await page.goto(site.url + path)
      await page.locator('html[data-hydrated]').waitFor({ state: 'attached' })
    } catch (error) {
      throw new Error(
        `下一年打开 ${site.url + path} 没能完成水合：${error.message}\n已捕获的报错：\n${problems.join('\n') || '无'}`,
      )
    }
    await page.close()
  }
} finally {
  await browser.close()
}
for (const path of ['/robots.txt', '/llms.txt', '/llms-full.txt', '/indexnow.txt'])
  await expectStatus(path, 200)
// 全文索引：站点地图里的每一页各一节，带自己的地址和正文
const full = await expectStatus('/llms-full.txt', 200)
assert.equal(full.headers.get('content-type'), 'text/plain; charset=utf-8')
const chapters = new Map(
  full.body
    .split(/^## (?=.*\n\nURL: )/m)
    .slice(1)
    .map((chapter) => {
      const [, url = '', , ...body] = chapter.trim().split('\n\n')
      return [new URL(url.replace('URL: ', '')).pathname, body.join('')]
    }),
)
assert.deepEqual([...chapters.keys()].sort(), [...listed].sort())
for (const [path, body] of chapters)
  assert.ok(body.length > 50, `/llms-full.txt 里 ${path} 没有正文`)
assert.doesNotMatch(full.body, /\{\{|\bpending\b/)
// 法律页的短地址：不跳转，内容与规范地址都是 /legal/ 下那一页的；没有的语言前缀照旧 404
const article = (html) => /<article.*<\/article>/s.exec(html)?.[0]
/** 规范地址、分享地址与分享图；标签里的 nonce 每次不同，只取地址 */
const addressTags = (html) =>
  [
    /<link rel="canonical" href="([^"]+)"/,
    /<meta property="og:url" content="([^"]+)"/,
    /<meta property="og:image" content="([^"]+)"/,
  ].map((tag) => tag.exec(html)?.[1])
const index = await request('/llms.txt')
for (const name of ['privacy', 'terms', 'refund']) {
  const legal = (await expectStatus(`/legal/${name}`, 200, HTML)).body
  assert.ok(article(legal)?.length > 1000, `/legal/${name} 没有正文`)
  assert.deepEqual(
    addressTags(legal).map((url) => new URL(url).pathname),
    [`/legal/${name}`, `/legal/${name}`, `/og/en/legal/${name}.png`],
  )
  for (const query of ['', '?utm_source=a']) {
    const { body } = await expectStatus(`/${name}${query}`, 200, HTML)
    assert.equal(article(body), article(legal), `/${name}${query} 的正文与 /legal/${name} 不同`)
    assert.deepEqual(addressTags(body), addressTags(legal), `/${name}${query} 的规范地址或分享地址`)
  }
  // 尾斜杠与大小写：和 /legal/ 下的地址同样处理。路由名不分大小写，/legal/ 后面的内容名区分
  for (const [short, original] of [
    [`/${name}/`, `/legal/${name}/`],
    [`/${name.toUpperCase()}`, `/LEGAL/${name}`],
  ]) {
    const [actual, expected] = await Promise.all(
      [short, original].map(async (path) => {
        const { status, headers, body } = await request(path, HTML)
        const target = headers.get('location')?.replace('/legal/', '/')
        return { status, target, article: article(body) }
      }),
    )
    assert.deepEqual(actual, expected, short)
  }
  await expectStatus(`/zh/${name}`, 404)
  for (const [file, text] of [
    ['站点地图', sitemap.body],
    ['/llms.txt', index.body],
    ['/llms-full.txt', full.body],
  ])
    assert.ok(!new RegExp(`//[^/\\s]+/${name}\\b`).test(text), `${file} 不该有 /${name}`)
}
// 统计的公开页面清单：每个地址的大小写与末尾斜杠写法都真的请求一遍。直接打开（200）的才记到那一页，
// 其余写法浏览报文与站内来源记成 /404，爬虫上报跳过
const pages = browserPublicPages(templateConfig)
/** 爬虫抓这个地址时上报的路径；上报请求由替身接住 */
const crawled = (path, status) => {
  const { fetch } = globalThis
  let hit
  globalThis.fetch = async (_, init) => {
    hit = JSON.parse(init.body).hits[0].path
    return new Response()
  }
  reportCrawlerHit(
    new Request(APP_ORIGIN + path, { headers: { 'user-agent': 'GPTBot' } }),
    status,
    { site: { fallback: 'site', sites: {} }, pages },
    'token',
    () => {},
  )
  globalThis.fetch = fetch
  return hit
}
const APP_ORIGIN = 'https://own.example'
/** 浏览报文里的当前地址与站内来源 */
const browsed = (path) => {
  const { u, r } = JSON.parse(
    pvuvOnlyReport(
      JSON.stringify({ s: 'site', e: 'pageview', u: APP_ORIGIN + path, r: APP_ORIGIN + path }),
      { origin: APP_ORIGIN, hosts: [], site: 'site', pages, locales: [], appAreaPrefixes: [] },
    ),
  )
  return [u, r].map((url) => url.slice(APP_ORIGIN.length))
}
const upper = (path, pattern) => path.replace(pattern, (text) => text.toUpperCase())
const spellings = []
for (const { path } of pages) {
  const names = [
    path,
    upper(path, /^\/./),
    upper(path, /\/[^/]$|\/[^/](?=[^/]*$)/),
    upper(path, /.*/),
  ]
  for (const spelling of new Set(
    path === '/' ? names : names.flatMap((name) => [name, `${name}/`]),
  ))
    spellings.push([spelling, path])
}
for (const [spelling, path] of spellings) {
  const { status } = await request(spelling, HTML)
  const opens = status === 200
  const expected = opens ? path : UNKNOWN_PAGE
  assert.deepEqual(browsed(spelling), [expected, expected], `${spelling}（${status}）的浏览报文`)
  assert.equal(crawled(spelling, status), opens ? path : undefined, `${spelling} 的爬虫上报`)
}
for (const [spelling, expected] of [
  ['/legal/Privacy', 404],
  ['/Legal/privacy', 200],
])
  await expectStatus(spelling, expected, HTML)
// 静态目录由平台直接返回，标记写在 public/_headers：分享图一直不收录，其余随整站开关
const asset = /\/assets\/[\w.-]+\.js/.exec((await request('/', HTML)).body)?.[0]
const staticRobots = SITE_INDEXABLE ? null : 'noindex, nofollow'
for (const [path, expected] of [
  [asset, staticRobots],
  ['/licenses/third-party-notices.txt', staticRobots],
  ['/og/en/changelog.png', 'noindex'],
]) {
  const response = await fetch(site.url + path)
  await response.body?.cancel()
  assert.deepEqual([response.status, response.headers.get('x-robots-tag')], [200, expected], path)
}

// www：页面 301 到主域；静态文件与缺失的静态文件直接返回，但一律只带一份不收录标记，不随整站开关。
// 页面按构建时的 APP_URL 认 www，静态层按 _headers 里写的正式主机名认；用正式配置构建（CLOUDFLARE_ENV=production）时是同一个
const { APP_URL } = JSON.parse(readFileSync(join(web, 'dist/server/wrangler.json'), 'utf8')).vars
const pageHost = `www.${new URL(APP_URL).hostname}`
const staticHost = /^https:\/\/(www\.[^/]+)\/\*$/m.exec(
  readFileSync(join(web, 'dist/client/_headers'), 'utf8'),
)?.[1]
assert.ok(staticHost, 'dist/client/_headers 里没有 www 的规则')
const onHost = (host, path) =>
  new Promise((resolve, reject) => {
    httpRequest(site.url + path, { headers: { host } }, (response) => {
      response.resume()
      const { statusCode, rawHeaders, headers } = response
      const robots = rawHeaders.filter((_, i) => /^x-robots-tag$/i.test(rawHeaders[i - 1] ?? ''))
      resolve({ status: statusCode, robots, location: headers.location })
    })
      .on('error', reject)
      .end()
  })
const engine = readdirSync(join(web, 'dist/client/engine'), { recursive: true })
  .map(String)
  .find((name) => name.endsWith('.wasm'))
for (const path of ['/', '/privacy?a=1', '/not-a-page', '/sitemap.xml']) {
  const { status, location } = await onHost(pageHost, path)
  assert.deepEqual([status, location], [301, new URL(path, APP_URL).href], `www ${path}`)
}
for (const [host, path, expected] of [
  [staticHost, asset, 200],
  [staticHost, '/og/en/changelog.png', 200],
  [staticHost, `/engine/${engine}`, 200],
  [pageHost, '/licenses/third-party-notices.txt', 200],
  [pageHost, '/assets/missing.js', 404],
  [pageHost, '/licenses/missing.txt', 404],
]) {
  const { status, robots } = await onHost(host, path)
  assert.equal(status, expected, `www ${path}`)
  assert.match(robots.join(' | '), /^noindex(?:, nofollow)?$/, `www ${path} 的不收录标记`)
}

const health = await expectStatus('/api/health', 200)
const status = JSON.parse(health.body)
assert.equal(status.status, 'ok')
assert.deepEqual(status.db, { status: 'disabled' })
assert.ok(status.version && status.front?.version, '健康接口要有主程序与前置的版本')
// 发布脚本部署前读产物里的版本记录，记录要与真正运行的版本相同
for (const [part, version] of [
  ['server', status.version],
  ['front', status.front.version],
])
  assert.deepEqual(
    JSON.parse(readFileSync(join(web, 'dist', part, 'version.json'), 'utf8')),
    { version },
    `dist/${part} 的版本记录`,
  )

// 按用户名导入：计数程序里排队、按访客限次。名字与 IP 只用在这里，最后核对它们没有进日志
const PLAYER = 'Zqxplayer'
const VISITORS = ['198.51.100.71', '198.51.100.72']
const importAs = (ip, expected) =>
  expectStatus(`/api/chess/import?platform=lichess&username=${PLAYER}`, expected, {
    headers: { 'cf-connecting-ip': ip },
  })
await expectStatus('/api/chess/import?platform=lichess&username=!', 400)
for (let count = 1; count <= 10; count += 1) {
  const imported = await importAs(VISITORS[0], 200)
  if (count === 1) assert.equal(JSON.parse(imported.body).games.length, 1, '导入接口没有返回对局')
}
assert.equal(JSON.parse((await importAs(VISITORS[0], 429)).body).error.code, 'RATE_LIMITED')
await importAs(VISITORS[1], 200)

/** 页面、接口与函数的 404 都不缓存：以后开放时访客不会还拿到旧的 */
const expectClosed = async (path, init) => {
  const response = await fetch(site.url + path, init)
  await response.body?.cancel()
  const call = `${init?.method ?? 'GET'} ${path}`
  if (response.status !== 404) problems.push(`${call} 返回 ${response.status}，应为 404`)
  if (response.headers.get('cache-control') !== 'no-store')
    problems.push(
      `${call} 的 cache-control 是 ${response.headers.get('cache-control')}，应为 no-store`,
    )
}
// 关闭的地址：每个前缀连同下级、各种写法与请求方法都是 404，不露出应用界面
const closed = CLOSED_ROUTES.flatMap((path) => [path, `${path}/x`])
const variants = [
  '/LOGIN',
  '/%6Cogin',
  '/login/',
  '/App/',
  '/admin/export/users.csv',
  '/not-a-page',
]
for (const path of [...closed, ...variants]) {
  // 末尾斜杠可能先跳到规范地址，跳转后也要是 404
  for (const init of [
    HTML,
    { headers: { accept: 'application/json' } },
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
  ])
    await expectClosed(path, init)
}
const missing = await request('/app', HTML)
assert.match(missing.body, /<a[^>]*href="\/"/, '404 页没有回首页的链接')
assert.ok(!missing.body.includes('href="/app"'), '404 页指向应用区')
for (const id of ['a'.repeat(64), 'x']) await expectClosed(`/_serverFn/${id}`)

assert.deepEqual(problems, [], problems.join('\n'))
const failures = log
  .split('\n')
  .filter((line) => /"level":"error"|unexpected fetch|Uncaught/.test(line))
assert.deepEqual(failures, [], `主程序日志里有报错：\n${failures.join('\n')}`)
console.log(
  `[test:accountless] ${open.size} 个公开页、${closed.length + variants.length} 个关闭地址符合预期，${prerendered.length} 个预渲染页在下一年打开无报错`,
)

console.log(
  `[test:accountless] ${pages.length} 个统计地址的 ${spellings.length} 种写法，统计归属与实际响应一致`,
)

// 计数程序停掉：导入答 503，不放行，公开页照常
await site.limiter.stop()
const offline = await importAs(VISITORS[1], 503)
assert.equal(JSON.parse(offline.body).error.code, 'CACHE_UNAVAILABLE')
await expectStatus('/', 200, HTML)
assert.deepEqual(problems, [], problems.join('\n'))
// 日志经子进程的管道传来，可能比响应晚到
for (let wait = 0; wait < 100 && !log.includes('rate_limit.unavailable'); wait += 1)
  await new Promise((done) => setTimeout(done, 100))
assert.match(log, /rate_limit\.unavailable/, '计数程序停掉时没有留下日志')
for (const text of [log, site.front.log(), site.limiter.log()])
  for (const secret of [PLAYER, ...VISITORS])
    assert.ok(!text.toLowerCase().includes(secret.toLowerCase()), '日志里有棋手用户名或访客 IP')
console.log('[test:accountless] 导入可用、第 11 次限次、计数程序停掉时 503，日志没有用户名和 IP')

// 少了计数绑定仍拒绝启动；此时动态地址都是 500，用静态文件判断就绪
const directory = localDirectory()
const config = localConfig('server', directory, (value) => {
  bare(value)
  delete value.durable_objects
})
writeFileSync(join(directory, 'server/.dev.vars'), '')
const broken = await startWorker({
  config,
  directory,
  port: await freePort(),
  ready: `/assets/${readdirSync(join(web, 'dist/client/assets')).find((name) => name.endsWith('.js'))}`,
})
const refused = await fetch(`${broken.url}/api/health`)
assert.equal(refused.status, 500, '缺 RATE_LIMITER 时应拒绝启动')
await Promise.all([broken.stop(), site.stop()])
console.log('[test:accountless] 缺计数绑定时拒绝启动')
process.exit(0)

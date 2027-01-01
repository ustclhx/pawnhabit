// 定时巡检：用本地假服务代替本站与对照站，轮间隔与超时在这里缩短。
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { HEADINGS, SITE } from './checks.project.mjs'
import { deployedIndexable, patrol, TIMEOUTS, TOTAL_MS, USER_AGENT } from './run.project.mjs'

// 本机终端里的代理设置不能把发给假服务的请求带走
for (const name of Object.keys(process.env))
  if (/^(https?|all)_proxy$/i.test(name)) delete process.env[name]

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (path) => readFileSync(join(ROOT, path), 'utf8')
const VERSION = 'a'.repeat(40)
const NOINDEX = { 'x-robots-tag': 'noindex, nofollow' }

const HTML_HEADINGS = {
  ...HEADINGS,
  '/chess-weakness-report': '30-Game Report',
  '/blunder-puzzles': 'Practice Puzzles',
}
const html = (path) =>
  `<html><script src="/assets/index-abc.js"></script><h1 class="x">${HTML_HEADINGS[path] ?? 'Page'}</h1>` +
  `<p>Lucinum LLC, State of Wyoming</p>${'<p>text</p>'.repeat(600)}</html>`

const reply = (status, body = '', headers = {}) => ({ status, body, headers })
const json = (status, value, headers = NOINDEX) =>
  reply(status, JSON.stringify(value), { 'content-type': 'application/json', ...headers })
const health = (version = VERSION, front = version) =>
  json(200, { status: 'ok', version, front: { version: front } })
const importError = (status, code, details) =>
  json(status, { error: { code, message: 'x', ...(details && { details }) } })

/** 一切正常的本站与对照站 */
function healthy(url) {
  const { protocol, host, pathname, search } = url
  if (host === 'www.cloudflare.com') return reply(200, 'fl=1\ncolo=SJC\n')
  if (host === 'www.google.com') return reply(204)
  if (host === 'www.apple.com') return reply(200, 'Success')
  if (protocol === 'http:') return reply(301, '', { location: `${SITE}/` })
  if (host === 'www.pawnhabit.com') {
    if (pathname === '/pricing') return reply(301, '', { location: `${SITE}${pathname}${search}` })
    return reply(pathname === '/assets/missing.js' ? 404 : 200, 'file', NOINDEX)
  }
  if (pathname === '/api/health') return health()
  if (pathname === '/api/chess/import') return json(200, { games: [{ id: '1' }] })
  if (['/.env', '/.git/config', '/wp-login.php'].includes(pathname)) return reply(403)
  if (/^\/(login|register|account|app|admin|no-such-page-486)$|^\/api\/auth\//.test(pathname))
    return reply(404, 'Page not found', NOINDEX)
  return reply(200, html(pathname), NOINDEX)
}

let server
let origin
let outDir
/** 每个用例改写部分地址的应答：返回 undefined 用正常应答，'drop' 断开连接，'hang' 不应答 */
let fault
let hits
let agents

before(async () => {
  server = createServer((request, response) => {
    const [, scheme, host, rest = ''] = /^\/(https?)\/([^/]+)(\/.*)?$/.exec(request.url)
    const url = new URL(`${scheme}://${host}${rest}`)
    const key = url.href
    hits.set(key, (hits.get(key) ?? 0) + 1)
    agents.add(request.headers['user-agent'])
    const answer = fault(url, hits.get(key)) ?? healthy(url)
    if (answer === 'hang') return
    if (answer === 'drop') return request.socket.destroy()
    response.writeHead(answer.status, answer.headers)
    response.end(answer.body)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${server.address().port}`
})
after(() => {
  server.closeAllConnections()
  server.close()
})
beforeEach(() => {
  fault = () => undefined
  hits = new Map()
  agents = new Set()
  outDir = mkdtempSync(join(tmpdir(), 'patrol-'))
})

const rewrite = (url) => {
  const { protocol, host, pathname, search } = new URL(url)
  return `${origin}/${protocol.slice(0, -1)}/${host}${pathname}${search}`
}

async function run(mode, options = {}) {
  const code = await patrol(mode, {
    outDir,
    rewrite,
    gapMs: 5,
    timeouts: { page: 2_000, import: 2_000, control: 2_000 },
    totalMs: 20_000,
    indexableAt: () => false,
    write: () => {},
    ...options,
  })
  const report = readFileSync(join(outDir, 'report.md'), 'utf8')
  const log = readFileSync(join(outDir, 'patrol.log'), 'utf8').trim().split('\n')
  return { code, report, log, result: log.at(-1).split('\t')[2] }
}

const at = (path) => hits.get(new URL(path, SITE).href) ?? 0
const only = (path, answer) => (url) => (url.href === new URL(path, SITE).href ? answer : undefined)

describe('判定与退出码', () => {
  test('全部正常：两个入口都是 1，不查对照站', async () => {
    for (const mode of ['hourly', 'daily']) {
      const { code, result, report } = await run(mode)
      assert.equal(code, 1, report)
      assert.equal(result, '正常')
    }
    assert.equal(hits.get('https://www.cloudflare.com/cdn-cgi/trace'), undefined)
    assert.deepEqual([...agents], [USER_AGENT])
    // 每小时不导入；每日两个平台各一次
    assert.equal(at('/api/chess/import?platform=chess.com&username=hikaru'), 1)
    assert.equal(at('/api/chess/import?platform=lichess&username=DrNykterstein'), 1)
  })

  test('一轮抖动后恢复：1，第 2 轮只重查没过的项', async () => {
    fault = (url, hit) => (url.href === `${SITE}/` && hit === 1 ? reply(500) : undefined)
    const { code, result, report, log } = await run('hourly')
    assert.equal(code, 1)
    assert.equal(result, '正常')
    assert.match(report, /复查后已恢复。第 1 次看到的：首页：返回状态码 500/)
    assert.match(log.at(-1), /首页：返回状态码 500/)
    assert.equal(at('/'), 2)
    assert.equal(at('/chess-review'), 1)
    assert.equal(at('/api/health'), 1)
  })

  test('连续三轮没过：0，摘要写明哪里坏了、影响和三次看到什么', async () => {
    fault = only('/', reply(500))
    const { code, result, report } = await run('hourly')
    assert.equal(code, 0)
    assert.equal(result, '故障')
    assert.match(report, /^# 巡检结果：网站有故障/)
    assert.match(report, /## 首页\n访客受什么影响：/)
    assert.equal(report.match(/第 \d 次（[\d:]+）：返回状态码 500，应为 200/g).length, 3)
    assert.doesNotMatch(report, /## 对局分析页/)
    assert.equal(at('/'), 3)
  })

  test('状态 200 但是错误页或空白页也算没过', async () => {
    fault = only('/chess-review', reply(200, '<html><h1>Page not found</h1></html>'))
    const { code, report } = await run('hourly')
    assert.equal(code, 0)
    assert.match(report, /像错误页或空白页/)
  })

  test('两部分程序版本不一致：0', async () => {
    fault = only('/api/health', health(VERSION, 'b'.repeat(40)))
    const { code, report } = await run('hourly')
    assert.equal(code, 0)
    assert.match(report, /版本不一致/)
  })

  test('之前的巡检已报故障：摘要带上最早的时间，日志只留 200 行', async () => {
    writeFileSync(
      join(outDir, 'patrol.log'),
      `${'x\thourly\t正常\n'.repeat(250)}早\thourly\t故障\t首页\n中\thourly\t没查成\n晚\tdaily\t正常\n`,
    )
    fault = only('/', reply(500))
    const { report, log } = await run('hourly')
    assert.match(report, /更早的巡检从 早 起就在报故障/)
    assert.equal(log.length, 200)
  })
})

describe('本机网络', () => {
  test('断网：1，记为没查成', async () => {
    fault = () => 'drop'
    const { code, result, report } = await run('daily')
    assert.equal(code, 1)
    assert.equal(result, '没查成')
    assert.match(report, /本机网络没查成（对照网站 Cloudflare、Google、Apple 也打不开）/)
  })

  test('对照站只有部分不通：照常判故障', async () => {
    fault = (url) =>
      url.host === 'www.google.com' ? 'drop' : url.href === `${SITE}/` ? reply(500) : undefined
    assert.equal((await run('hourly')).code, 0)
  })

  test('走 Cloudflare 的对照站不通：不算网站故障', async () => {
    fault = (url) =>
      url.host === 'www.cloudflare.com' ? 'drop' : url.href === `${SITE}/` ? reply(500) : undefined
    const { code, result } = await run('hourly')
    assert.equal(code, 1)
    assert.equal(result, '没查成')
  })

  test('三轮里有一轮没查成就不算连续故障', async () => {
    fault = (url, hit) => {
      if (url.host === 'www.cloudflare.com' && hit === 2) return 'drop'
      return url.href === `${SITE}/` ? reply(500) : undefined
    }
    assert.equal((await run('hourly')).code, 1)
  })
})

describe('对局导入', () => {
  const lichess = '/api/chess/import?platform=lichess&username=DrNykterstein'

  for (const [name, answer, seen] of [
    ['限流', importError(429, 'RATE_LIMITED', { retryAfterSeconds: 60 }), '要求本站放慢请求'],
    ['出故障', importError(502, 'SOURCE_UNAVAILABLE'), '那边连不上或出错'],
    ['超时', importError(504, 'SOURCE_TIMEOUT'), '响应超时'],
  ])
    test(`对局平台${name}：0，写明是对方的问题`, async () => {
      fault = only(lichess, answer)
      const { code, report } = await run('daily')
      assert.equal(code, 0)
      assert.match(report, /^# 巡检结果：网站本身正常，对局平台那边出了问题/)
      assert.match(report, /这是 Lichess 那边的问题，不是本站坏了/)
      assert.match(report, /粘贴棋谱仍然可以用/)
      assert.ok(report.includes(seen), report)
      assert.equal(at(lichess), 3)
    })

  test('本站导入出错：按网站故障写', async () => {
    fault = only(lichess, importError(503, 'IMPORT_BUSY'))
    const { code, report } = await run('daily')
    assert.equal(code, 0)
    assert.match(report, /^# 巡检结果：网站有故障/)
    assert.doesNotMatch(report, /不是本站坏了/)
  })

  test('本机被按访客限次：不算故障，也不重试', async () => {
    fault = only(lichess, importError(429, 'RATE_LIMITED'))
    const { code, report } = await run('daily')
    assert.equal(code, 1)
    assert.match(report, /导入次数暂时用满/)
    assert.equal(at(lichess), 1)
  })
})

describe('收录开关与其他每日项', () => {
  const open = (url) => {
    const answer = healthy(url)
    if (url.host !== 'pawnhabit.com' || answer.status !== 200) return answer
    const { 'x-robots-tag': _, ...headers } = answer.headers
    return { ...answer, headers }
  }

  test('放开收录后没有不收录标记算正常，开关没开时缺标记算故障', async () => {
    fault = open
    assert.equal((await run('daily', { indexableAt: () => true })).code, 1)
    const closed = await run('daily')
    assert.equal(closed.code, 0)
    assert.match(closed.report, /缺少「不让搜索引擎收录」标记/)
  })

  test('放开收录后网页仍带不收录标记算故障', async () => {
    const { code, report } = await run('daily', { indexableAt: () => true })
    assert.equal(code, 0)
    assert.match(report, /网站已经放开收录/)
  })

  test('首页打不开时只报首页，不连带报程序文件', async () => {
    fault = only('/', reply(500))
    const { report } = await run('daily')
    assert.match(report, /## 首页/)
    assert.doesNotMatch(report, /## www 上的程序文件/)
  })

  test('首页里找不到程序文件地址：0', async () => {
    fault = only('/', reply(200, html('/').replace('/assets/index-abc.js', ''), NOINDEX))
    const { code, report } = await run('daily')
    assert.equal(code, 0)
    assert.match(report, /## www 上的程序文件/)
  })

  for (const [path, answer, seen] of [
    ['/terms', reply(200, html('/terms').replace('Wyoming', ''), NOINDEX), 'Wyoming'],
    ['/privacy', reply(200, `${html('/privacy')}cloudflareinsights`, NOINDEX), '统计脚本'],
    ['/.env', reply(200, 'SECRET'), '应为 403'],
    ['/admin', reply(200, 'admin', NOINDEX), '应为 404'],
    ['http://pawnhabit.com/', reply(200, 'plain'), '应为 301'],
    ['https://www.pawnhabit.com/pricing?x=1', reply(301, '', { location: SITE }), '错误的地址'],
    ['https://www.pawnhabit.com/assets/index-abc.js', reply(200, 'js'), '缺失或重复'],
  ])
    test(`${path} 不对：0`, async () => {
      fault = only(path, answer)
      const { code, report } = await run('daily')
      assert.equal(code, 0)
      assert.ok(report.includes(seen), report)
    })

  test('按线上那一版的开关判断，本地没有那个提交时用本地文件', () => {
    const repo = mkdtempSync(join(tmpdir(), 'patrol-repo-'))
    const file = 'apps/web/src/features/seo/indexing.project.ts'
    const git = (...args) =>
      execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: { ...process.env } })
    const save = (value) =>
      writeFileSync(join(repo, file), `export const SITE_INDEXABLE: boolean = ${value}\n`)
    mkdirSync(join(repo, 'apps/web/src/features/seo'), { recursive: true })
    git('init', '-q')
    save(true)
    git('add', '.')
    git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 't')
    const version = git('rev-parse', 'HEAD').trim()
    save(false)
    assert.equal(deployedIndexable(version, repo), true)
    assert.equal(deployedIndexable('c'.repeat(40), repo), false)
    assert.equal(deployedIndexable(undefined, repo), false)
    rmSync(repo, { recursive: true, force: true })
  })
})

describe('时限与脚本自身出错', () => {
  const short = { timeouts: { page: 50, import: 50, control: 2_000 } }

  test('本站一直不应答：按超时记三轮，0', async () => {
    fault = only('/', 'hang')
    const { code, report } = await run('hourly', short)
    assert.equal(code, 0)
    assert.equal(report.match(/连不上（超时）/g).length, 3)
  })

  const slow = { timeouts: { page: 60_000, import: 60_000, control: 2_000 }, totalMs: 400 }

  test('到总时限：两轮确认没过按故障收尾', async () => {
    fault = (url, hit) => (url.href === `${SITE}/` ? (hit < 3 ? reply(500) : 'hang') : undefined)
    const { code, report } = await run('hourly', slow)
    assert.equal(code, 0)
    assert.match(report, /时限内没能查完 3 次/)
  })

  test('到总时限：只有一轮没过记为没查成', async () => {
    fault = (url, hit) => (url.href === `${SITE}/` ? (hit < 2 ? reply(500) : 'hang') : undefined)
    const { code, result } = await run('hourly', slow)
    assert.equal(code, 1)
    assert.equal(result, '没查成')
  })

  test('到总时限一轮都没查完：抛错，由入口按脚本出错处理', async () => {
    fault = () => 'hang'
    await assert.rejects(run('hourly', slow), /还没查完第一轮/)
  })

  test('入口名写错：抛错', async () => {
    await assert.rejects(run('weekly'), /只有 hourly 和 daily/)
  })

  test('总时限装得下三轮全超时，并短于说明里的 precheck 限时', () => {
    const doc = read('docs/runbooks/patrol.md')
    const worst = (round) => 3 * (round + TIMEOUTS.control) + 2 * 60_000
    for (const [mode, round] of [
      ['hourly', TIMEOUTS.page],
      ['daily', Math.max(TIMEOUTS.import, 2 * TIMEOUTS.page)],
    ]) {
      const limit = new RegExp(`patrol\\.project\\.mjs ${mode}" --precheck-timeout (\\d+)`)
      assert.ok(TOTAL_MS[mode] > worst(round), mode)
      assert.ok(TOTAL_MS[mode] < Number(limit.exec(doc)[1]) * 1_000, mode)
    }
  })

  /** 在临时目录里放真实入口和替身的巡检代码，跑一个真实进程 */
  async function entry(module) {
    const dir = mkdtempSync(join(tmpdir(), 'patrol-entry-'))
    const scripts = join(dir, 'scripts/patrol')
    mkdirSync(scripts, { recursive: true })
    copyFileSync(join(ROOT, 'scripts/patrol/patrol.project.mjs'), join(scripts, 'patrol.mjs'))
    if (module) writeFileSync(join(scripts, 'run.project.mjs'), module)
    const child = spawn(process.execPath, [join(scripts, 'patrol.mjs'), 'hourly'])
    let output = ''
    child.stdout.on('data', (chunk) => {
      output += chunk
    })
    const code = await new Promise((resolve) => child.on('close', resolve))
    let report
    try {
      report = readFileSync(join(dir, 'test-results/patrol/report.md'), 'utf8')
    } catch {}
    rmSync(dir, { recursive: true, force: true })
    return { code, output, report }
  }

  test('入口原样传出退出码', async () => {
    for (const code of [0, 1]) {
      // 留一个不结束的定时器：入口也要按时退出
      const result = await entry(
        `export const patrol = async () => { setInterval(() => {}, 1000); return ${code} }`,
      )
      assert.equal(result.code, code)
    }
  })

  for (const [name, module] of [
    ['代码缺失', undefined],
    ['语法错误', 'export const patrol = ('],
    ['运行中抛错', "export const patrol = async () => { throw new Error('boom') }"],
    [
      '定时器里抛错',
      "export const patrol = () => new Promise(() => setTimeout(() => { throw new Error('boom') }, 5))",
    ],
  ])
    test(`脚本内部异常（${name}）：0，并留下说明`, async () => {
      const { code, output, report } = await entry(module)
      assert.equal(code, 0)
      assert.match(output, /巡检脚本自己出错了/)
      assert.equal(report, output)
    })
})

describe('与源码一致', () => {
  test('请求标识里没有任何爬虫名字', () => {
    const source = read('apps/web/src/features/analytics/crawler-hits.ts')
    const pattern = /const CRAWLERS =\s*\/(.+)\/i\n/.exec(source)[1]
    assert.doesNotMatch(USER_AGENT, new RegExp(pattern, 'i'))
    const named = read('apps/web/src/features/seo/named-crawlers.ts')
    for (const [, name] of named.matchAll(/'([A-Za-z-]+)'/g))
      assert.ok(!USER_AGENT.toLowerCase().includes(name.toLowerCase()), name)
    assert.doesNotMatch(USER_AGENT, /bot|crawler|spider/i)
  })

  test('首页与分析页的大标题与页面源码一致：改标题时同时改 checks.project.mjs', () => {
    assert.ok(read('apps/web/src/features/chess/home-page.tsx').includes(`>${HEADINGS['/']}</h1>`))
    assert.ok(
      read('apps/web/src/features/chess/pages.ts').includes(`h1: '${HEADINGS['/chess-review']}'`),
    )
  })
})

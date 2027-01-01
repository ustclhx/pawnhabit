// 定时巡检：用本地假服务代替本站与对照站，轮间隔与超时在这里缩短；启动器用真实进程测。
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { HEADINGS, SITE } from './checks.project.mjs'
import {
  deployedIndexable,
  EXIT,
  patrol,
  requester,
  TIMEOUTS,
  TOTAL_MS,
  USER_AGENT,
} from './run.project.mjs'

// 本机终端里的代理设置不能把发给假服务的请求带走
for (const name of Object.keys(process.env))
  if (/^(https?|all)_proxy$/i.test(name)) delete process.env[name]

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (path) => readFileSync(join(ROOT, path), 'utf8')
const temporary = []
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'patrol-'))
  temporary.push(dir)
  return dir
}
after(() => {
  for (const dir of temporary) rmSync(dir, { recursive: true, force: true })
})

const VERSION = 'a'.repeat(40)
const NOINDEX = { 'x-robots-tag': 'noindex, nofollow' }
const META = '<meta name="robots" content="noindex, nofollow" nonce="n"/>'

const page = (path, { meta = META, extra = '' } = {}) =>
  `<!DOCTYPE html><html><head>${meta}<script src="/assets/index-abc.js"></script></head><body>` +
  `<h1 class="x">${HEADINGS[path] ?? 'Page not found'}</h1><p>Lucinum LLC, State of Wyoming</p>${extra}</body></html>`

const reply = (status, body = '', headers = {}) => ({ status, body, headers })
const html = (status, body, headers = NOINDEX) =>
  reply(status, body, { 'content-type': 'text/html; charset=utf-8', ...headers })
const typed = (type, body, headers = NOINDEX) =>
  reply(200, body, { 'content-type': type, ...headers })
const json = (status, value, headers = NOINDEX) =>
  reply(status, JSON.stringify(value), { 'content-type': 'application/json', ...headers })
const health = (version = VERSION, front = version) =>
  json(200, { status: 'ok', version, front: { version: front }, db: { status: 'disabled' } })
const imported = (games = [GAME]) => json(200, { platform: 'lichess', username: 'x', games })
const GAME = {
  id: 'g1',
  endedAt: 1,
  side: 'white',
  opponent: 'o',
  outcome: 'win',
  speed: 'blitz',
  pgn: '[Event "x"]\n\n1. e4 e5 1-0\n',
}
const importError = (status, code, details) =>
  json(status, { error: { code, message: 'x', ...(details && { details }) } })
const summary = (code, output) => `启动器退出码 ${code}｜${output.split('\n')[0]}`

const FILES = {
  '/robots.txt': [
    'text/plain; charset=utf-8',
    `User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap.xml\n`,
  ],
  '/sitemap.xml': ['application/xml', `<urlset><url><loc>${SITE}/</loc></url></urlset>`],
  '/llms.txt': ['text/plain; charset=utf-8', '# PawnHabit\n\n## Pages\n'],
  '/llms-full.txt': ['text/plain; charset=utf-8', `# PawnHabit\n${'text\n'.repeat(1_500)}`],
}
const WWW_FILES = {
  '/assets/index-abc.js': ['text/javascript', 'export const a = 1\n'.repeat(100)],
  '/og/en/index.png': ['image/png', `\x89PNG\r\n${'0'.repeat(2_000)}`],
  '/licenses/third-party-notices.txt': ['text/plain', 'License\n'.repeat(300)],
}

/** 一切正常的本站与对照站 */
function healthy(url) {
  const { protocol, host, pathname, search } = url
  if (host === 'www.cloudflare.com') return reply(200, 'fl=1\ncolo=SJC\n')
  if (host === 'www.google.com' || host === 'cp.cloudflare.com') return reply(204)
  if (host === 'www.apple.com') return reply(200, 'Success')
  if (protocol === 'http:') return reply(301, '', { location: `${SITE}/` })
  if (host === 'www.pawnhabit.com') {
    if (pathname === '/pricing') return reply(301, '', { location: `${SITE}${pathname}${search}` })
    const file = WWW_FILES[pathname]
    return file ? typed(...file, { 'x-robots-tag': 'noindex' }) : reply(404, 'Not Found', NOINDEX)
  }
  if (FILES[pathname]) return typed(...FILES[pathname])
  if (pathname === '/api/health') return health()
  if (pathname === '/api/chess/import') return imported()
  if (pathname === '/api/auth/get-session') return json(404, { error: { code: 'NOT_FOUND' } })
  if (['/.env', '/.git/config', '/wp-login.php'].includes(pathname)) return reply(403)
  return HEADINGS[pathname] ? html(200, page(pathname)) : html(404, page(pathname))
}

let server
let origin
let outDir
/**
 * 每个用例改写部分地址的应答：返回 undefined 用正常应答，'drop' 断开连接，'hang' 不应答；
 * 应答带 `stall` 时发完响应头后正文卡住，带 `cut` 时正文传一半就断开
 */
let fault
/** 假服务当代理时，对建立通道请求回的状态码 */
let connectStatus
let hits
let agents

before(async () => {
  server = createServer((request, response) => {
    // 当代理用时收到的是完整地址，否则是 rewrite 拼出来的 /协议/域名/路径
    const [, scheme, host, rest = ''] = /^\/(https?)\/([^/]+)(\/.*)?$/.exec(request.url) ?? []
    const url = new URL(scheme ? `${scheme}://${host}${rest}` : request.url)
    hits.set(url.href, (hits.get(url.href) ?? 0) + 1)
    agents.add(request.headers['user-agent'])
    const answer = fault(url, hits.get(url.href)) ?? healthy(url)
    if (answer === 'hang') return
    if (answer === 'drop') return request.socket.destroy()
    response.writeHead(answer.status, answer.headers)
    if (answer.stall || answer.cut) {
      response.write('<')
      if (answer.cut) setTimeout(() => response.socket?.destroy(), 20)
      return
    }
    response.end(Buffer.from(answer.body, 'latin1'))
  })
  server.on('connect', (_, socket) => socket.end(`HTTP/1.1 ${connectStatus} No\r\n\r\n`))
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
  outDir = tempDir()
})

const rewrite = (url) => {
  const { protocol, host, pathname, search } = new URL(url)
  return `${origin}/${protocol.slice(0, -1)}/${host}${pathname}${search}`
}

const logLines = () => readFileSync(join(outDir, 'patrol.log'), 'utf8').trim().split('\n')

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
  const report = readFileSync(join(outDir, `report-${mode}.md`), 'utf8')
  return { code, report, result: logLines().at(-1).split('\t')[2] }
}

const href = (path) => new URL(path, SITE).href
const at = (path) => hits.get(href(path)) ?? 0
/** 只改一个地址的应答 */
const only = (path, answer) => (url) => (url.href === href(path) ? answer : undefined)
/** 依次给出每一轮的应答；undefined 表示正常 */
const byRound =
  (path, ...answers) =>
  (url, hit) =>
    url.href === href(path) ? answers[hit - 1] : undefined
const both =
  (...faults) =>
  (url, hit) => {
    for (const each of faults) {
      const answer = each(url, hit)
      if (answer !== undefined) return answer
    }
  }
const controlDown = (host) => (url) => (url.host === host ? 'drop' : undefined)
const siteDown = (url) => (/(^|\.)pawnhabit\.com$/.test(url.host) ? 'drop' : undefined)

const LICHESS = '/api/chess/import?platform=lichess&username=DrNykterstein'
const CHESSCOM = '/api/chess/import?platform=chess.com&username=hikaru'

describe('判定与退出码', () => {
  test('全部正常：两个入口都不唤醒，不查对照站，各写自己的摘要', async () => {
    for (const mode of ['hourly', 'daily']) {
      const { code, result, report } = await run(mode)
      assert.equal(code, EXIT.quiet, report)
      assert.equal(result, '正常')
      assert.match(
        report,
        new RegExp(`^# 巡检结果：网站正常\\n\\n入口：.*（${mode}）\\n时间：\\d{4}-`),
      )
    }
    assert.equal(hits.get('https://www.cloudflare.com/cdn-cgi/trace'), undefined)
    assert.deepEqual([...agents], [USER_AGENT])
    assert.equal(at(CHESSCOM), 1)
    assert.equal(at(LICHESS), 1)
  })

  test('一轮抖动后恢复：不唤醒，第 2 轮只重查没过的项', async () => {
    fault = byRound('/', html(500, 'x'))
    const { code, result, report } = await run('hourly')
    assert.equal(code, EXIT.quiet)
    assert.equal(result, '正常')
    assert.match(report, /复查后已恢复：首页（网站服务器出错（500））/)
    assert.match(logLines().at(-1), /恢复 首页：.*状态码 500/)
    assert.equal(at('/'), 2)
    assert.equal(at('/chess-review'), 1)
    assert.equal(at('/api/health'), 1)
  })

  test('连续三轮没过：唤醒，写明哪里坏了、影响和三次看到什么，不带英文代码', async () => {
    fault = only('/', html(500, 'x'))
    const { code, result, report } = await run('hourly')
    assert.equal(code, EXIT.wake)
    assert.equal(result, '故障')
    assert.match(report, /^# 巡检结果：网站有故障/)
    assert.match(report, /## 首页\n访客受什么影响：/)
    assert.equal(report.match(/第 \d 次（[\d:]+）：网站服务器出错（500）/g).length, 3)
    assert.match(report, new RegExp(`复核地址：${SITE}/\n`))
    assert.doesNotMatch(report, /## 对局分析页|状态码/)
    assert.equal(at('/'), 3)
  })

  test('本站给了错的应答时对照站通不通都算故障', async () => {
    fault = both(only('/', html(500, 'x')), controlDown('www.cloudflare.com'))
    assert.equal((await run('hourly')).code, EXIT.wake)
  })

  for (const [name, answer, seen] of [
    ['版本号为空', health('', ''), '正确的版本号'],
    ['版本号不是提交号', health('dev', 'dev'), '正确的版本号'],
    ['两部分版本不同', health(VERSION, 'b'.repeat(40)), '两部分程序版本不同'],
  ])
    test(`健康接口${name}：唤醒`, async () => {
      fault = only('/api/health', answer)
      const { code, report } = await run('hourly')
      assert.equal(code, EXIT.wake)
      assert.ok(report.includes(seen), report)
      assert.doesNotMatch(report, /发布/)
    })

  test('之前的巡检已报故障：带上最早的时间，日志只留 200 行', async () => {
    writeFileSync(
      join(outDir, 'patrol.log'),
      `${'x\thourly\t正常\n'.repeat(250)}早\thourly\t故障\t首页\n中\thourly\t超时\n晚\tdaily\t正常\n`,
    )
    fault = only('/', html(500, 'x'))
    const { report } = await run('hourly')
    assert.match(report, /更早的巡检从 早 起就在报故障/)
    assert.equal(logLines().length, 200)
  })

  test('日志写不进去：摘要和退出码照常', async () => {
    mkdirSync(join(outDir, 'patrol.log'))
    fault = only('/', html(500, 'x'))
    const code = await patrol('hourly', { outDir, rewrite, gapMs: 5, write: () => {} })
    assert.equal(code, EXIT.wake)
    assert.match(readFileSync(join(outDir, 'report-hourly.md'), 'utf8'), /网站有故障/)
  })
})

describe('没连上本站', () => {
  test('全部断网：不唤醒，记为没查成', async () => {
    fault = () => 'drop'
    const { code, result, report } = await run('daily')
    assert.equal(code, EXIT.quiet)
    assert.equal(result, '没查成')
    assert.match(report, /对照网站 Cloudflare、Google、Apple、Cloudflare（http） 也打不开/)
  })

  test('只有本站连不上：唤醒，写明可能是网站也可能是代理', async () => {
    fault = siteDown
    const { code, report } = await run('daily')
    assert.equal(code, EXIT.wake)
    assert.match(report, /^# 巡检结果：这台电脑连不上本站/)
    assert.match(report, /别的网站正常；可能是网站，也可能是本机代理单独断开了它/)
  })

  test('任一普通对照站不通：照常判', async () => {
    fault = both(controlDown('www.google.com'), siteDown)
    assert.equal((await run('hourly')).code, EXIT.wake)
  })

  test('走 Cloudflare 的对照站不通：没查成', async () => {
    fault = both(controlDown('www.cloudflare.com'), siteDown)
    const { code, result } = await run('hourly')
    assert.equal(code, EXIT.quiet)
    assert.equal(result, '没查成')
  })

  test('三轮里有一轮没查成就不算故障', async () => {
    fault = both(
      (url, hit) => (url.host === 'www.cloudflare.com' && hit === 2 ? 'drop' : undefined),
      siteDown,
    )
    assert.equal((await run('hourly')).code, EXIT.quiet)
  })

  test('明文 http 的跳转以同协议的对照站为依据', async () => {
    const lost = only('http://pawnhabit.com/', 'drop')
    fault = lost
    assert.equal((await run('daily')).code, EXIT.wake)
    hits.clear()
    fault = both(lost, controlDown('cp.cloudflare.com'))
    assert.equal((await run('daily')).code, EXIT.quiet)
  })

  test('建立通道时代理明确拒绝与连不上目标分开', async () => {
    let status
    const proxy = createServer()
    proxy.on('connect', (_, socket) => socket.end(`HTTP/1.1 ${status} No\r\n\r\n`))
    await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve))
    Object.assign(process.env, { HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}` })
    try {
      const request = requester((url) => url, new AbortController().signal)
      for (const [code, refused] of [
        [403, true],
        [407, true],
        [502, false],
      ]) {
        status = code
        const response = await request('https://pawnhabit.com/', 2_000)
        assert.equal(response.status, 0)
        assert.equal(response.refused, refused, String(code))
      }
    } finally {
      Reflect.deleteProperty(process.env, 'HTTPS_PROXY')
      proxy.close()
    }
  })
})

describe('每日内容检查', () => {
  const errorPage = html(200, '<html><h1>Something went wrong</h1></html>')
  for (const [path, answer, seen] of [
    ['/pricing', errorPage, '像错误页或空白页'],
    ['/changelog', html(200, ''), '像错误页或空白页'],
    ['/sitemap.xml', errorPage, '类型不对'],
    ['/robots.txt', typed('text/plain', 'oops'), '文件内容不对'],
    ['/llms.txt', typed('text/plain', ''), '不完整或是空的'],
    ['/llms-full.txt', typed('text/plain', '# PawnHabit'), '不完整或是空的'],
    ['https://www.pawnhabit.com/assets/index-abc.js', errorPage, '类型不对'],
    ['https://www.pawnhabit.com/og/en/index.png', typed('image/png', 'x'.repeat(2_000)), '不完整'],
    ['https://www.pawnhabit.com/licenses/third-party-notices.txt', errorPage, '类型不对'],
    [LICHESS, json(200, { games: '失效' }), '没有可用的棋谱'],
    [LICHESS, imported([{ ...GAME, pgn: '' }]), '没有可用的棋谱'],
    ['/terms', html(200, page('/terms').replace('Wyoming', '')), 'Wyoming'],
    ['/privacy', html(200, page('/privacy', { extra: 'cloudflareinsights' })), '统计脚本'],
    ['/.env', reply(200, 'SECRET'), '没有被拦下'],
    ['/admin', html(200, 'admin'), '现在打开了'],
    ['http://pawnhabit.com/', reply(200, 'plain'), '没有跳转'],
    ['https://www.pawnhabit.com/pricing?x=1', reply(301, '', { location: SITE }), '错误的地址'],
    ['/', html(200, `${page('/')}${'x'.repeat(5_000_001)}`), '大得不正常'],
  ])
    test(`${path} 应答 200 之类但内容不对（${seen}）：唤醒`, async () => {
      fault = only(path, answer)
      const { code, report } = await run('daily')
      assert.equal(code, EXIT.wake, report)
      assert.ok(report.includes(seen), report)
    })

  test('首页打不开时只报首页，不连带报程序文件', async () => {
    fault = only('/', html(500, 'x'))
    const { report } = await run('daily')
    assert.match(report, /## 首页/)
    assert.doesNotMatch(report, /## www 上的程序文件/)
  })
})

describe('收录标记', () => {
  /** 放开收录后的样子：公开页和文件没有标记，私有地址与 www 静态文件照旧 */
  const open = (url) => {
    const answer = healthy(url)
    const isPublic = url.host === 'pawnhabit.com' && (HEADINGS[url.pathname] || FILES[url.pathname])
    if (!isPublic || url.protocol === 'http:' || answer.status !== 200) return answer
    const { 'x-robots-tag': _, ...headers } = answer.headers
    return { ...answer, headers, body: answer.body.replace(META, '') }
  }
  const opened = { indexableAt: () => true }

  test('放开收录后的站：按开的开关不唤醒，按关的开关唤醒', async () => {
    fault = open
    assert.equal((await run('daily', opened)).code, EXIT.quiet)
    const closed = await run('daily')
    assert.equal(closed.code, EXIT.wake)
    assert.match(closed.report, /缺少「不让搜索引擎收录」标记/)
  })

  for (const [name, path, answer, options] of [
    ['放开后页面标签还带着', '/pricing', html(200, page('/pricing'), {}), opened],
    ['放开后响应头还带着', '/pricing', html(200, page('/pricing', { meta: '' })), opened],
    ['没放开时缺页面标签', '/pricing', html(200, page('/pricing', { meta: '' })), {}],
    ['放开后登录页可收录', '/login', html(404, page('/login'), {}), opened],
    ['放开后接口可收录', '/api/auth/get-session', json(404, {}, {}), opened],
    ['放开后健康接口可收录', '/api/health', { ...health(), headers: {} }, opened],
    [
      'www 文件重复标记',
      'https://www.pawnhabit.com/og/en/index.png',
      typed(...WWW_FILES['/og/en/index.png'], { 'x-robots-tag': 'noindex, noindex' }),
      {},
    ],
  ])
    test(`${name}：唤醒`, async () => {
      fault = both(only(path, answer), options === opened ? open : () => undefined)
      const { code, report } = await run('daily', options)
      assert.equal(code, EXIT.wake, report)
      assert.match(report, /收录/)
    })

  test('普通的 404 只查状态码', async () => {
    fault = only('/no-such-page-486', html(404, 'x', {}))
    assert.equal((await run('daily')).code, EXIT.quiet)
  })

  test('读到过开关后版本接口坏了：复查时照样核对收录标记', async () => {
    fault = both(only('/pricing', html(200, page('/pricing', { meta: '' }))), (url, hit) =>
      url.href === href('/api/health') && hit > 1 ? html(500, 'x') : undefined,
    )
    const { code, report } = await run('daily')
    assert.equal(code, EXIT.wake, report)
    assert.doesNotMatch(report, /恢复|没能复核/)
    assert.equal(at('/api/health'), 1)
  })

  test('开关读不到：注明没查，不算故障', async () => {
    fault = open
    const { code, report } = await run('daily', { indexableAt: () => undefined })
    assert.equal(code, EXIT.quiet, report)
    assert.match(report, /收录标记这次没查/)
  })

  test('开关只按线上那次提交读，读不到时不拿本地文件代替', () => {
    const repo = tempDir()
    const file = join(repo, 'apps/web/src/features/seo/indexing.project.ts')
    const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' })
    const save = (value) => writeFileSync(file, `export const SITE_INDEXABLE: boolean = ${value}\n`)
    mkdirSync(join(file, '..'), { recursive: true })
    git('init', '-q')
    save(true)
    git('add', '.')
    git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 't')
    const version = git('rev-parse', 'HEAD').trim()
    save(false)
    assert.equal(deployedIndexable(version, repo), true)
    assert.equal(deployedIndexable('c'.repeat(40), repo), undefined)
    assert.equal(deployedIndexable(undefined, repo), undefined)
  })
})

describe('对局导入的归因', () => {
  const limit = importError(429, 'RATE_LIMITED', { retryAfterSeconds: 60 })
  const source = importError(502, 'SOURCE_UNAVAILABLE')
  const ours = importError(429, 'RATE_LIMITED')
  const PASTE = /分析页正常，粘贴棋谱仍然可以用/

  for (const [name, answer, heading, seen] of [
    ['平台限流', limit, '对局平台在限流', '不是本站坏了'],
    ['连不上平台', source, '没能从对局平台取到对局', '也可能是本站和它之间的网络'],
    ['取数超时', importError(504, 'SOURCE_TIMEOUT'), '没能从对局平台取到对局', '还不能确定'],
    ['本站出错', importError(503, 'IMPORT_BUSY'), '网站有故障', '本站的导入出错（503）'],
  ])
    test(`${name}：唤醒并照实归因`, async () => {
      fault = only(LICHESS, answer)
      const { code, report } = await run('daily')
      assert.equal(code, EXIT.wake)
      assert.ok(report.startsWith(`# 巡检结果：${heading}`), report)
      assert.ok(report.includes(seen), report)
      assert.match(report, PASTE)
      assert.doesNotMatch(report, /IMPORT_BUSY|SOURCE_|RATE_LIMITED/)
      assert.equal(at(LICHESS), 3)
    })

  test('分析页也坏了时不说还能粘贴棋谱', async () => {
    fault = both(only(LICHESS, source), only('/chess-review', html(500, 'x')))
    assert.doesNotMatch((await run('daily')).report, PASTE)
  })

  test('三轮归因变了：各轮原样保留，不说网站正常', async () => {
    const broken = importError(500, 'INTERNAL_ERROR')
    fault = byRound(LICHESS, broken, broken, source)
    const { code, report } = await run('daily')
    assert.equal(code, EXIT.wake)
    assert.match(report, /^# 巡检结果：Lichess 对局导入三次都没完成，原因还不能确定\n/)
    assert.equal(report.match(/本站的导入出错（500）/g).length, 2)
    assert.match(report, /没能从 Lichess 取到对局/)
  })

  test('样本棋手近期没有对局：不唤醒，只注明', async () => {
    fault = only(LICHESS, importError(404, 'NO_GAMES'))
    const { code, report } = await run('daily')
    assert.equal(code, EXIT.quiet)
    assert.match(report, /网站正常/)
    assert.match(report, /样本棋手近期没有对局/)
  })

  test('本机被按访客限次：没查成，不算恢复，不重试', async () => {
    fault = only(LICHESS, ours)
    const { code, result } = await run('daily')
    assert.equal(code, EXIT.quiet)
    assert.equal(result, '没查成')
    assert.equal(at(LICHESS), 1)
  })

  test('限次不覆盖前面轮次看到的', async () => {
    fault = byRound(LICHESS, limit, ours)
    const { code, result, report } = await run('daily')
    assert.equal(code, EXIT.quiet)
    assert.equal(result, '没查成')
    assert.match(report, /第 1 次（[\d:]+）：Lichess 要求本站放慢请求/)
    assert.match(report, /第 2 次（[\d:]+）：本站按访客限次拒绝/)
    assert.doesNotMatch(report, /恢复/)
  })
})

describe('时限', () => {
  const slow = { timeouts: { page: 60_000, import: 60_000, control: 2_000 }, totalMs: 400 }

  test('本站一直不应答：按超时记满三轮', async () => {
    fault = only('/', 'hang')
    const { code, report } = await run('hourly', {
      timeouts: { page: 50, import: 50, control: 2_000 },
    })
    assert.equal(code, EXIT.wake)
    assert.equal(report.match(/一直没有应答（超时）/g).length, 3)
  })

  for (const [name, before] of [
    ['两轮没过', 2],
    ['一轮没过', 1],
    ['一轮都没查完', 0],
  ])
    test(`到总时限时${name}：归为巡检超时，唤醒，不说网站故障`, async () => {
      fault = (url, hit) =>
        url.href === href('/') ? (hit <= before ? html(500, 'x') : 'hang') : undefined
      const { code, result, report } = await run('hourly', slow)
      assert.equal(code, EXIT.wake)
      assert.equal(result, '超时')
      assert.match(report, /^# 巡检结果：巡检超时，没能确认网站状态/)
      assert.doesNotMatch(report, /网站有故障/)
      // 被总时限取消的请求不能记成看到了什么
      assert.doesNotMatch(report, /连不上|一直没有应答/)
      assert.equal(report.match(/网站服务器出错/g)?.length ?? 0, before)
    })

  test('到总时限时带上没查完那一轮里已经看到的', async () => {
    fault = both(only('/', html(500, 'x')), only('/chess-review', 'hang'))
    const { report } = await run('hourly', slow)
    assert.match(report, /## 首页（没能确认）[\s\S]*网站服务器出错/)
    assert.doesNotMatch(report, /## 对局分析页/)
  })

  test('入口名写错：抛错', async () => {
    await assert.rejects(run('weekly'), /只有 hourly 和 daily/)
  })

  test('时限层层收紧：三轮全超时 < 脚本 < 启动器 < precheck', () => {
    const doc = read('docs/runbooks/patrol.md')
    const launcher = read('scripts/patrol/patrol.project.sh')
    const worst = (round) => 3 * (round + TIMEOUTS.control) + 2 * 60_000
    for (const [mode, round] of [
      ['hourly', TIMEOUTS.page],
      ['daily', Math.max(TIMEOUTS.import, 2 * TIMEOUTS.page)],
    ]) {
      const outer = Number(new RegExp(`mode=${mode} .*limit=(\\d+)`).exec(launcher)[1]) * 1_000
      const orca = new RegExp(`${mode} '<node>'" --precheck-timeout (\\d+)`).exec(doc)[1]
      assert.ok(TOTAL_MS[mode] > worst(round), mode)
      assert.ok(TOTAL_MS[mode] < outer, mode)
      assert.ok(outer < orca * 1_000, mode)
    }
  })
})

describe('启动器', () => {
  /** 临时目录里放真实的启动器和替身的 Node 脚本，跑一个真实进程 */
  async function launch(files, { node = process.execPath, limit, prepare } = {}) {
    const dir = tempDir()
    const scripts = join(dir, 'scripts/patrol')
    const out = join(dir, 'test-results/patrol')
    mkdirSync(scripts, { recursive: true })
    const launcher = join(scripts, 'patrol.sh')
    copyFileSync(join(ROOT, 'scripts/patrol/patrol.project.sh'), launcher)
    if (limit)
      writeFileSync(
        launcher,
        readFileSync(launcher, 'utf8').replace(/limit=270/g, `limit=${limit}`),
      )
    chmodSync(launcher, 0o755)
    for (const [name, text] of Object.entries(files)) writeFileSync(join(scripts, name), text)
    prepare?.(dir)
    const child = spawn('/bin/sh', [launcher, 'hourly', node])
    let output = ''
    child.stdout.on('data', (chunk) => {
      output += chunk
    })
    const code = await new Promise((resolve) => child.on('close', resolve))
    const file = (name) => {
      try {
        return readFileSync(join(out, name), 'utf8')
      } catch {}
    }
    return { code, output, report: file('report-hourly.md'), log: file('patrol.log') }
  }
  const entry = (text) => ({ 'patrol.project.mjs': text })
  const exits = (code) => entry(`process.exit(${code})`)

  test('10 不唤醒，11 唤醒，两者都不另写说明', async () => {
    for (const [from, to] of [
      [10, 1],
      [11, 0],
    ]) {
      const { code, output, report } = await launch(exits(from))
      assert.equal(code, to)
      assert.equal(output, '')
      assert.equal(report, undefined)
    }
  })

  const hang = 'setInterval(() => {}, 1000)'
  for (const [name, files, options] of [
    ['退出 0', exits(0)],
    ['退出 1', exits(1)],
    ['顶层等待永远不结束', entry('await new Promise(() => {})')],
    ['语法错误', entry('export const x = (')],
    ['脚本缺失', {}],
    ['子模块缺失', entry("import './missing.mjs'")],
    ['被信号结束', entry("process.kill(process.pid, 'SIGKILL')")],
    ['超过限时', entry(hang), { limit: 1 }],
    [
      '导入挂住',
      {
        'patrol.project.mjs': "import './run.mjs'",
        'run.mjs': `${hang}\nawait new Promise(() => {})`,
      },
      { limit: 1 },
    ],
    ['Node 路径写错', exits(10), { node: '/no/such/node' }],
    ['没给 Node 路径', exits(10), { node: '' }],
  ])
    test(`${name}：唤醒并留下说明`, async (t) => {
      const { code, output, report, log } = await launch(files, options)
      t.diagnostic(summary(code, output))
      assert.equal(code, 0)
      assert.match(
        output,
        /^# 巡检结果：巡检脚本没跑起来\n\n入口：每小时巡检（hourly）\n时间：\d{4}-/,
      )
      assert.equal(report, output)
      assert.match(output, /时间：[\d-]+ [\d:]+ [+-]\d\d:\d\d（本机时间）/)
      assert.match(log, /\thourly\t脚本没跑起来\t退出码 \d+\n$/)
      if (name === 'Node 路径写错') assert.match(output, /退出码 127/)
    })

  test('说明写不进去：照样唤醒', async () => {
    const { code, output } = await launch(exits(1), {
      prepare: (dir) => writeFileSync(join(dir, 'test-results'), '占住目录名'),
    })
    assert.equal(code, 0)
    assert.match(output, /没跑起来/)
  })

  test('异常日志也只留 200 行', async () => {
    const { log } = await launch(exits(1), {
      prepare: (dir) => {
        mkdirSync(join(dir, 'test-results/patrol'), { recursive: true })
        writeFileSync(join(dir, 'test-results/patrol/patrol.log'), 'x\n'.repeat(250))
      },
    })
    assert.equal(log.trim().split('\n').length, 200)
  })
})

describe('启动器跑整套巡检（本地假服务）', () => {
  /** 临时目录里放真实的启动器和巡检模块，入口只替换网络地址、轮间隔和时限 */
  const ENTRY = `
import { fileURLToPath } from 'node:url'
import { patrol } from './run.project.mjs'
const { FAKE_ORIGIN, FAKE_PAGE_MS = '2000', FAKE_TOTAL_MS = '20000' } = process.env
const rewrite = (url) => {
  const { protocol, host, pathname, search } = new URL(url)
  // 配了假代理时，该走代理的地址保持原样
  if (protocol === 'http:' && process.env.HTTP_PROXY) return url
  if (protocol === 'https:' && process.env.HTTPS_PROXY && host.endsWith('pawnhabit.com')) return url
  return FAKE_ORIGIN + '/' + protocol.slice(0, -1) + '/' + host + pathname + search
}
const code = await patrol(process.argv[2], {
  outDir: fileURLToPath(new URL('../../test-results/patrol/', import.meta.url)),
  rewrite,
  gapMs: 5,
  timeouts: { page: Number(FAKE_PAGE_MS), import: 2000, control: 2000 },
  totalMs: Number(FAKE_TOTAL_MS),
  indexableAt: () => false,
})
process.stdout.write('', () => process.exit(code))
`

  async function launch(t, mode, env = {}) {
    const dir = tempDir()
    for (const sub of ['scripts/patrol', 'scripts/lib'])
      mkdirSync(join(dir, sub), { recursive: true })
    for (const file of [
      'patrol/patrol.project.sh',
      'patrol/run.project.mjs',
      'patrol/checks.project.mjs',
      'lib/site-indexable.mjs',
    ])
      copyFileSync(join(ROOT, 'scripts', file), join(dir, 'scripts', file))
    writeFileSync(join(dir, 'scripts/patrol/patrol.project.mjs'), ENTRY)
    const child = spawn(
      '/bin/sh',
      [join(dir, 'scripts/patrol/patrol.project.sh'), mode, process.execPath],
      { env: { PATH: '/usr/bin:/bin', HOME: dir, FAKE_ORIGIN: origin, ...env } },
    )
    let output = ''
    child.stdout.on('data', (chunk) => {
      output += chunk
    })
    const code = await new Promise((resolve) => child.on('close', resolve))
    assert.equal(readFileSync(join(dir, `test-results/patrol/report-${mode}.md`), 'utf8'), output)
    t.diagnostic(summary(code, output))
    return { code, output }
  }

  const proxy = (name) => ({ [name]: origin, NO_PROXY: '127.0.0.1' })
  const HTTP_HOME = 'http://pawnhabit.com/'
  const PROGRAM = 'https://www.pawnhabit.com/assets/index-abc.js'
  const FAULT = /^# 巡检结果：网站有故障\n/
  const UNVERIFIED = /^# 巡检结果：前面没过，这次没能复核\n/
  const controlsDown = (url) => (/pawnhabit\.com$/.test(url.host) ? undefined : 'drop')
  const source = importError(502, 'SOURCE_UNAVAILABLE')
  const limit = importError(429, 'RATE_LIMITED', { retryAfterSeconds: 60 })
  /** 第 1 次请求给 first，之后给 later */
  const then = (path, first, later) => (url, hit) =>
    url.href === href(path) ? (hit === 1 ? first : later) : undefined

  /**
   * 每个场景：[名字, 假服务的改写, 退出码, 摘要里要有的, 摘要里不能有的, 入口与环境]。
   * 改写在用例里才生成，因为它用到上面各个应答。
   */
  const scenarios = [
    // 第 1 轮审查要求的场景
    ['正常的每日巡检', () => () => undefined, 1, [/网站正常/], [], { mode: 'daily' }],
    ['首页 500 三轮', () => only('/', html(500, 'x')), 0, [FAULT, /第 3 次.*（500）/]],
    [
      '定价页返回 200 错误页',
      () => only('/pricing', html(200, '<h1>Oops</h1>')),
      0,
      [FAULT, /像错误页或空白页/],
      [],
      { mode: 'daily' },
    ],
    [
      '两轮 500 后第三轮挂起',
      () => byRound('/', html(500, 'x'), html(500, 'x'), 'hang'),
      0,
      [/^# 巡检结果：巡检超时，没能确认网站状态\n/],
      [/网站有故障/],
      { env: { FAKE_PAGE_MS: '60000', FAKE_TOTAL_MS: '1500' } },
    ],
    ['全断网', () => () => 'drop', 1, [/^# 巡检结果：这次没查成\n/]],
    [
      '代理只对本站建不了通道（502）',
      () => () => undefined,
      0,
      [/^# 巡检结果：这台电脑连不上本站\n/],
      [],
      { connect: 502 },
    ],
    [
      '代理明确拒绝建立本站连接（403）',
      () => () => undefined,
      1,
      [/^# 巡检结果：这次没查成\n/, /代理拒绝了这次连接/],
      [],
      { connect: 403 },
    ],
    [
      '首页 500，另一项和 Cloudflare 对照都断开',
      () =>
        both(
          only('/', html(500, 'x')),
          only('/chess-review', 'drop'),
          controlDown('www.cloudflare.com'),
        ),
      0,
      [FAULT],
    ],

    // 收到了响应头就是本站给了应答
    [
      '直连时 http 跳转三次 503，http 对照站不通',
      () => both(only(HTTP_HOME, reply(503)), controlDown('cp.cloudflare.com')),
      0,
      [FAULT, /## http 自动转到 https\n[\s\S]*第 3 次.*网站服务器出错（503）/],
      [/连不上|分不清/],
      { mode: 'daily' },
    ],
    [
      '本站 500 且全部对照站不通',
      () => both(only('/', html(500, 'x')), controlsDown),
      0,
      [FAULT, /（500）/],
    ],
    [
      '500 响应头后正文卡住',
      () => only('/', { ...html(500, 'x'), stall: true }),
      0,
      [FAULT, /第 3 次.*网站服务器出错（500）/],
      [/超时|没传完/],
    ],
    [
      '500 响应头后正文卡住，Cloudflare 对照不通',
      () => both(only('/', { ...html(500, 'x'), stall: true }), controlDown('www.cloudflare.com')),
      0,
      [FAULT, /（500）/],
      [/没有应答|连不上/],
    ],
    [
      '500 响应头后正文传一半断开，对照站全不通',
      () => both(only('/', { ...html(500, 'x'), cut: true }), controlsDown),
      0,
      [FAULT, /（500）/],
    ],
    [
      '200 响应头后正文卡住，对照站全不通',
      () => both(only('/', { ...html(200, 'x'), stall: true }), controlsDown),
      0,
      [FAULT, /第 3 次.*收到了应答但内容没传完/],
      [/没有应答|连不上/],
      { env: { FAKE_PAGE_MS: '300' } },
    ],
    [
      '导入接口正文传一半断开',
      () => only(LICHESS, { ...imported(), cut: true }),
      0,
      [FAULT, /收到了应答但内容没传完/],
      [],
      { mode: 'daily' },
    ],
    [
      '经 HTTP 代理时明文 http 收到 502，别的项正常',
      () => both(only(HTTP_HOME, reply(502)), controlDown('cp.cloudflare.com')),
      0,
      [
        /^# 巡检结果：http 自动转到 https三次都没完成，原因还不能确定\n/,
        /原因不能确定：可能是本机代理，也可能是网站/,
        /第 3 次.*应答 502，分不清是代理给的还是网站给的/,
      ],
      [/网站有故障/],
      { mode: 'daily', env: () => proxy('HTTP_PROXY') },
    ],
    [
      '经 HTTP 代理时明文 http 收到 503，本站和对照站都不通',
      () => (url) => (url.href === HTTP_HOME ? reply(503) : 'drop'),
      1,
      [/^# 巡检结果：这次没查成\n/, /应答 503，分不清.*也打不开/],
      [],
      { mode: 'daily', env: () => proxy('HTTP_PROXY') },
    ],

    [
      '经 HTTP 代理时明文 http 被代理要求认证（407）',
      () => only(HTTP_HOME, reply(407)),
      1,
      [/^# 巡检结果：这次没查成\n/, /代理拒绝了这次连接/],
      [],
      { mode: 'daily', env: () => proxy('HTTP_PROXY') },
    ],
    [
      '直连时收到 407：是本站给的应答',
      () => both(only('/', reply(407)), controlsDown),
      0,
      [FAULT, /应答不对（407，应为 200）/],
      [/代理/],
    ],

    // 没真正复核的不算恢复
    [
      '先没取到对局，复查时样本没有对局',
      () => then(LICHESS, source, importError(404, 'NO_GAMES')),
      1,
      [UNVERIFIED, /第 1 次.*没能从 Lichess 取到对局/, /第 2 次.*样本棋手近期没有对局/],
      [/已恢复/],
      { mode: 'daily' },
    ],
    [
      '先平台限流，复查时本站限次',
      () => then(LICHESS, limit, importError(429, 'RATE_LIMITED')),
      1,
      [UNVERIFIED, /第 1 次.*平台限流/, /第 2 次.*本站按访客限次拒绝/],
      [/已恢复/],
      { mode: 'daily' },
    ],
    [
      '先找不到程序文件地址，复查时首页打不开',
      () => then('/', html(200, page('/').replace(/<script.*?<\/script>/, '')), html(500, 'x')),
      1,
      [UNVERIFIED, /## www 上的程序文件（前面没过，这次没能复核）/, /首页里找不到程序文件的地址/],
      [/已恢复/],
      { mode: 'daily' },
    ],
    [
      'www 程序文件一直坏，复查时首页打不开',
      () =>
        both(only(PROGRAM, reply(500)), (url, hit) =>
          url.href === href('/') && hit > 1 ? html(500, 'x') : undefined,
        ),
      0,
      [FAULT, /## www 上的程序文件\n[\s\S]*第 3 次.*（500）/],
      [/已恢复/],
      { mode: 'daily' },
    ],

    [
      '先首页 500，复查时断网',
      // 第 1 轮只有首页 500，其余照常；从第 2 次请求起首页和对照站全断
      () => (url, hit) => {
        if (url.href === href('/')) return hit === 1 ? html(500, 'x') : 'drop'
        return /pawnhabit\.com$/.test(url.host) ? undefined : 'drop'
      },
      1,
      [UNVERIFIED, /第 1 次.*（500）/, /第 3 次.*连不上/],
      [/已恢复/],
    ],
    [
      '导入接口出错且正文卡住',
      () => only(LICHESS, { ...source, stall: true }),
      0,
      [FAULT, /本站的导入出错（502，内容没传完）/],
      [],
      { mode: 'daily' },
    ],

    // 标题按三轮的证据写
    [
      '导入接口先连不上，后两次没取到对局',
      () => byRound(LICHESS, 'drop', source, source),
      0,
      [
        /^# 巡检结果：Lichess 对局导入三次都没完成，原因还不能确定\n/,
        /第 1 次.*连不上/,
        /第 3 次.*没能从 Lichess 取到对局/,
      ],
      [/网站有故障/],
      { mode: 'daily' },
    ],
    [
      '一项连不上、一项平台限流',
      () => both(only(CHESSCOM, 'drop'), only(LICHESS, limit)),
      0,
      [
        /^# 巡检结果：Chess\.com 对局导入、Lichess 对局导入三次都没完成，原因还不能确定\n/,
        /本机代理单独断开了它/,
        /对方在限流/,
      ],
      [/网站有故障/],
      { mode: 'daily' },
    ],
    [
      '首页 500 加平台限流',
      () => both(only('/', html(500, 'x')), only(LICHESS, limit)),
      0,
      [FAULT, /是本站的问题/, /对方在限流/],
      [],
      { mode: 'daily' },
    ],
  ]

  for (const [name, make, exit, has, lacks = [], options = {}] of scenarios)
    test(name, async (t) => {
      const { mode = 'hourly', connect, env = {} } = options
      fault = make()
      connectStatus = connect
      const { code, output } = await launch(t, mode, {
        ...(connect && proxy('HTTPS_PROXY')),
        ...(typeof env === 'function' ? env() : env),
      })
      assert.equal(code, exit, output)
      for (const pattern of has) assert.match(output, pattern)
      for (const pattern of lacks) assert.doesNotMatch(output, pattern)
    })

  test('www 程序文件复查用上一轮解析到的地址，真的重查通过才写已恢复', async (t) => {
    fault = both(byRound(PROGRAM, reply(500)), (url, hit) =>
      url.href === href('/') && hit > 1 ? html(500, 'x') : undefined,
    )
    const { code, output } = await launch(t, 'daily')
    assert.equal(code, 1, output)
    assert.match(output, /复查后已恢复：www 上的程序文件/)
    assert.equal(at(PROGRAM), 2)
    assert.equal(at('/'), 1)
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

  test('runbook 复核命令用的是巡检的请求标识', () => {
    assert.ok(read('docs/runbooks/patrol.md').includes(`-A '${USER_AGENT}'`))
  })

  test('各公开页的大标题与页面源码一致：改标题时同时改 checks.project.mjs', () => {
    const chess = read('apps/web/src/features/chess/pages.ts')
    const title = (file) => read(`apps/web/content/${file}.mdx`).match(/^title: (.+)$/m)[1]
    assert.ok(read('apps/web/src/features/chess/home-page.tsx').includes(`>${HEADINGS['/']}</h1>`))
    for (const path of ['/chess-review', '/chess-weakness-report', '/blunder-puzzles', '/licenses'])
      assert.ok(chess.includes(`h1: '${HEADINGS[path]}'`), path)
    assert.equal(
      JSON.parse(read('apps/web/messages/en/pricing-page.json')).pricing_preview_title,
      HEADINGS['/pricing'],
    )
    assert.equal(title('changelog/en/index'), HEADINGS['/changelog'])
    for (const path of ['/privacy', '/terms', '/refund'])
      assert.equal(title(`legal/en${path}`), HEADINGS[path])
  })
})

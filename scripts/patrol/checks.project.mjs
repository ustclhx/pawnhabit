// 巡检查什么。每一项独立：第 2、3 轮只重查没过的项。`run` 返回：
//   undefined                 通过
//   { note }                  通过，但摘要里要注明
//   { unchecked }             这次查不了：不算恢复，也不算故障
//   { skipped, note? }        这次没真正验证到：前面没过过就记「没能复核」，否则按通过
//   { kind, seen, detail }    没过。seen 给人看，detail 只进日志。kind：
//                               site 收到本站的应答但不对；limit 对局平台限流；source 没能从对局平台取到对局；
//                               unreached 没收到任何响应头；proxy 本机代理明确拒绝；
//                               unclear 经代理的明文 http 收到网关错误，分不清是谁给的

export const SITE = 'https://pawnhabit.com'
const WWW = 'https://www.pawnhabit.com'
const HOST = 'pawnhabit.com'

/** 对照站：本站没连上时判断是不是本机网络的问题。`plain` 那个给明文 http 的检查做依据 */
export const CONTROLS = [
  {
    name: 'Cloudflare',
    url: 'https://www.cloudflare.com/cdn-cgi/trace',
    cloudflare: true,
    ok: (response) => response.status === 200 && response.body.includes('colo='),
  },
  {
    name: 'Google',
    url: 'https://www.google.com/generate_204',
    ok: (response) => response.status === 204,
  },
  {
    name: 'Apple',
    url: 'https://www.apple.com/library/test/success.html',
    ok: (response) => response.status === 200,
  },
  {
    name: 'Cloudflare（http）',
    url: 'http://cp.cloudflare.com/generate_204',
    plain: true,
    ok: (response) => response.status === 204,
  },
]

const wrong = (seen, detail) => ({ kind: 'site', seen, detail })

/** 没拿到本站的应答、或分不清是不是本站给的时说明是哪一种；拿到了返回 undefined */
function notReached(url, response) {
  const plain = url.startsWith('http:')
  // 代理自己给的 407 只会出现在经代理的明文 http 上：https 的拒绝发生在建立通道时
  if (response.refused || (response.proxied && response.status === 407))
    return { kind: 'proxy', seen: '本机的代理拒绝了这次连接', detail: response.code ?? '407' }
  if (response.status === 0)
    return {
      kind: 'unreached',
      seen: response.timedOut ? '一直没有应答（超时）' : '连不上',
      detail: response.code,
      plain,
    }
  // 明文 http 经代理时，代理连不上目标也是用这几个状态码应答
  if (response.proxied && [502, 503, 504].includes(response.status))
    return {
      kind: 'unclear',
      seen: `经本机代理访问时应答 ${response.status}，分不清是代理给的还是网站给的`,
      detail: String(response.status),
      plain,
    }
  return undefined
}

function describeStatus(status, expected) {
  if (status >= 500) return `网站服务器出错（${status}）`
  if (expected === 404 && status === 200) return '本该显示「找不到页面」，现在打开了'
  if (expected === 403) return `没有被拦下（应答 ${status}）`
  if (expected === 301) return `没有跳转（应答 ${status}）`
  if (status === 404) return '显示找不到这个页面（404）'
  return `应答不对（${status}，应为 ${expected}）`
}

/** 状态码不对或没连上时的结论 */
function wrongStatus(url, response, expected) {
  const lost = notReached(url, response)
  if (lost) return lost
  if (response.tooBig) return wrong('返回的内容大得不正常')
  if (response.status !== expected)
    return wrong(describeStatus(response.status, expected), `状态码 ${response.status}`)
  return response.incomplete ? wrong('收到了应答但内容没传完', response.code) : undefined
}

const directives = (response) =>
  (response.headers['x-robots-tag'] ?? [])
    .join(',')
    .split(',')
    .map((directive) => directive.trim().toLowerCase())
const noindexed = (response) => directives(response).includes('noindex')
const missingMark = () => wrong('缺少「不让搜索引擎收录」标记')

/** 公开页的响应头与页面标签都要与整站收录开关一致；开关读不到时不查 */
function wrongPublicMarks(response, indexable) {
  if (indexable === undefined) return undefined
  const header = noindexed(response)
  const tag = /<meta[^>]*name="robots"[^>]*noindex/i.test(response.body.toString())
  if (!indexable && !(header && tag))
    return wrong('缺少「不让搜索引擎收录」标记，而网站现在应当不被收录', `头 ${header} 标签 ${tag}`)
  if (indexable && (header || tag))
    return wrong('带着「不让搜索引擎收录」标记，而网站已经放开收录', `头 ${header} 标签 ${tag}`)
  return undefined
}

function item(name, impact, url, run, extra) {
  return { name, impact, url, run, ...extra }
}

/** 公开页面。大标题各页不同，错误页和空页面上没有它。`full`（每日）另查条款文字、统计脚本与收录标记 */
function page(path, name, impact, { full, texts = [], clean, analysis }) {
  const url = `${SITE}${path}`
  const run = async ({ get, indexable }) => {
    const response = await get(url, { expect: 200 })
    const status = wrongStatus(url, response, 200)
    if (status) return status
    const body = response.body.toString()
    if (!new RegExp(`<h1[^>]*>\\s*${HEADINGS[path]}\\s*</h1>`).test(body))
      return wrong('页面打开了，但没有本站应有的内容（像错误页或空白页）')
    if (!full) return undefined
    const missing = texts.filter((text) => !body.includes(text))
    if (missing.length > 0) return wrong(`页面里没有应写明的内容：${missing.join('、')}`)
    if (clean && body.includes('cloudflareinsights'))
      return wrong('页面被加上了 Cloudflare 的统计脚本，与隐私政策写的不一致')
    return wrongPublicMarks(response, await indexable())
  }
  return item(name, impact, url, run, { analysis })
}

/** 文件要有对的类型和起码的内容，200 的错误页过不了 */
function wrongContent(response, { type, min = 1, contains = [], magic }) {
  const content = response.headers['content-type']?.[0] ?? ''
  if (!type.test(content)) return wrong('返回的不是这个文件（类型不对）', content)
  if (response.body.length < min || (magic && !response.body.includes(magic)))
    return wrong('文件内容不完整或是空的', `${response.body.length} 字节`)
  if (contains.some((text) => !response.body.includes(text))) return wrong('文件内容不对')
  return undefined
}

function siteFile(path, expected) {
  const url = `${SITE}${path}`
  return item(
    `给搜索引擎和 AI 读的文件 ${path}`,
    '访客看不出区别，但搜索引擎或 AI 读不到正确的网站信息。',
    url,
    async ({ get, indexable }) => {
      const response = await get(url, { expect: 200 })
      const problem = wrongStatus(url, response, 200) ?? wrongContent(response, expected)
      if (problem) return problem
      return (await indexable()) === false && !noindexed(response) ? missingMark() : undefined
    },
  )
}

export function healthBody(response) {
  try {
    return response.status === 200 ? JSON.parse(response.body.toString()) : undefined
  } catch {
    return undefined
  }
}

const COMMIT = /^[0-9a-f]{40}$/

function health(full) {
  const url = `${SITE}/api/health`
  return item(
    '网站运行状态与版本',
    '网站程序状态异常，访客可能打不开页面或用不了导入。',
    url,
    async ({ get }) => {
      const response = await get(url, { expect: 200 })
      const status = wrongStatus(url, response, 200)
      if (status) return status
      const body = healthBody(response)
      if (body?.status !== 'ok') return wrong('网站的自检没有报告正常')
      const versions = [body.version, body.front?.version]
      if (!versions.every((version) => COMMIT.test(version ?? '')))
        return wrong('网站没有报出正确的版本号', JSON.stringify(versions).slice(0, 120))
      if (versions[0] !== versions[1]) return wrong('两部分程序版本不同', versions.join(' '))
      return full && !noindexed(response) ? missingMark() : undefined
    },
  )
}

/** 本应打不开的地址：不带账号的站，登录与后台一律 404。私有路径不随收录开关，永远不收录 */
function closed(path, { hidden = true } = {}) {
  const url = `${SITE}${path}`
  return item(
    `应当打不开的地址 ${path}`,
    '这个地址本应显示「找不到页面」，现在访客可能看到不该开放的内容或报错。',
    url,
    async ({ get }) => {
      const response = await get(url, { expect: 404 })
      return (
        wrongStatus(url, response, 404) ??
        (hidden && !noindexed(response) ? missingMark() : undefined)
      )
    },
  )
}

function redirect(url, location, name, impact) {
  return item(name, impact, url, async ({ get }) => {
    const response = await get(url, { expect: 301 })
    return (
      wrongStatus(url, response, 301) ??
      (response.headers.location?.[0] === location ? undefined : wrong('跳转到了错误的地址'))
    )
  })
}

/** www 上直接返回、不跳转的静态文件：永远不收录，且合并后只有一条 noindex */
function wwwFile(name, locate, expected) {
  // 解析到过的地址留给后面的轮次：那时首页打不开也能复核这个文件
  let path
  const file = item(
    `www 上的${name}`,
    'www 地址上的文件读取不正常，可能影响页面显示或让搜索引擎收录到重复内容。',
    WWW,
    async ({ get }) => {
      path ||= await locate(get)
      // 首页没打开时由「首页」那一项报，这里不跟着再报一次
      if (path === undefined) return { skipped: '首页没打开，取不到程序文件的地址' }
      if (path === null) return wrong('首页里找不到程序文件的地址')
      const url = `${WWW}${path}`
      file.url = url
      const response = await get(url, { expect: expected ? 200 : 404 })
      const problem = expected
        ? (wrongStatus(url, response, 200) ?? wrongContent(response, expected))
        : wrongStatus(url, response, 404)
      if (problem) return problem
      return directives(response).filter((directive) => directive === 'noindex').length === 1
        ? undefined
        : wrong('「不让搜索引擎收录」标记缺失或重复', directives(response).join(','))
    },
  )
  return file
}

async function programFile(get) {
  const home = await get(`${SITE}/`, { expect: 200 })
  if (home.status !== 200 || home.incomplete) return undefined
  return /\/assets\/[A-Za-z0-9_.-]+\.js/.exec(home.body.toString())?.[0] ?? null
}

function scan(path) {
  const url = `${SITE}${path}`
  return item(
    `拦截扫描请求 ${path}`,
    '访客看不出区别，但探测网站漏洞的请求没有被拦下。',
    url,
    async ({ get }) => wrongStatus(url, await get(url, { expect: 403 }), 403),
  )
}

const SOURCE_CODES = new Set(['SOURCE_UNAVAILABLE', 'SOURCE_TIMEOUT', 'PLAYER_NOT_FOUND'])

/** 按用户名导入一次。接口用错误代码区分几种情况（features/chess/import/import.server.ts） */
function importGames(platform, username, label) {
  const url = `${SITE}/api/chess/import?platform=${platform}&username=${username}`
  const run = async ({ get, importTimeoutMs }) => {
    // 出错时要读正文里的错误代码，所以不按状态码提前结束
    const response = await get(url, { timeoutMs: importTimeoutMs })
    const lost = notReached(url, response)
    if (lost) return lost
    if (response.incomplete)
      return wrong(
        response.status === 200
          ? '收到了应答但内容没传完'
          : `本站的导入出错（${response.status}，内容没传完）`,
        response.code,
      )
    let body
    try {
      body = JSON.parse(response.body.toString())
    } catch {
      return wrong(`本站的导入出错（${response.status}，内容读不懂）`)
    }
    if (response.status === 200) {
      const usable =
        Array.isArray(body?.games) &&
        body.games.some((game) => typeof game?.pgn === 'string' && game.pgn.trim())
      return usable ? undefined : wrong('本站的导入结果里没有可用的棋谱')
    }
    const code = /^[A-Z_]{1,40}$/.exec(body?.error?.code)?.[0]
    if (code === 'RATE_LIMITED') {
      // 带等待秒数的是平台限流；不带的是本站按访客限次，说明本机这个网络刚导入得太多
      return typeof body.error.details?.retryAfterSeconds === 'number'
        ? { kind: 'limit', seen: `${label} 要求本站放慢请求（平台限流）`, detail: code }
        : { unchecked: '本站按访客限次拒绝了这次导入（本机这个网络刚导入得太多）' }
    }
    if (code === 'NO_GAMES')
      return {
        skipped: `${label} 样本棋手近期没有对局`,
        note: `${label} 样本棋手近期没有对局，这次没验证到导入结果。`,
      }
    if (SOURCE_CODES.has(code))
      return {
        kind: 'source',
        seen: `没能从 ${label} 取到对局（可能是 ${label}，也可能是两边之间的网络）`,
        detail: code,
      }
    return wrong(`本站的导入出错（${response.status}）`, code)
  }
  return item(`${label} 对局导入`, `访客暂时不能按用户名导入 ${label} 对局。`, url, run, {
    importer: true,
  })
}

/** 各公开页的大标题；与页面源码一致由 patrol.project.test.mjs 核对 */
export const HEADINGS = {
  '/': 'Free Chess Analyzer',
  '/chess-review': 'Game Analysis',
  '/chess-weakness-report': '30-Game Report',
  '/blunder-puzzles': 'Practice Puzzles',
  '/pricing': 'Planned pricing',
  '/changelog': 'Changelog',
  '/privacy': 'Privacy Policy',
  '/terms': 'Terms of Service',
  '/refund': 'Refund Policy',
  '/licenses': 'Licenses and Source Code',
}

export function checks(mode) {
  const full = mode === 'daily'
  const hourly = [
    page('/', '首页', '访客打开 pawnhabit.com 看不到正常的网站。', { full, clean: true }),
    page('/chess-review', '对局分析页', '访客没法分析自己的对局。', {
      full,
      clean: true,
      analysis: true,
    }),
    health(full),
  ]
  if (!full) return hourly

  const LEGAL = 'Lucinum LLC'
  const pages = [
    ['/chess-weakness-report', '30 局体检页'],
    ['/blunder-puzzles', '练习题页'],
    ['/pricing', '定价页'],
    ['/changelog', '更新日志页'],
    ['/privacy', '隐私政策页', { texts: [LEGAL], clean: true }],
    ['/terms', '服务条款页', { texts: [LEGAL, 'Wyoming'] }],
    ['/refund', '退款政策页'],
    ['/licenses', '许可与源码页'],
  ].map(([path, name, extra]) => page(path, name, `访客看到的${name}不正常。`, { full, ...extra }))
  const text = /^text\/(plain|markdown)/
  return [
    ...hourly,
    ...pages,
    siteFile('/robots.txt', {
      type: text,
      contains: ['User-agent:', `Sitemap: ${SITE}/sitemap.xml`],
    }),
    siteFile('/sitemap.xml', { type: /xml/, contains: ['<urlset', `<loc>${SITE}`] }),
    siteFile('/llms.txt', { type: text, contains: ['# PawnHabit'] }),
    siteFile('/llms-full.txt', { type: text, min: 5_000, contains: ['# PawnHabit'] }),
    ...['/login', '/register', '/account', '/app', '/admin', '/api/auth/get-session'].map((path) =>
      closed(path),
    ),
    closed('/no-such-page-486', { hidden: false }),
    redirect(
      `http://${HOST}/`,
      `${SITE}/`,
      'http 自动转到 https',
      '用 http 打开网站的访客停在不加密的连接上，或打不开。',
    ),
    redirect(
      `${WWW}/pricing?x=1`,
      `${SITE}/pricing?x=1`,
      'www 地址自动转到主域名',
      '输入 www.pawnhabit.com 的访客到不了网站。',
    ),
    wwwFile('程序文件', programFile, { type: /javascript/, min: 1_000 }),
    wwwFile('分享图片', () => '/og/en/index.png', {
      type: /^image\/png/,
      min: 1_000,
      magic: 'PNG',
    }),
    wwwFile('许可声明文件', () => '/licenses/third-party-notices.txt', { type: text, min: 1_000 }),
    wwwFile('不存在的文件', () => '/assets/missing.js'),
    scan('/.env'),
    scan('/.git/config'),
    scan('/wp-login.php'),
    importGames('chess.com', 'hikaru', 'Chess.com'),
    importGames('lichess', 'DrNykterstein', 'Lichess'),
  ]
}

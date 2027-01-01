// 巡检查什么。每一项独立：第 2、3 轮只重查没过的项。
// `run` 返回 undefined 表示通过；{ seen, platform } 表示没过（platform：对局平台那边的问题）；{ skipped } 表示这次查不了。

export const SITE = 'https://pawnhabit.com'
const WWW = 'https://www.pawnhabit.com'
const HOST = 'pawnhabit.com'

/** 对照站：判断是本机断网还是网站故障。Cloudflare 那个走与本站相同的网络 */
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
]

const failed = (seen, platform = false) => ({ seen, platform })

/** 状态码不对时说明看到了什么 */
function wrongStatus(response, expected) {
  if (response.status === expected) return undefined
  if (response.status === 0) return failed(`连不上（${response.error}）`)
  return failed(`返回状态码 ${response.status}，应为 ${expected}`)
}

const robots = (response) => response.headers['x-robots-tag'] ?? []
const noindexed = (response) => robots(response).some((line) => /noindex/i.test(line))

/** 收录标记要与整站收录开关一致；`indexable` 为 undefined（那一版没有开关）时不查 */
function wrongRobots(response, indexable) {
  if (indexable === false && !noindexed(response))
    return failed('缺少「不让搜索引擎收录」标记，而网站现在应当不被收录')
  if (indexable === true && noindexed(response))
    return failed('带着「不让搜索引擎收录」标记，而网站已经放开收录')
  return undefined
}

/**
 * 一个公开页面。`heading` 是页面大标题，错误页和空页面上没有它。
 * `full`（每日）另查收录标记；`clean` 查有没有被加上 Cloudflare 的统计脚本。
 */
function page(path, { name, impact, heading, texts = [], full, clean, indexed = true }) {
  return {
    name,
    impact,
    async run({ get, indexable }) {
      const response = await get(`${SITE}${path}`)
      const status = wrongStatus(response, 200)
      if (status) return status
      if (heading && !new RegExp(`<h1[^>]*>\\s*${heading}\\s*</h1>`).test(response.body))
        return failed('页面打开了，但没有本站应有的内容（像错误页或空白页）')
      if (!full) return undefined
      const missing = texts.filter((text) => !response.body.includes(text))
      if (missing.length > 0) return failed(`页面里没有应写明的内容：${missing.join('、')}`)
      if (clean && response.body.length <= 5_000) return failed('页面内容太少，像没有读全')
      if (clean && response.body.includes('cloudflareinsights'))
        return failed('页面被加上了 Cloudflare 的统计脚本，与隐私政策写的不一致')
      const mark = await indexable()
      // 放开收录后，只要求网页没有不收录标记；站点地图等文件不作要求
      return wrongRobots(response, indexed ? mark : mark && undefined)
    },
  }
}

export function healthBody(response) {
  try {
    return response.status === 200 ? JSON.parse(response.body) : undefined
  } catch {
    return undefined
  }
}

function health(full) {
  return {
    name: '网站运行状态与版本',
    impact:
      '网站程序状态异常，访客可能打不开页面或用不了导入；版本不一致说明一次发布只完成了一半。',
    async run({ get, indexable }) {
      const response = await get(`${SITE}/api/health`)
      const status = wrongStatus(response, 200)
      if (status) return status
      const body = healthBody(response)
      if (body?.status !== 'ok') return failed('网站的自检没有报告正常')
      if (typeof body.version !== 'string' || body.front?.version !== body.version)
        return failed('网站的两部分程序版本不一致')
      return full && (await indexable()) === false ? wrongRobots(response, false) : undefined
    },
  }
}

/** 本应打不开的地址：不带账号的站，登录与后台一律 404 */
function closed(path) {
  return {
    name: `应当打不开的地址 ${path}`,
    impact: '这个地址本应显示「找不到页面」，现在访客可能看到不该开放的内容或报错。',
    async run({ get, indexable }) {
      const response = await get(`${SITE}${path}`)
      return (
        wrongStatus(response, 404) ??
        ((await indexable()) === false ? wrongRobots(response, false) : undefined)
      )
    },
  }
}

function redirect(url, location, { name, impact }) {
  return {
    name,
    impact,
    async run({ get }) {
      const response = await get(url)
      const status = wrongStatus(response, 301)
      if (status) return status
      return response.headers.location?.[0] === location ? undefined : failed('跳转到了错误的地址')
    },
  }
}

/** www 上直接返回、不跳转的静态文件：一律带且只带一条不收录标记 */
function wwwFile(name, locate, expected = 200) {
  return {
    name: `www 上的${name}`,
    impact: 'www 地址上的文件读取不正常，可能影响页面显示或让搜索引擎收录到重复内容。',
    async run({ get }) {
      const path = await locate(get)
      // 首页没打开时由「首页」那一项报，这里不跟着再报一次
      if (path === undefined) return undefined
      if (path === null) return failed('首页里找不到程序文件的地址')
      const response = await get(`${WWW}${path}`)
      const status = wrongStatus(response, expected)
      if (status) return status
      return robots(response).length === 1 && noindexed(response)
        ? undefined
        : failed('「不让搜索引擎收录」标记缺失或重复')
    },
  }
}

async function programFile(get) {
  const home = await get(`${SITE}/`)
  if (home.status !== 200) return undefined
  return /\/assets\/[A-Za-z0-9_.-]+\.js/.exec(home.body)?.[0] ?? null
}

function scan(path) {
  return {
    name: `拦截扫描请求 ${path}`,
    impact: '访客看不出区别，但探测网站漏洞的请求没有被拦下。',
    async run({ get }) {
      return wrongStatus(await get(`${SITE}${path}`), 403)
    },
  }
}

const SOURCE_FAULTS = new Set(['SOURCE_UNAVAILABLE', 'SOURCE_TIMEOUT'])

/** 按用户名导入一次。接口用错误代码区分本站的问题与对局平台的问题（features/chess/import/import.server.ts） */
function importGames(platform, username, label) {
  return {
    name: `${label} 对局导入`,
    impact: `访客暂时不能按用户名导入 ${label} 对局；粘贴棋谱仍然可以用。`,
    platformName: label,
    async run({ get, importTimeoutMs }) {
      const response = await get(
        `${SITE}/api/chess/import?platform=${platform}&username=${username}`,
        importTimeoutMs,
      )
      if (response.status === 0) return failed(`连不上（${response.error}）`)
      let body
      try {
        body = JSON.parse(response.body)
      } catch {
        return failed(`返回状态码 ${response.status}，内容读不懂`)
      }
      if (response.status === 200)
        return body?.games?.length > 0 ? undefined : failed('导入结果里没有对局')
      const code = /^[A-Z_]{1,40}$/.exec(body?.error?.code)?.[0]
      if (code === 'RATE_LIMITED') {
        // 带等待秒数的是平台要求放慢；不带的是本站按访客限次，说明本机这个网络刚导入得太多
        return typeof body.error.details?.retryAfterSeconds === 'number'
          ? failed(`${label} 要求本站放慢请求`, true)
          : { skipped: `${label} 导入这次没查：本机这个网络的导入次数暂时用满了` }
      }
      if (SOURCE_FAULTS.has(code))
        return failed(
          code === 'SOURCE_TIMEOUT' ? `${label} 响应超时` : `${label} 那边连不上或出错`,
          true,
        )
      return failed(`导入返回状态码 ${response.status}${code ? `（${code}）` : ''}`)
    },
  }
}

/** 页面大标题与源码一致由 patrol.project.test.mjs 核对 */
export const HEADINGS = { '/': 'Free Chess Analyzer', '/chess-review': 'Game Analysis' }

export function checks(mode) {
  const full = mode === 'daily'
  const hourly = [
    page('/', {
      name: '首页',
      impact: '访客打开 pawnhabit.com 看不到正常的网站。',
      heading: HEADINGS['/'],
      full,
      clean: true,
    }),
    page('/chess-review', {
      name: '对局分析页',
      impact: '访客没法分析自己的对局。',
      heading: HEADINGS['/chess-review'],
      full,
      clean: true,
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
  ].map(([path, name, extra]) =>
    page(path, { name, impact: `访客看到的${name}不正常。`, full, ...extra }),
  )
  const files = ['/robots.txt', '/sitemap.xml', '/llms.txt', '/llms-full.txt'].map((path) =>
    page(path, {
      name: `给搜索引擎和 AI 读的文件 ${path}`,
      impact: '访客看不出区别，但搜索引擎或 AI 读不到正确的网站信息。',
      full,
      indexed: false,
    }),
  )
  return [
    ...hourly,
    ...pages,
    ...files,
    ...[
      '/login',
      '/register',
      '/account',
      '/app',
      '/admin',
      '/api/auth/get-session',
      '/no-such-page-486',
    ].map(closed),
    redirect(`http://${HOST}/`, `${SITE}/`, {
      name: 'http 自动转到 https',
      impact: '用 http 打开网站的访客停在不加密的连接上，或打不开。',
    }),
    redirect(`${WWW}/pricing?x=1`, `${SITE}/pricing?x=1`, {
      name: 'www 地址自动转到主域名',
      impact: '输入 www.pawnhabit.com 的访客到不了网站。',
    }),
    wwwFile('程序文件', programFile),
    wwwFile('分享图片', () => '/og/en/index.png'),
    wwwFile('许可声明文件', () => '/licenses/third-party-notices.txt'),
    wwwFile('不存在的文件', () => '/assets/missing.js', 404),
    scan('/.env'),
    scan('/.git/config'),
    scan('/wp-login.php'),
    importGames('chess.com', 'hikaru', 'Chess.com'),
    importGames('lichess', 'DrNykterstein', 'Lichess'),
  ]
}

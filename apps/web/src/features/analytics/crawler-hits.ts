import { type PvuvSite, resolvePlausibleSite } from '@pawnhabit/config/analytics'

/**
 * 服务端爬虫上报（https://api.pvuv.ai/docs/crawler-sync.md ，2026-12-31 核对）：浏览器统计看不到不执行脚本的爬虫，
 * 由前置（front/project.ts）在响应之后把抓取报给 pvuv，由它按爬虫官方 IP 段核验。
 *
 * 站点已配置，前置录入令牌（PVUV_INGEST_TOKEN）后生效；没有令牌时什么都不做。外发的字段要与隐私政策
 * （content/legal 的 privacy，各语言）一致，增减时一起改。做法见 docs/analytics.md §8「服务端爬虫上报」。
 *
 * 模块要保持轻量，每个页面都会加载它；页面清单与站点在构建时算好（front/config.project.ts）。
 * {@link reportedPage} 也给浏览器的页面统计用（pvuv-only.ts）。
 */
const API_ORIGIN = 'https://api.pvuv.ai'

/** 文档列出的爬虫，忽略大小写 */
const CRAWLERS =
  /chatgpt-user|oai-searchbot|gptbot|perplexity-user|perplexitybot|claude-user|claude-searchbot|claudebot|bingbot|googlebot|applebot|duckduckbot|duckassistbot|yandexbot|meta-externalagent|bytespider/i
/** 文档示例的超时；只占后台时间 */
const TIMEOUT_MS = 3_000

/** 一个公开页面的真实地址（features/seo/public-pages.project.ts） */
export interface PublicPage {
  readonly path: string
  /** 开头多少个字符不分大小写：路由名不分，内容名（`/legal/` 后面那段）区分，写错大小写是 404 */
  readonly caseless: number
}

export interface CrawlerReport {
  /** 没有配置 PVUV_SITE / PVUV_SITES 时为 null */
  readonly site: PvuvSite | null
  readonly pages: readonly PublicPage[]
}

/**
 * 上报用的路径：只认构建时已知的真实页面，其余（没发布的地址、接口、分享链接、密钥文件、扫描探测）返回 null，
 * 所以令牌、密钥与访客编的地址都不会外发。参数一律不带：里面可能有棋手用户名。
 * 只有真能打开的写法才算同一页（test/accountless/run.mjs 逐个实测）：页面地址带末尾斜杠会先跳走或是 404，不算；
 * /robots.txt/ 这类文件地址带斜杠照样打开，算。
 */
export function reportedPage(pathname: string, pages: readonly PublicPage[]): string | null {
  const path = pathname
    .replace(/(\.[^/]+)\/$/, '$1')
    .replace(/%[0-9a-f]{2}/gi, (code) => code.toUpperCase())
  const page = pages.find(
    (known) =>
      known.path.slice(0, known.caseless).toLowerCase() ===
        path.slice(0, known.caseless).toLowerCase() &&
      known.path.slice(known.caseless) === path.slice(known.caseless),
  )
  return page?.path ?? null
}

/** 失败不重试也不记日志：这是附加统计，爬虫集中抓取时会刷屏 */
export function reportCrawlerHit(
  request: Request,
  status: number,
  { site, pages }: CrawlerReport,
  token: string | undefined,
  waitUntil: (pending: Promise<unknown>) => void,
): void {
  if (!token?.trim() || !site || !['GET', 'HEAD'].includes(request.method)) return
  const ua = request.headers.get('user-agent') ?? ''
  if (!CRAWLERS.test(ua)) return
  const { hostname, pathname } = new URL(request.url)
  const path = reportedPage(pathname, pages)
  const siteId = resolvePlausibleSite(site.sites, site.fallback, hostname)
  if (!path || !siteId) return
  // Cloudflare 附在请求上的网络信息
  const { cf } = request as { cf?: { asn?: number; asOrganization?: string } }
  const hit = {
    ua,
    path,
    status,
    ts: Date.now(),
    ip: request.headers.get('cf-connecting-ip') ?? undefined,
    asn: cf?.asn,
    as_org: cf?.asOrganization,
  }
  waitUntil(
    fetch(`${API_ORIGIN}/v1/sites/${encodeURIComponent(siteId)}/crawler_hits`, {
      method: 'POST',
      // 不跟随跳转：请求里有令牌与爬虫的 IP，不能转给别的地址
      redirect: 'manual',
      headers: { authorization: `Bearer ${token.trim()}`, 'content-type': 'application/json' },
      body: JSON.stringify({ hits: [hit] }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).then(
      (response) => response.body?.cancel(),
      () => {},
    ),
  )
}

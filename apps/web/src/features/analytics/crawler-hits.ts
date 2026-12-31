import { type PvuvSite, resolvePlausibleSite } from '@pawnhabit/config/analytics'

/**
 * 服务端爬虫上报（https://api.pvuv.ai/docs/crawler-sync.md ，2026-12-31 核对）：浏览器统计看不到不执行脚本的爬虫，
 * 由前置（front/project.ts）在响应之后把抓取报给 pvuv，由它按爬虫官方 IP 段核验。
 *
 * 现在没有开启：没有令牌或没有配置站点时什么都不做。开启前提：隐私政策（content/legal 的 privacy，各语言）
 * 要在同一次发布里说明把爬虫的 IP、浏览器标识与访问地址发给 pvuv。做法见 docs/analytics.md §8「服务端爬虫上报」。
 *
 * 模块要保持轻量，每个页面都会加载它；页面清单与站点在构建时算好（front/config.project.ts）。
 */
const API_ORIGIN = 'https://api.pvuv.ai'

/** 文档列出的爬虫，忽略大小写 */
const CRAWLERS =
  /chatgpt-user|oai-searchbot|gptbot|perplexity-user|perplexitybot|claude-user|claude-searchbot|claudebot|bingbot|googlebot|applebot|duckduckbot|duckassistbot|yandexbot|meta-externalagent|bytespider/i
/** 文档示例的超时；只占后台时间 */
const TIMEOUT_MS = 3_000

export interface CrawlerReport {
  /** 没有配置 PVUV_SITE / PVUV_SITES 时为 null */
  readonly site: PvuvSite | null
  /** 可以上报的公开页面，写法与路由相同（`$slug` 匹配一段） */
  readonly pages: readonly string[]
}

/**
 * 上报用的路径：只认登记过的公开页面，其余（接口、分享链接、密钥文件、扫描探测、带编码的写法）返回 null，
 * 所以令牌与密钥不会外发。参数一律不带：里面可能有棋手用户名。
 */
export function reportedPage(pathname: string, pages: readonly string[]): string | null {
  const path = pathname.toLowerCase().replace(/(?<=.)\/$/, '')
  const parts = path.split('/')
  const known = pages.some((page) => {
    const route = page.split('/')
    return (
      route.length === parts.length &&
      route.every((part, index) =>
        part.startsWith('$') ? /^[a-z0-9-]{1,64}$/.test(parts[index] ?? '') : part === parts[index],
      )
    )
  })
  return known ? path : null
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
      headers: { authorization: `Bearer ${token.trim()}`, 'content-type': 'application/json' },
      body: JSON.stringify({ hits: [hit] }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).then(
      (response) => response.body?.cancel(),
      () => {},
    ),
  )
}

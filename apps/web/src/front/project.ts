// 项目自有：模板只创建本文件，之后不再修改。前置 Worker（front/index.ts）是全站唯一的公开入口，两个钩子都在这里执行。
// 只引用轻量模块：这里的代码会让每个页面的冷启动变慢，大小与启动耗时有上限。
import { reportCrawlerHit } from '../features/analytics/crawler-hits.ts'
import type { ProjectFrontConfig } from './config.project.ts'
import type { FinalResponseContext, FrontEnv, ProjectGateResult } from './contract.ts'
import { withResponseHeaders } from './response.ts'

/** 项目钩子需要的密钥在这里声明，例如 `FrontEnv & { CRAWLER_REPORT_KEY?: string }`。站点标识、语言等公开配置写在 config.project.ts。 */
export type ProjectFrontEnv = FrontEnv & {
  /**
   * pvuv 爬虫上报的只写令牌（features/analytics/crawler-hits.ts）；没有时不上报。
   * 名称不写进 wrangler.front.jsonc 的 secrets.required：登记了却没录入，发布会在部署前停下。
   */
  PVUV_INGEST_TOKEN?: string
}

/** 是不是主域的 www */
const isWww = (request: Request, origin: string | null) =>
  origin !== null && new URL(request.url).hostname === `www.${new URL(origin).hostname}`

/**
 * 早于静态页生效的规则，例如 www 跳转、按域名选预渲染目录、非本站语言前缀返回 404。返回值：
 *   - Response：直接作为响应返回，不再查静态文件与主 Worker；
 *   - Request：只用于查找静态文件的改写请求（例如把 /about 改为 /sites/b/about），未命中时转给主 Worker 的仍是原始请求；
 *   - undefined：不处理。
 * 静态目录（server/static-files.ts）里的文件由静态层直接返回，不经过这里。
 * 公开配置在第三个参数（./config.project.ts）。
 */
export function gateProjectRequest(
  request: Request,
  _env: ProjectFrontEnv,
  { origin }: ProjectFrontConfig,
): ProjectGateResult {
  if (!isWww(request, origin)) return undefined
  // www 一律 301 到主域：http 与 https 都一步到位，路径与参数不变
  const { pathname, search } = new URL(request.url)
  return Response.redirect(`${origin}${pathname}${search}`, 301)
}

/**
 * 经过前置的每个响应（预渲染页、闸门、主 Worker）返回前调用一次，WebSocket 除外；能读到最终状态码，适合爬虫上报与整站 noindex。
 * 改响应头用 `withResponseHeaders(response, { 'x-robots-tag': 'noindex' })`（./response.ts），不要自己重建响应。
 * 例外：静态目录（server/static-files.ts）里存在的文件由静态层直接返回，不到这里；它们的响应头写在 public/_headers，
 * 每个静态目录都写着 X-Robots-Tag，其中 `noindex, nofollow` 的随整站开关，放开时构建会去掉；不要写进 `/*`，同名头会重复。
 * 请求体可能已转给主 Worker，不能再读。抛错时只记录事件名与错误类型，并返回原响应。
 * 钩子里需要更多定位信息的，自己记录固定文字，不要把异常正文写进日志。
 */
export function finalizeResponse(
  request: Request,
  response: Response,
  { env, config, waitUntil }: FinalResponseContext<ProjectFrontEnv>,
): Response {
  reportCrawlerHit(request, response.status, config.crawlers, env.PVUV_INGEST_TOKEN, waitUntil)
  // www 上不过闸门的静态文件（许可文件、缺失的文件）直接返回，一律不收录，不随整站开关；由静态层返回的见 public/_headers
  return config.indexable && !isWww(request, config.origin)
    ? response
    : withResponseHeaders(response, { 'x-robots-tag': 'noindex, nofollow' })
}

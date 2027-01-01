// 项目自有：模板只创建本文件，之后不再修改。项目钩子（./project.ts）要用的公开配置写在这里。
import { pvuvSite } from '@pawnhabit/config/analytics'
import { localePath } from '../features/i18n/locale-url.ts'
import { isPrerenderedPath, routePath } from '../features/marketing/prerender.ts'
import { publicPricing } from '../features/marketing/public-pricing.ts'
import { SITE_INDEXABLE } from '../features/seo/indexing.project.ts'
import { PUBLIC_ROUTES } from '../server/accountless-routes.project.ts'
import type { FrontConfigSource } from './config-source.ts'

/**
 * 前置的部署配置不写 vars，钩子因此读不到站点标识、语言清单这类公开配置。`pnpm build` 打包前置时运行本函数，
 * 把返回值写进前置的代码，钩子从参数里取：`gateProjectRequest(request, env, config)`、`finalizeResponse(…, { config })`。
 * 参数：`vars` 是主 Worker 在所选环境（预发、正式）的公开变量，`config` 是模板配置，
 * `prerendered` 是本次构建预渲染出的页面地址。例如：
 *
 *   return {
 *     pvuv: pvuvSite(config.features.analytics, vars), // '@pawnhabit/config/analytics'
 *     locales: config.i18n.locales,
 *   }
 *
 * 返回值要能写成 JSON，只放公开内容：密钥不在 `vars` 里，照旧声明在 ProjectFrontEnv、录入前置的密钥。
 * 本文件只在构建时运行，引用的代码不进前置，可以正常使用 `@pawnhabit/config`。
 */
export function projectFrontConfig({ vars, config, prerendered }: FrontConfigSource) {
  return {
    indexable: SITE_INDEXABLE,
    /** 主域，取自主 Worker 的 APP_URL；www 跳到这里 */
    origin: vars.APP_URL ? new URL(vars.APP_URL).origin : null,
    crawlers: {
      // 只在服务端上报，与页面统计的开关（features.analytics）无关：关掉页面统计，爬虫上报照旧
      site: pvuvSite('plausible', vars),
      pages: crawledPages(config, prerendered),
    },
  }
}

/**
 * 可以上报爬虫抓取的真实地址：预渲染出的公开页（法律页、更新日志，以及开启后的博客、文档、指南的每一篇），
 * 加上由服务端输出、地址固定的公开页。关闭的功能没有预渲染页，自然不在里面。接口与 IndexNow 密钥的地址不报。
 */
function crawledPages(config: FrontConfigSource['config'], prerendered: readonly string[]) {
  const { enabled, locales, defaultLocale } = config.i18n
  // 没开多语言时只有不带前缀的地址，带前缀的照旧 404
  const served = enabled ? locales : [defaultLocale]
  const routes = PUBLIC_ROUTES.map((route) => route.split('/'))
  const isPublic = (path: string) => {
    const parts = routePath(path, enabled ? locales : []).split('/')
    return routes.some(
      (route) =>
        route.length === parts.length &&
        route.every((part, index) => part.startsWith('$') || part === parts[index]),
    )
  }
  const dynamic = PUBLIC_ROUTES.filter(
    (path) =>
      !path.startsWith('/api/') &&
      path !== '/indexnow.txt' &&
      !path.includes('$') &&
      !isPrerenderedPath(path, locales, config) &&
      (path !== '/pricing' || publicPricing(config) !== null),
  ).flatMap((path) => served.map((locale) => localePath(path, locale, defaultLocale)))
  return [...prerendered.filter(isPublic), ...dynamic].map((path) => encodeURI(path).toLowerCase())
}

export type ProjectFrontConfig = ReturnType<typeof projectFrontConfig>

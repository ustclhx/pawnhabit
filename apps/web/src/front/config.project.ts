// 项目自有：模板只创建本文件，之后不再修改。项目钩子（./project.ts）要用的公开配置写在这里。
import { pvuvSite } from '@pawnhabit/config/analytics'
import { localePath } from '../features/i18n/locale-url.ts'
import { SITE_INDEXABLE } from '../features/seo/indexing.project.ts'
import { PUBLIC_ROUTES } from '../server/accountless-routes.project.ts'
import type { FrontConfigSource } from './config-source.ts'

/** 访客与应用商店、授权页常直接输入的短地址，跳到现有的法律页 */
const SHORT_PATHS = {
  '/privacy': '/legal/privacy',
  '/terms': '/legal/terms',
  '/refund': '/legal/refund',
} as const

/**
 * 前置的部署配置不写 vars，钩子因此读不到站点标识、语言清单这类公开配置。`pnpm build` 打包前置时运行本函数，
 * 把返回值写进前置的代码，钩子从参数里取：`gateProjectRequest(request, env, config)`、`finalizeResponse(…, { config })`。
 * 参数：`vars` 是主 Worker 在所选环境（预发、正式）的公开变量，`config` 是模板配置。例如：
 *
 *   return {
 *     pvuv: pvuvSite(config.features.analytics, vars), // '@pawnhabit/config/analytics'
 *     locales: config.i18n.locales,
 *   }
 *
 * 返回值要能写成 JSON，只放公开内容：密钥不在 `vars` 里，照旧声明在 ProjectFrontEnv、录入前置的密钥。
 * 本文件只在构建时运行，引用的代码不进前置，可以正常使用 `@pawnhabit/config`。
 */
export function projectFrontConfig({ vars, config }: FrontConfigSource) {
  const { enabled, locales, defaultLocale } = config.i18n
  // 没开多语言时只有不带前缀的地址，带前缀的照旧 404
  const served = enabled ? locales : [defaultLocale]
  const localized = (path: string) =>
    served.map((locale) => localePath(path, locale, defaultLocale))
  const redirects = Object.fromEntries(
    Object.entries(SHORT_PATHS).flatMap(([from, to]) => {
      const targets = localized(to)
      return localized(from).map((path, index) => [path.toLowerCase(), targets[index] ?? to])
    }),
  )
  return {
    indexable: SITE_INDEXABLE,
    /** 主域，取自主 Worker 的 APP_URL；www 跳到这里 */
    origin: vars.APP_URL ? new URL(vars.APP_URL).origin : null,
    redirects,
    crawlers: {
      // 只在服务端上报，不看页面统计的开关（features.analytics）：开了它才会往页面里加脚本
      site: pvuvSite('plausible', vars),
      // 只报这些公开页面；接口与 IndexNow 密钥的地址不报
      pages: [
        ...PUBLIC_ROUTES.filter((path) => !path.startsWith('/api/') && path !== '/indexnow.txt')
          .flatMap(localized)
          .map((path) => path.toLowerCase()),
        ...Object.keys(redirects),
      ],
    },
  }
}

export type ProjectFrontConfig = ReturnType<typeof projectFrontConfig>

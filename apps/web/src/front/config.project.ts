// 项目自有：模板只创建本文件，之后不再修改。项目钩子（./project.ts）要用的公开配置写在这里。
import { pvuvSite } from '@pawnhabit/config/analytics'
import { SITE_INDEXABLE } from '../features/seo/indexing.project.ts'
import { publicPages } from '../features/seo/public-pages.project.ts'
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
      pages: publicPages(config, prerendered),
    },
  }
}

export type ProjectFrontConfig = ReturnType<typeof projectFrontConfig>

import type { TemplateConfig } from '@pawnhabit/config'
import { PUBLIC_ROUTES } from '../../server/accountless-routes.project.ts'
import { localePath } from '../i18n/locale-url.ts'
import { isPrerenderedPath, routePath } from '../marketing/prerender.ts'
import { publicPricing } from '../marketing/public-pricing.ts'

/**
 * 可以向外部统计报出地址的真实公开页：预渲染出的公开页（法律页、更新日志，以及开启后的博客、文档、指南的每一篇），
 * 加上由服务端输出、地址固定的公开页。关闭的功能没有预渲染页，自然不在里面。接口与 IndexNow 密钥的地址不报。
 * 前置的爬虫上报与浏览器的页面统计共用：前置用构建产物里的预渲染页，浏览器用构建前按内容目录列出的（scripts/public-pages.ts），
 * 打包前置时核对两份一致。只在构建时运行。
 */
export function publicPages(config: TemplateConfig, prerendered: readonly string[]): string[] {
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

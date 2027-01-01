import { existsSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { TemplateConfig } from '@pawnhabit/config'
import type { PublicPage } from '../src/features/analytics/crawler-hits.ts'
import { localePath } from '../src/features/i18n/locale-url.ts'
import { isPrerenderedPath } from '../src/features/marketing/prerender.ts'
import { publicPages } from '../src/features/seo/public-pages.project.ts'
import { PUBLIC_ROUTES } from '../src/server/accountless-routes.project.ts'

const content = fileURLToPath(new URL('../content/', import.meta.url))

/**
 * 浏览器统计用的公开页面清单（`__PUBLIC_PAGES__`）：打浏览器包时还没有预渲染产物，按内容目录的文件名列出会预渲染的页。
 * 与前置的清单同用 publicPages；漏列、多列由 {@link assertPublicPages} 在打包前置时拦下。
 */
export function browserPublicPages(config: TemplateConfig): PublicPage[] {
  const { enabled, locales, defaultLocale } = config.i18n
  const { blog, docs, guides } = config.features
  const closed = Object.entries({ blog, docs, guides }).flatMap(([name, on]) => (on ? [] : [name]))
  const paths = PUBLIC_ROUTES.flatMap((route) => {
    const [, area = '', slug, ...rest] = route.split('/')
    if (closed.includes(area)) return []
    if (!route.includes('$')) return [route]
    if (slug !== '$slug' || rest.length || !existsSync(`${content}${area}`)) return []
    const files = readdirSync(`${content}${area}`, { recursive: true }).map(String)
    return files
      .filter((file) => file.endsWith('.mdx'))
      .map((file) => `/${area}/${file.replaceAll('\\', '/').split('/').slice(1).join('/')}`)
      .map((file) => file.slice(0, -'.mdx'.length))
  }).filter((path) => isPrerenderedPath(path, locales, config))
  const served = enabled ? locales : [defaultLocale]
  const pages = [...new Set(paths)].flatMap((path) =>
    served.map((locale) => localePath(path, locale, defaultLocale)),
  )
  return publicPages(config, pages).sort((a, b) => (a.path < b.path ? -1 : 1))
}

/** 两份清单不一致就停下：少一页会被记成 /404，多一页会把不存在的地址报出去 */
export function assertPublicPages(config: TemplateConfig, built: readonly PublicPage[]) {
  if (config.features.analytics !== 'pvuv') return
  const browser = browserPublicPages(config)
  const missing = (from: readonly PublicPage[], other: readonly PublicPage[]) =>
    from.filter(({ path }) => !other.some((page) => page.path === path)).map(({ path }) => path)
  const difference = [
    ...missing(built, browser).map((path) => `缺 ${path}`),
    ...missing(browser, built).map((path) => `多 ${path}`),
  ]
  if (difference.length)
    throw new Error(
      `浏览器统计的公开页面清单与预渲染产物不一致：${difference.join('、')}。` +
        '在 apps/web/scripts/public-pages.ts 的 browserPublicPages 里补上这类页面的列法。',
    )
}

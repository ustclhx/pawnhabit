import { createFileRoute, redirect } from '@tanstack/react-router'
import { HOME_FAQ } from '../features/chess/home-guide.ts'
import { HomePage } from '../features/chess/home-page.tsx'
import { originFromMatches, pageHead, staticPage } from '../features/seo/metadata.ts'
import { faqData, organizationData, websiteData } from '../features/seo/structured-data.ts'
import { getLocale } from '../paraglide/runtime.js'
import { templateConfig } from '../server/template-config.ts'

// 首页：全部是静态文案，构建期预渲染，不依赖数据库；棋盘是静态图，不加载走子组件和引擎
export const Route = createFileRoute('/')({
  beforeLoad: () => {
    if (!templateConfig.marketing.enabled) throw redirect({ to: '/app' })
  },
  head: ({ matches }) =>
    templateConfig.marketing.enabled
      ? pageHead(staticPage('/', getLocale()), originFromMatches(matches), [
          organizationData(originFromMatches(matches)),
          websiteData(originFromMatches(matches)),
          faqData(HOME_FAQ),
        ])
      : {},
  component: HomePage,
})

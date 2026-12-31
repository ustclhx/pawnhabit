import { themeInitScript } from '@pawnhabit/ui'
import {
  createRootRoute,
  type ErrorComponentProps,
  Outlet,
  useRouterState,
} from '@tanstack/react-router'
import { RootError, RootNotFound } from '../features/app-shell/root-fallbacks.project.tsx'
import { SiteBannersLoader } from '../features/app-shell/site-banners-loader.tsx'
import { getDocumentLang } from '../features/i18n/document-lang.isomorphic.ts'
import { privateMeta } from '../features/seo/metadata.ts'
import { getSeoOrigin } from '../features/seo/origin.functions.ts'
import { getHtmlAttributes } from '../features/theme/html-attributes.isomorphic.ts'
import { RootDocument } from '../features/theme/root-document.tsx'
import { SiteSettings } from '../features/theme/site-settings.tsx'
import { templateConfig } from '../server/template-config.ts'
import appCss from '../styles/app.css?url'

export const Route = createRootRoute({
  beforeLoad: ({ location }) => ({
    htmlAttributes: getHtmlAttributes(location.pathname),
    documentLang: getDocumentLang(location.pathname),
  }),
  loader: async () => {
    // 本站不接统计。根布局不读公告、不读会话，只读站点地址：公告与代登录提示由横幅在水合后自己读取
    // （site-banners-loader.tsx），打开页面时服务端不为它们查库。
    // 根加载数据会进入公开页的 HTML，这里不放任何会话相关的内容。
    return { appUrl: await getSeoOrigin() }
  },
  staleTime: Infinity,
  head: ({ matches }) => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'PawnHabit' },
      ...privateMeta(matches.at(-1)?.pathname ?? '/'),
    ],
    // 全局样式（Tailwind + @pawnhabit/ui 主题），SSR 输出的 <head> 中直接引用，避免首屏无样式闪烁
    links: [
      { rel: 'stylesheet', href: appCss },
      { rel: 'icon', href: '/favicon.ico', sizes: 'any' },
    ],
    // 首屏前按偏好（未设置时跟随系统）给 <html> 设置 dark 类：<head> 内同步执行，避免刷新时先浅后深的闪烁
    scripts: [{ children: themeInitScript() }],
  }),
  component: RootComponent,
  // 404 与错误界面由项目自有的 root-fallbacks.project.tsx 提供，template-sync 更新本文件时不替换项目组件
  notFoundComponent: RootNotFound,
  errorComponent: RootErrorComponent,
})

/**
 * 根路由自身出错时（beforeLoad / loader / 渲染）会替换整个 RootComponent，这里补上 HTML 外壳，
 * 仍显示带站点导航的错误界面而不是框架默认错误页（public-site-availability）。
 */
function RootErrorComponent({ error }: ErrorComponentProps) {
  const context = useRouterState({
    select: (state) =>
      state.matches[0]?.context as
        | { htmlAttributes?: Record<string, string>; documentLang?: string }
        | undefined,
  })
  return (
    <RootDocument htmlAttributes={context?.htmlAttributes ?? {}} lang={context?.documentLang}>
      <RootError error={error} />
    </RootDocument>
  )
}

function RootComponent() {
  const { htmlAttributes, documentLang } = Route.useRouteContext()
  // 后台侧栏、认证页脚与工作台侧边栏布局自带控件，路由也可用 staticData.floatingControls = false 声明不需要
  const inlineControlsRoute = useRouterState({
    select: (state) =>
      state.matches.some(
        (match) =>
          match.routeId.startsWith('/(auth)/') ||
          match.staticData.floatingControls === false ||
          // 只在工作台壳实际渲染时；空间不存在或出错时显示页末设置行
          (templateConfig.ui.appLayout === 'sidebar' &&
            match.routeId === '/app/$slug' &&
            match.status !== 'notFound' &&
            match.status !== 'error'),
      ),
  })
  const adminPage = useRouterState({
    select: (state) => /^\/admin(\/|$)/.test(state.location.pathname),
  })
  return (
    <RootDocument htmlAttributes={htmlAttributes} lang={documentLang}>
      {/* 后台页面不定时读取公告。不带账号的站没有公告与代登录，不挂横幅，也就不请求它们的接口 */}
      {templateConfig.auth.enabled && <SiteBannersLoader poll={!adminPage} />}
      <Outlet />
      {/* 主题切换：桌面在页头最右，手机在页脚；没有站点页头页脚的页面放在末尾 */}
      {!inlineControlsRoute && !adminPage && (
        <SiteSettings className="border-t p-4 print:hidden [body:has([data-site-footer])_&]:hidden" />
      )}
    </RootDocument>
  )
}

import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'

// 把 createIsomorphicFn 换成可切换两端的实现：head 的脚本在服务端与浏览器端必须逐条一致，
// 一端多出或少掉一条，其后的脚本整体错位，水合报 React #418、正文重新渲染。
const state = vi.hoisted(() => ({ side: 'server' as 'server' | 'client' }))
vi.mock('@tanstack/react-start', async (original) => ({
  ...(await original<typeof import('@tanstack/react-start')>()),
  createIsomorphicFn: () => {
    type Impl = (...args: unknown[]) => unknown
    const impl: { server?: Impl; client?: Impl } = {}
    const fn = Object.assign((...args: unknown[]) => impl[state.side]?.(...args), {
      server: (f: Impl) => {
        impl.server = f
        return fn
      },
      client: (f: Impl) => {
        impl.client = f
        return fn
      },
    })
    return fn
  },
}))
// 本站只接 pvuv。模板的其他统计配置（Plausible 站点、Cloudflare 令牌、Clarity 项目）全部填上，根布局也不能输出它们的脚本
vi.mock('../../server/template-config.ts', async (original) => {
  const { templateConfig } = await original<typeof import('../../server/template-config.ts')>()
  return {
    templateConfig: {
      ...templateConfig,
      features: { ...templateConfig.features, analytics: true },
      analytics: {
        ...templateConfig.analytics,
        cloudflareToken: 'guard-token',
        clarityProjectId: 'guard-project',
      },
    },
  }
})
vi.mock('../seo/origin.functions.ts', () => ({ getSeoOrigin: vi.fn(), getAnalyticsSites: vi.fn() }))
vi.mock('../../server/request-path.server.ts', () => ({
  requestedPath: () => undefined,
  requestedSearch: () => '',
}))

import { baseLocale, locales, overwriteGetLocale } from '../../paraglide/runtime.js'
import { Route } from '../../routes/__root.tsx'

type Head = NonNullable<typeof Route.options.head>
async function headScripts(side: 'server' | 'client', pathname: string) {
  state.side = side
  if (side === 'client')
    vi.stubGlobal('window', { location: new URL(pathname, 'https://acme.example') })
  try {
    const result = await (Route.options.head as Head)({
      matches: [{ pathname }],
      loaderData: {
        appUrl: 'https://acme.example',
        plausible: { domain: 'acme', scriptUrl: 'https://plausible.example/js/script.js' },
        pvuv: { fallback: 'p1', sites: {} },
      },
    } as unknown as Parameters<Head>[0])
    return (result?.scripts ?? []).map((script) => JSON.stringify(script ?? null))
  } finally {
    state.side = 'server'
    vi.unstubAllGlobals()
  }
}

it('配了其他统计的参数，根布局各语言、两端仍只输出主题脚本与公开页的 pvuv 配置', async () => {
  try {
    for (const locale of locales) {
      overwriteGetLocale(() => locale)
      for (const pathname of [
        '/',
        '/pricing',
        '/chess-review',
        '/s/sample/T',
        '/app/personal/chat',
        '/admin/users',
      ]) {
        const scripts = await headScripts('server', pathname)
        const open = !/^\/(?:s|app|admin)\//.test(pathname)
        expect(scripts, `${locale} ${pathname}`).toHaveLength(open ? 2 : 1)
        expect(scripts[0]).toMatch(/"children":"[^"]/)
        expect(scripts[0]).not.toMatch(/https?:|"src"/)
        // 只是不执行的配置，脚本由浏览器空闲时插入
        if (open) expect(scripts[1]).toMatch(/"type":"application\/json","id":"pawnhabit-pvuv"/)
        expect(scripts.join()).not.toMatch(/"src"|plausible|guard-token|guard-project/)
        expect(await headScripts('client', pathname), `${locale} ${pathname}`).toEqual(scripts)
      }
    }
  } finally {
    overwriteGetLocale(() => baseLocale)
  }
  const source = readFileSync(new URL('../../routes/__root.tsx', import.meta.url), 'utf8')
  // 其余统计（漏斗、首触 Cookie、Clarity）都挂在 ProductAnalytics 与 analyticsHeadScripts 上
  expect(source).not.toMatch(/ProductAnalytics|analyticsHeadScripts/)
})

import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'

// 本站不接任何统计。模板的统计配置（站点编号、Cloudflare 令牌）全部填上，根布局也不能输出外发脚本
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
vi.mock('../seo/origin.functions.ts', () => ({ getSeoOrigin: vi.fn() }))

import { Route } from '../../routes/__root.tsx'

it('配了统计参数，根布局仍只输出一条主题脚本，不加载统计模块', async () => {
  type Head = NonNullable<typeof Route.options.head>
  const head = Route.options.head as Head
  for (const pathname of ['/', '/pricing', '/chess-review', '/app/personal/chat']) {
    const result = await head({
      matches: [{ pathname }],
      loaderData: {
        appUrl: 'https://acme.example',
        plausible: { domain: 'acme', scriptUrl: 'https://plausible.example/js/script.js' },
        pvuv: { fallback: 'p1', sites: {} },
      },
    } as unknown as Parameters<Head>[0])
    const scripts = result?.scripts ?? []
    expect(scripts, pathname).toHaveLength(1)
    expect(JSON.stringify(scripts)).not.toMatch(/https?:|"src"/)
  }
  const source = readFileSync(new URL('../../routes/__root.tsx', import.meta.url), 'utf8')
  expect(source).not.toMatch(/features\/analytics/)
})

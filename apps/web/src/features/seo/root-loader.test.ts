import { describe, expect, it, vi } from 'vitest'

// server function 直接执行 handler；真实的会话与设置读取链路保留，只让 runtime 的 db / auth 抛错
vi.mock('@tanstack/react-start', async (original) => {
  const actual = await original<typeof import('@tanstack/react-start')>()
  const createServerFn = () => {
    const builder = {
      middleware: () => builder,
      inputValidator: () => builder,
      validator: () => builder,
      handler: (handle: (options: unknown) => unknown) => (options?: unknown) =>
        handle(options ?? {}),
    }
    return builder
  }
  return { ...actual, createServerFn }
})
vi.mock('@tanstack/react-start/server', async (original) => ({
  ...(await original<typeof import('@tanstack/react-start/server')>()),
  getRequest: () => new Request('https://example.test/blog', { headers: { cookie: 'session=x' } }),
}))
vi.mock('@pawnhabit/shared/log', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const vars: Record<string, string> = { APP_URL: 'https://example.test' }
const failing = () => {
  throw new Error('connect ECONNREFUSED')
}
vi.mock('../../server/runtime.ts', async (original) => ({
  ...(await original<typeof import('../../server/runtime.ts')>()),
  getWebRuntime: () => ({
    config: vars,
    get db() {
      return failing()
    },
    get auth() {
      return failing()
    },
    cache: { get: failing, put: failing, delete: failing },
  }),
}))

import { Route } from '../../routes/__root.tsx'

const load = () =>
  (
    Route.options.loader as unknown as (context: {
      location: { pathname: string }
    }) => Promise<Record<string, unknown>>
  )({ location: { pathname: '/blog' } })

describe('根 loader 在数据库与认证故障时降级（public-site-availability）', () => {
  it('runtime 的 db / auth 抛错时仍 resolve：本站不读公告与会话', async () => {
    await expect(load()).resolves.toMatchObject({
      appUrl: 'https://example.test',
    })
  })

  it('loader 只返回站点地址与公开的 pvuv 站点，没有其他统计与会话相关内容', async () => {
    expect(await load()).toEqual({ appUrl: 'https://example.test', pvuv: null })
    vars.PVUV_SITES = 'example.test=site_own'
    vars.PLAUSIBLE_DOMAIN = 'acme'
    vars.PLAUSIBLE_HOST = 'https://plausible.example'
    expect(await load()).toEqual({
      appUrl: 'https://example.test',
      pvuv: { fallback: '', sites: { 'example.test': 'site_own' } },
    })
  })
})

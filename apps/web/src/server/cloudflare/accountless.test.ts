import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { publicReadFunctionId } from '../../../scripts/public-read-function-ids.ts'
import { ACCOUNTLESS_READ_FUNCTIONS, PUBLIC_READ_FUNCTIONS } from '../public-read-functions.ts'

const mocks = vi.hoisted(() => ({ start: vi.fn(), admin: vi.fn() }))
vi.mock('@tanstack/react-start/server', async (original) => ({
  ...(await original<typeof import('@tanstack/react-start/server')>()),
  createStartHandler: () => mocks.start,
}))
vi.mock('@pawnhabit/platform/cloudflare', () => ({
  createCloudflareRequestMetadata: () => ({ requestId: 'entry-request', clientIp: null }),
  createCloudflareBackgroundTasks: () => ({ waitUntil: vi.fn() }),
  createCloudflareRateLimiter: () => ({ limit: vi.fn() }),
  createCloudflareTurnQueues: () => vi.fn(),
}))
vi.mock('./sentry.ts', async (original) => ({
  ...(await original<typeof import('./sentry.ts')>()),
  instrumentWeb: (handler: unknown) => handler,
}))
vi.mock('../template-config.ts', async (original) => {
  const { templateConfig } = await original<typeof import('../template-config.ts')>()
  return {
    templateConfig: { ...templateConfig, auth: { ...templateConfig.auth, enabled: false } },
  }
})

import worker from '../../server.ts'
import { CLOSED_ROUTES, PUBLIC_ROUTES } from '../accountless-routes.project.ts'
import { getWebRuntime } from '../runtime.ts'

vi.setConfig({ testTimeout: 20_000 })

const fn = () => undefined
const KEY = '0123456789abcdef0123456789abcdef'
/** 只有不带账号的站真正有的绑定与变量：没有数据库、KV、队列、R2 和登录密钥 */
const env = {
  RATE_LIMITER: { idFromName: fn, idFromString: fn, get: fn },
  APP_URL: 'https://example.test',
}
const call = (path: string, init?: RequestInit, extra: object = {}) =>
  worker.fetch(
    new Request(`https://example.test${path}`, init) as Parameters<typeof worker.fetch>[0],
    { ...env, ...extra } as unknown as Cloudflare.Env,
    {} as ExecutionContext,
  )
/** 交给框架的地址；没有交给框架为 null */
const routed = () => {
  const request = mocks.start.mock.calls[0]?.[0] as Request | undefined
  return request ? new URL(request.url).pathname : null
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(fn)
  mocks.start.mockImplementation(async () => new Response('page'))
})
afterEach(() => {
  vi.restoreAllMocks()
  mocks.start.mockReset()
})

describe('路由归类', () => {
  const FILE = 'apps/web/src/server/accountless-routes.project.ts'

  it('每条路由都在开放或关闭清单里，且只在一份里', () => {
    // 只读生成的路由表文字：不加载各页面的代码
    const table = readFileSync(new URL('../../routeTree.gen.ts', import.meta.url), 'utf8').match(
      /interface FileRoutesByFullPath \{([^}]+)\}/,
    )?.[1]
    const routes = [...(table ?? '').matchAll(/^ {2}'([^']+)':/gm)].map(([, path = '']) =>
      path.replace(/(.)\/$/, '$1'),
    )
    expect(routes).toContain('/api/chess/import')
    expect(routes.length).toBeGreaterThan(50)

    const closed = (route: string) =>
      CLOSED_ROUTES.some((prefix) => route === prefix || route.startsWith(`${prefix}/`))
    // 没有自己处理函数的中间层（如 /api/chess）不会出现在路由表里
    const problems = [...new Set(routes)].flatMap((route) => {
      const listed = [PUBLIC_ROUTES.includes(route), closed(route)].filter(Boolean).length
      if (listed === 1) return []
      return [
        listed
          ? `${route} 同时写在开放和关闭两份清单里：在 ${FILE} 里只留一处`
          : `${route} 还没有归类，不带账号的站会返回 404：打开 ${FILE}，不登录、不读数据库就能用的加到 PUBLIC_ROUTES，要登录或要读数据库的加到 CLOSED_ROUTES`,
      ]
    })
    expect(problems, problems.join('\n')).toEqual([])
  })
})

describe('不带账号的入口', () => {
  it.each([
    '/',
    '/chess-review',
    '/Pricing',
    '/pricing/',
    '/legal/terms',
    '/robots.txt',
    '/api/health',
    '/api/chess/import',
  ])('%s 原样交给框架', async (path) => {
    const response = await call(path)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBeNull()
    expect(routed()).toBe(path)
  })

  it.each([
    '/login',
    '/LOGIN',
    '/%6Cogin',
    '/login/',
    '/app',
    '/app/me/settings',
    '/account',
    '/admin',
    '/admin/export/users.csv',
    '/s/result/token',
    '/share-card/result/token.png',
    '/newsletter',
    '/dev/ui',
    '/not-a-page',
  ])('%s 换成不存在的页面，不缓存', async (path) => {
    expect((await call(path)).headers.get('cache-control')).toBe('no-store')
    expect(routed()).toBe('/__not-found')
  })

  it('POST 与不收 HTML 的请求也得到 404 页，不是 405 或 406', async () => {
    await call('/app', {
      method: 'POST',
      body: '{}',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
    })
    const request = mocks.start.mock.calls[0]?.[0] as Request
    expect(request.method).toBe('GET')
    expect(request.headers.get('accept')).toBe('text/html')
  })

  it.each([
    '/api',
    '/api/auth/get-session',
    '/API/auth/get-session',
    '/api/%61uth/get-session',
    '/api/admin/observability/sentry-test',
    '/api/files/uploads',
    '/api/files/shared/token',
    '/api/ai/chat',
    '/api/v1/chat/completions',
    '/api/billing/webhooks/stripe',
    '/api/newsletter/confirm',
    '/api/waitlist/invitation',
    '/api/health/extra',
  ])('接口 %s 直接 404，不进框架', async (path) => {
    for (const method of ['GET', 'POST']) {
      const response = await call(path, { method })
      expect(response.status).toBe(404)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(await response.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Not found' } })
    }
    expect(routed()).toBeNull()
  })

  it('server function 只放行不读库的公开读取', async () => {
    const id = (file: string, name: string) => publicReadFunctionId(file, name)
    const share = 'src/features/share-cards/page.functions.ts'
    expect(PUBLIC_READ_FUNCTIONS[share]).toEqual(['getSharePage'])
    expect(ACCOUNTLESS_READ_FUNCTIONS[share]).toBeUndefined()
    for (const blocked of [id(share, 'getSharePage'), 'unknown', '']) {
      const response = await call(`/_serverFn/${blocked}`)
      expect(response.status, blocked).toBe(404)
      expect(response.headers.get('cache-control'), blocked).toBe('no-store')
    }
    expect(routed()).toBeNull()

    const path = `/_serverFn/${id('src/features/seo/origin.functions.ts', 'getSeoOrigin')}`
    expect((await call(path)).status).toBe(200)
    expect(routed()).toBe(path)
  })

  it('配了 IndexNow 密钥时照常返回密钥文件，其他文本文件仍是 404', async () => {
    const response = await call(`/${KEY}.txt`, undefined, { INDEXNOW_KEY: KEY })
    expect(response.status).toBe(200)
    expect(await response.text()).toBe(KEY)
    expect(routed()).toBeNull()

    await call(`/${KEY}.txt`)
    expect(routed()).toBe('/__not-found')
  })

  it('运行时没有数据库与登录，碰到就报错；健康接口据此不查库', async () => {
    mocks.start.mockImplementation(async () => {
      const runtime = getWebRuntime()
      expect(runtime.accountless).toBe(true)
      expect(() => runtime.db.select()).toThrow('auth.enabled is false')
      expect(() => runtime.auth.api).toThrow('auth.enabled is false')
      expect(() => runtime.cache.get('x')).toThrow('auth.enabled is false')
      return new Response('checked')
    })
    expect(await (await call('/')).text()).toBe('checked')
  })

  it('缺少限流计数时拒绝服务，日志只列名称', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(fn)
    const response = await call('/chess-review', undefined, { RATE_LIMITER: undefined })
    expect(response.status).toBe(500)
    expect(JSON.parse(String(error.mock.calls[0]?.[0]))).toMatchObject({
      event: 'env.invalid',
      missing: ['RATE_LIMITER'],
    })
  })
})

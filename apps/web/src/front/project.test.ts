import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import templateConfig from '../../../../template.config.ts'
import { projectFrontConfig } from './config.project.ts'
import type { FrontConfigSource } from './config-source.ts'
import { finalizeResponse, gateProjectRequest } from './project.ts'

const vars = { APP_URL: 'https://pawnhabit.com', PVUV_SITE: 'site-1' } as FrontConfigSource['vars']
/** 本次构建预渲染出的页面；登录页不是公开页 */
const prerendered = ['/', '/changelog', '/legal/privacy', '/login', '/privacy', '/refund', '/terms']
const source = (config: Partial<typeof templateConfig> = {}, pages = prerendered) =>
  projectFrontConfig({ vars, config: { ...templateConfig, ...config }, prerendered: pages })
const env = {} as Parameters<typeof gateProjectRequest>[1]
const gate = (url: string, config = source()) => {
  const result = gateProjectRequest(new Request(url), env, config)
  return result instanceof Response ? [result.status, result.headers.get('location')] : result
}

describe('www 跳主域', () => {
  it.each([
    ['https://www.pawnhabit.com/', 'https://pawnhabit.com/'],
    ['http://www.pawnhabit.com/pricing?a=1&b=%2F', 'https://pawnhabit.com/pricing?a=1&b=%2F'],
    ['https://www.pawnhabit.com/privacy?x=1', 'https://pawnhabit.com/privacy?x=1'],
  ])('%s 一步 301 到主域，路径与参数不变', (from, to) => {
    expect(gate(from)).toEqual([301, to])
  })

  it('主域的地址不处理', () => {
    for (const path of ['/', '/privacy', '/legal/privacy', '/zh/privacy'])
      expect(gate(`https://pawnhabit.com${path}`), path).toBeUndefined()
  })
})

describe('最终响应', () => {
  const waitUntil = vi.fn<(pending: Promise<unknown>) => void>()
  const send = vi.fn<typeof fetch>()
  beforeEach(() => {
    vi.stubGlobal('fetch', send)
    send.mockResolvedValue(new Response('{}'))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetAllMocks()
  })
  const finalize = (
    path: string,
    {
      status = 200,
      token = 'secret',
      headers = {},
      method = 'GET',
      config = source(),
      host = 'pawnhabit.com',
    } = {},
  ) =>
    finalizeResponse(
      new Request(`https://${host}${path}`, {
        method,
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; GPTBot/1.2)', ...headers },
      }),
      new Response(status === 301 ? null : 'body', {
        status,
        headers: { 'x-robots-tag': 'noindex', 'cache-control': 'no-store' },
      }),
      { env: { PVUV_INGEST_TOKEN: token } as never, config, waitUntil },
    )

  it('整站不收录时每种响应都带同一个标记，不和已有的重复；放开后原样返回', () => {
    const closed = { ...source(), indexable: false }
    const open = { ...source(), indexable: true }
    for (const status of [200, 301, 404, 503]) {
      const response = finalize('/', { status, config: closed })
      expect(response.status).toBe(status)
      expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow')
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(finalize('/', { status, config: open }).headers.get('x-robots-tag')).toBe('noindex')
    }
  })

  it('www 上的响应一律不收录，放开后也一样，只有一份标记', () => {
    for (const indexable of [true, false])
      for (const status of [200, 404])
        expect(
          finalize('/licenses/a.txt', {
            status,
            host: 'www.pawnhabit.com',
            config: { ...source(), indexable },
          }).headers.get('x-robots-tag'),
        ).toBe('noindex, nofollow')
  })

  it('爬虫抓公开页时在后台上报最终状态码，路径不带参数', async () => {
    finalize('/Pricing?username=someone', {
      status: 404,
      headers: { 'cf-connecting-ip': '203.0.113.9' },
    })
    expect(waitUntil).toHaveBeenCalledOnce()
    await waitUntil.mock.calls[0]?.[0]
    const [url, init] = send.mock.calls[0] ?? []
    expect(url).toBe('https://api.pvuv.ai/v1/sites/site-1/crawler_hits')
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer secret')
    const { hits } = JSON.parse(String(init?.body))
    expect(hits).toEqual([
      {
        ua: expect.stringContaining('GPTBot'),
        path: '/pricing',
        status: 404,
        ts: expect.any(Number),
        ip: '203.0.113.9',
      },
    ])
    expect(String(init?.body)).not.toContain('someone')
  })

  it('法律页的短地址也上报', () => {
    for (const path of ['/privacy', '/terms', '/refund']) finalize(path)
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('只认真能打开的写法：路由名不分大小写，内容名区分，末尾斜杠只有文件地址算', () => {
    const paths = ['/Legal/privacy', '/PRICING', '/Robots.txt/']
    for (const path of paths) finalize(path)
    for (const path of ['/legal/Privacy', '/LEGAL/PRIVACY', '/pricing/', '/licenses/', '//'])
      finalize(path, { status: 404 })
    const sent = send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).hits[0].path)
    expect(sent).toEqual(['/legal/privacy', '/pricing', '/robots.txt'])
  })

  it('页面清单只有真实地址：关闭的功能、登录页与接口不在里面，开了多语言各有一份', () => {
    const pages = source().crawlers.pages.map(({ path }) => path)
    expect(pages).toEqual(expect.arrayContaining(['/', '/pricing', '/llms.txt', '/legal/privacy']))
    expect(
      pages.filter((page) => /\$|^\/(?:api|blog|docs|guides|login|indexnow)/.test(page)),
    ).toEqual([])
    expect(new Set(pages).size).toBe(pages.length)
    const { marketing, i18n } = templateConfig
    const unpriced = source({
      marketing: { ...marketing, pricingPreview: false },
    }).crawlers.pages.map(({ path }) => path)
    expect(unpriced).not.toContain('/pricing')
    const both = source({ i18n: { ...i18n, enabled: true, locales: ['en', 'zh'] } }, [
      '/zh/blog/标签',
      '/zh/login',
    ]).crawlers.pages.map(({ path }) => path)
    expect(both).toEqual(
      expect.arrayContaining(['/pricing', '/zh/pricing', '/zh/blog/%E6%A0%87%E7%AD%BE']),
    )
    expect(both).not.toContain('/zh/login')
  })

  it('没有令牌、没有站点、不是爬虫、不是读取，或地址不是登记的公开页时不发送', () => {
    finalize('/', { token: '' })
    finalize('/', { config: { ...source(), crawlers: { ...source().crawlers, site: null } } })
    finalize('/', { headers: { 'user-agent': 'Mozilla/5.0 Chrome/140' } })
    finalize('/', { method: 'POST' })
    for (const path of [
      '/api/health',
      '/s/abc123',
      '/reset-password?token=x',
      '/0123456789abcdef0123456789abcdef.txt',
      '/indexnow.txt',
      '/legal/privacy%2Fx',
      '/legal/example-slug',
      '/blog',
      '/blog/example-slug',
      '/login',
      '/wp-login.php',
    ])
      finalize(path)
    expect(send).not.toHaveBeenCalled()
    expect(waitUntil).not.toHaveBeenCalled()
  })

  it('上报接口要求跳转时不跟随，访客照常拿到响应', async () => {
    for (const status of [307, 308]) {
      send.mockClear()
      waitUntil.mockClear()
      send.mockResolvedValue(
        new Response(null, { status, headers: { location: 'https://other.example/' } }),
      )
      const response = finalize('/')
      expect([response.status, await response.text()]).toEqual([200, 'body'])
      await waitUntil.mock.calls[0]?.[0]
      expect(send).toHaveBeenCalledOnce()
      expect(send.mock.calls[0]?.[1]?.redirect).toBe('manual')
    }
  })

  it('上报失败不报错，也不写日志', async () => {
    const logs = (['error', 'warn', 'log'] as const).map((name) => vi.spyOn(console, name))
    send.mockRejectedValue(new Error('down'))
    expect(finalize('/').status).toBe(200)
    await expect(waitUntil.mock.calls[0]?.[0]).resolves.toBeUndefined()
    for (const log of logs) expect(log).not.toHaveBeenCalled()
  })
})

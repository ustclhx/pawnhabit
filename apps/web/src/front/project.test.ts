import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import templateConfig from '../../../../template.config.ts'
import { projectFrontConfig } from './config.project.ts'
import type { FrontConfigSource } from './config-source.ts'
import { finalizeResponse, gateProjectRequest } from './project.ts'

const vars = { APP_URL: 'https://pawnhabit.com', PVUV_SITE: 'site-1' } as FrontConfigSource['vars']
const source = (i18n = templateConfig.i18n) =>
  projectFrontConfig({ vars, config: { ...templateConfig, i18n } })
const env = {} as Parameters<typeof gateProjectRequest>[1]
const gate = (url: string, config = source()) => {
  const result = gateProjectRequest(new Request(url), env, config)
  return result instanceof Response ? [result.status, result.headers.get('location')] : result
}

describe('短地址与 www', () => {
  it.each([
    ['https://www.pawnhabit.com/', 'https://pawnhabit.com/'],
    ['http://www.pawnhabit.com/pricing?a=1&b=%2F', 'https://pawnhabit.com/pricing?a=1&b=%2F'],
    ['https://www.pawnhabit.com/privacy?x=1', 'https://pawnhabit.com/privacy?x=1'],
  ])('%s 一步 301 到主域，路径与参数不变', (from, to) => {
    expect(gate(from)).toEqual([301, to])
  })

  it.each([
    ['/privacy', '/legal/privacy'],
    ['/terms?utm_source=a', '/legal/terms?utm_source=a'],
    ['/Refund/', '/legal/refund'],
  ])('%s 301 到 %s', (from, to) => {
    expect(gate(`https://pawnhabit.com${from}`)).toEqual([301, `https://pawnhabit.com${to}`])
  })

  it('其余地址不处理；没启用的语言前缀不跳，由主程序照旧返回 404', () => {
    const single = source({ ...templateConfig.i18n, enabled: false })
    for (const path of ['/', '/legal/privacy', '/privacy/x', '/zh/privacy', '/ja/terms'])
      expect(gate(`https://pawnhabit.com${path}`, single), path).toBeUndefined()
    const both = source({ ...templateConfig.i18n, enabled: true, locales: ['en', 'zh'] })
    expect(gate('https://pawnhabit.com/zh/privacy', both)).toEqual([
      301,
      'https://pawnhabit.com/zh/legal/privacy',
    ])
    expect(gate('https://pawnhabit.com/ja/privacy', both)).toBeUndefined()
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
    { status = 200, token = 'secret', headers = {}, method = 'GET', config = source() } = {},
  ) =>
    finalizeResponse(
      new Request(`https://pawnhabit.com${path}`, {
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

  it('爬虫抓公开页时在后台上报最终状态码，路径不带参数', async () => {
    finalize('/Pricing/?username=someone', {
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
      '/wp-login.php',
    ])
      finalize(path)
    expect(send).not.toHaveBeenCalled()
    expect(waitUntil).not.toHaveBeenCalled()
  })

  it('上报失败不报错，也不写日志', async () => {
    const logs = (['error', 'warn', 'log'] as const).map((name) => vi.spyOn(console, name))
    send.mockRejectedValue(new Error('down'))
    expect(finalize('/').status).toBe(200)
    await expect(waitUntil.mock.calls[0]?.[0]).resolves.toBeUndefined()
    for (const log of logs) expect(log).not.toHaveBeenCalled()
  })
})

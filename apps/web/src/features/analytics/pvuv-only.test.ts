import { describe, expect, it, vi } from 'vitest'
import { type PvuvOnlyOptions, pvuvOnlyReport } from './pvuv-only.ts'

const origin = 'https://own.example'
const PLAYER = 'Zqxplayer'
const FEN = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3'
const PGN = '1. e4 e5 2. Nf3 Nc6'

const options = (onDrop?: () => void): PvuvOnlyOptions => ({
  origin,
  hosts: ['own.example', 'www.own.example'],
  site: 'site_own',
  pages: [
    { path: '/', caseless: 1 },
    { path: '/pricing', caseless: 8 },
    { path: '/legal/privacy', caseless: 7 },
  ],
  locales: ['en', 'zh'],
  appAreaPrefixes: ['/app', '/admin'],
  ...(onDrop && { onDrop }),
})
const event = { s: 'site_own', e: 'pageview', u: `${origin}/` }
/** 直接注入一条报文，返回真正发出的那一份 */
const sent = (fields: object) => {
  const body = pvuvOnlyReport(JSON.stringify({ ...event, ...fields }), options())
  return body === null ? null : JSON.parse(body)
}
const page = (path: string) => sent({ u: `${origin}${path}` }).u

describe('只开 pvuv 的上报清单', () => {
  it('真实页面浏览只留清单里的字段，访客与会话编号、首触和未知字段都不发', () => {
    const kept = {
      sw: 1440,
      sh: 900,
      lang: 'zh-Hant-TW',
      hi: 1,
      hp: 0,
      x: { x1: 1, x14: 2 },
      ts: 1_798_761_600_000,
      ceid: '0123456789ab4def8123456789abcdef',
      d: 1200,
      sd: 80,
      er: 1,
      rg: 1,
      dc: 2,
      wv: { lcp: 900, cls: 0.012 },
    }
    expect(
      sent({
        ...kept,
        x: { ...kept.x, x5: 'Asia/Shanghai', note: PLAYER },
        wv: { ...kept.wv, note: PLAYER },
        vid: 'cl-1',
        sid: '1',
        uid: PLAYER,
        ft: { s: PLAYER },
        note: PLAYER,
      }),
    ).toEqual({ ...event, cl: 1, ...kept })
  })

  it('本站地址只认公开页面清单，其余都记成 /404，不带原路径', () => {
    expect(page('/Pricing?username=x#r')).toBe(`${origin}/pricing`)
    expect(page('/Legal/privacy')).toBe(`${origin}/legal/privacy`)
    for (const path of [
      `/${PLAYER}`,
      `/legal/${PLAYER}`,
      '/legal/Privacy',
      '/LEGAL/PRIVACY',
      '/pricing/',
      `/${encodeURIComponent(FEN)}`,
      '/a%2Fb',
      '/404',
    ])
      expect(page(path), path).toBe(`${origin}/404`)
    for (const path of [`/${PLAYER}`, '/legal/Privacy'])
      expect(sent({ r: `${origin}${path}` }).r, path).toBe(`${origin}/404`)
    // 整页打开时来源只有本站域名，记成首页
    expect(sent({ r: `${origin}/` }).r).toBe(`${origin}/`)
    expect(sent({ r: `https://www.own.example/pricing?q=${PLAYER}` }).r).toBe(`${origin}/pricing`)
  })

  it('推广参数只留登记过的 utm_source；站内来源不带任何参数；站外来源只留站点', () => {
    expect(page('/?utm_source=chatgpt.com&utm_medium=x&utm_campaign=y&__pvhp=1')).toBe(
      `${origin}/?utm_source=chatgpt.com`,
    )
    for (const value of [PLAYER, PGN, FEN, 'ChatGPT.com', 'chatgpt.com/x', ''])
      expect(page(`/?utm_source=${encodeURIComponent(value)}`), value).toBe(`${origin}/`)
    expect(page(`/?utm_term=${PLAYER}&utm_content=${PLAYER}`)).toBe(`${origin}/`)
    expect(sent({ r: `${origin}/pricing?utm_source=chatgpt.com` }).r).toBe(`${origin}/pricing`)
    expect(sent({ r: `https://user:pw@lichess.example/@/${PLAYER}?q=1` }).r).toBe(
      'https://lichess.example',
    )
    expect(sent({ r: `android-app://${PLAYER}` })).not.toHaveProperty('r')
  })

  it.each([
    ['自定义属性', 'pageview', { extra: PLAYER }],
    ['表单标识', 'form_submit', { form: `#${PLAYER}` }],
    ['表单回退路径', 'form_start', { form: `form@/${PLAYER}` }],
    ['按钮文字与报错原文', 'page_pulse', { ck: [{ s: `a|${PLAYER}`, n: 1 }], err: [{ m: PGN }] }],
    ['下载地址', 'file_download', { url: `${origin}/${PLAYER}.pdf` }],
  ])('%s 不发，事件照常', (_, e, p) => {
    expect(sent({ e, p })).toEqual({ ...event, e, cl: 1 })
  })

  it('各事件只带自己的附加字段', () => {
    const p = {
      url: `${origin}/${PLAYER}.pdf`,
      ext: 'pdf',
      href: `https://other.example/${PLAYER}?q=1`,
      after_ms: 5000,
      mm: [30, 812, 40, 90, 1, 0, -1],
    }
    expect(sent({ e: 'file_download', p }).p).toEqual({ ext: 'pdf' })
    expect(sent({ e: 'outbound_click', p }).p).toEqual({ href: 'https://other.example' })
    expect(sent({ e: 'exit_intent', p }).p).toEqual({ after_ms: 5000 })
    expect(sent({ e: 'page_leave', p }).p).toEqual({ mm: p.mm })
    expect(sent({ e: 'pageview', p })).not.toHaveProperty('p')
  })

  it('类型或取值不对的字段不发', () => {
    expect(
      sent({
        e: 'page_leave',
        sw: PLAYER,
        sh: -1,
        lang: `en-${PLAYER}`,
        hi: PLAYER,
        ts: PLAYER,
        ceid: PLAYER,
        d: { a: PLAYER },
        sd: 101,
        er: [PLAYER],
        x: PLAYER,
        wv: { lcp: PLAYER },
        cl: PLAYER,
        p: { mm: [PLAYER, 1, 1, 1, 1, 1, 1] },
      }),
    ).toEqual({ ...event, e: 'page_leave', cl: 1 })
    expect(sent({ e: 'file_download', p: { ext: PLAYER.toLowerCase() } })).not.toHaveProperty('p')
    expect(sent({ e: 'outbound_click', p: { href: `${origin}/${PLAYER}` } })).not.toHaveProperty(
      'p',
    )
  })

  it('清单外的事件、别的站点、外站或应用区的当前地址整条丢弃；成批时只留合规的', () => {
    const drop = vi.fn()
    const bad = [
      { ...event, e: PLAYER },
      { ...event, e: 'not_found' },
      { ...event, e: 'identify' },
      { ...event, e: 'toString' },
      { ...event, s: PLAYER },
      { ...event, u: `https://other.example/${PLAYER}` },
      { ...event, u: `${origin}/app/${PLAYER}` },
      { ...event, u: `${origin}//${PLAYER}` },
      { ...event, u: PLAYER },
      PLAYER,
      null,
    ]
    for (const item of bad) expect(pvuvOnlyReport(JSON.stringify(item), options())).toBeNull()
    expect(pvuvOnlyReport('{', options())).toBeNull()
    expect(
      JSON.parse(pvuvOnlyReport(JSON.stringify([...bad, event]), options(drop)) ?? ''),
    ).toEqual([{ ...event, cl: 1 }])
    expect(drop).toHaveBeenCalledTimes(bad.length)
  })
})

/**
 * 只开 pvuv 的站（`features.analytics: 'pvuv'`）的上报正文：不在原文上删改，按下面的清单逐项重新拼一份。
 * f.js 的事件里有完整地址、表单标识、按钮文字、报错原文与自定义属性，都可能夹带棋手用户名、棋谱或局面，按内容认不出来，
 * 所以清单之外的事件、字段与取值一律不发。外发内容要与隐私政策（content/legal/<语言>/privacy.mdx）一致，增减时一起改。
 */
import { isPvuvBlockedPath } from '@pawnhabit/shared/route-path'
import { type PublicPage, reportedPage } from './crawler-hits.ts'

export interface PvuvOnlyOptions {
  /** 当前访问地址的 origin；上报里的本站地址都用它 */
  readonly origin: string
  /** 同属本站的其他主机 */
  readonly hosts: readonly string[]
  readonly site: string
  /** 公开页面清单，与前置爬虫上报同一份（seo/public-pages.project.ts） */
  readonly pages: readonly PublicPage[]
  readonly locales: readonly string[]
  readonly appAreaPrefixes: readonly string[]
  /** 丢弃整条事件时调用 */
  readonly onDrop?: () => void
}

/** 不在公开页面清单里的本站地址都记成它，原路径不外发 */
export const UNKNOWN_PAGE = '/404'

/**
 * 可以外发的 utm_source，只登记有官方依据、会自动加上的值，其余推广参数一律不发：
 * - chatgpt.com：https://help.openai.com/en/articles/12627856-publishers-and-developers-faq（2027-01-01 核对）
 */
export const KNOWN_SOURCES: readonly string[] = ['chatgpt.com']

type Check = (value: unknown) => unknown
/** 0 到 max 的数；不合格返回 undefined，字段随之省略 */
const number =
  (max: number, min = 0): Check =>
  (value) =>
    typeof value === 'number' && value >= min && value <= max ? value : undefined
const text =
  (pattern: RegExp): Check =>
  (value) =>
    typeof value === 'string' && pattern.test(value) ? value : undefined
const flag = number(1)
const count = number(1e6)
const ms = number(1e9)

/** 按清单取字段，一个都没有时返回 undefined */
function pick(value: unknown, checks: Readonly<Record<string, Check>>) {
  if (typeof value !== 'object' || value === null) return undefined
  const output: Record<string, unknown> = {}
  for (const [name, check] of Object.entries(checks)) {
    const kept = Object.hasOwn(value, name)
      ? check((value as Record<string, unknown>)[name])
      : undefined
    if (kept !== undefined) output[name] = kept
  }
  return Object.keys(output).length ? output : undefined
}

/** 鼠标移动的 7 个汇总数字 */
const mouse: Check = (value) =>
  Array.isArray(value) &&
  value.length === 7 &&
  value.every((item) => number(1e9, -1)(item) !== undefined)
    ? value
    : undefined

/** 每种事件都可能带的字段。访客与会话编号（vid、uid、sid）、首触（ft）不发：不用 Cookie 时由服务端按请求识别 */
const FIELDS: Readonly<Record<string, Check>> = {
  // 屏幕尺寸、浏览器语言、发生时间、逐事件的去重编号
  sw: count,
  sh: count,
  lang: text(/^[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?$/i),
  ts: number(8.64e15),
  ceid: text(/^[0-9a-f]{32}$/),
  // 有没有操作过页面；自动化浏览器检查
  hi: flag,
  hp: flag,
  x: (value) =>
    pick(value, {
      x1: flag,
      x2: flag,
      x3: flag,
      x8: flag,
      x11: flag,
      x12: flag,
      x14: number(3),
      x15: flag,
    }),
  // 停留时长、滚动深度、报错次数、反复快速点击、点了没反应、加载速度
  d: ms,
  sd: number(100),
  er: count,
  rg: count,
  dc: count,
  wv: (value) => pick(value, { lcp: ms, cls: ms, fcp: ms, ttfb: ms, inp: ms }),
}

const FILE_TYPES =
  /^(?:pdf|zip|rar|7z|gz|tgz|tar|bz2|xz|dmg|pkg|exe|msi|apk|ipa|deb|rpm|appimage|csv|xls|xlsx|doc|docx|ppt|pptx|odt|ods|epub|mobi|mp3|wav|flac|mp4|mov|avi|mkv|iso|torrent)$/

const webUrl = (value: unknown): URL | null => {
  if (typeof value !== 'string' || !URL.canParse(value)) return null
  const url = new URL(value)
  return /^https?:$/.test(url.protocol) ? url : null
}

const isOwn = (url: URL, { origin, hosts }: PvuvOnlyOptions) =>
  url.origin === origin || hosts.includes(url.hostname)

const ownPage = (url: URL, { origin, pages }: PvuvOnlyOptions) =>
  `${origin}${reportedPage(url.pathname, pages) ?? UNKNOWN_PAGE}`

/** 事件清单与各自的附加字段（p）；不在这里的事件（自定义事件、identify、not_found）不发 */
const EVENTS: Readonly<Record<string, (options: PvuvOnlyOptions) => Record<string, Check>>> = {
  pageview: () => ({}),
  page_pulse: () => ({ mm: mouse }),
  page_leave: () => ({ mm: mouse }),
  form_start: () => ({}),
  form_submit: () => ({}),
  file_download: () => ({ ext: text(FILE_TYPES) }),
  // 只留对方站点
  outbound_click: (options) => ({
    href: (value) => {
      const url = webUrl(value)
      return url && !isOwn(url, options) ? url.origin : undefined
    },
  }),
  exit_intent: () => ({ after_ms: ms }),
}

function report(event: unknown, options: PvuvOnlyOptions) {
  if (typeof event !== 'object' || event === null) return null
  const { s, e, u, r, p } = event as Record<string, unknown>
  const props = typeof e === 'string' && Object.hasOwn(EVENTS, e) ? EVENTS[e] : undefined
  const page = webUrl(u)
  if (s !== options.site || !props || !page || !isOwn(page, options)) return null
  if (isPvuvBlockedPath(page.pathname, options.locales, options.appAreaPrefixes)) return null
  const source = page.searchParams.get('utm_source')
  const from = webUrl(r)
  const extra = pick(p, props(options))
  return {
    s,
    e,
    u: `${ownPage(page, options)}${source && KNOWN_SOURCES.includes(source) ? `?utm_source=${source}` : ''}`,
    // 站内来源不带参数，外站只留站点
    ...(from && { r: isOwn(from, options) ? ownPage(from, options) : from.origin }),
    cl: 1,
    ...pick(event, FIELDS),
    ...(extra && { p: extra }),
  }
}

/** 一次上报可以是一个事件或一组；没有可发的事件时返回 null，整个请求不发 */
export function pvuvOnlyReport(body: unknown, options: PvuvOnlyOptions): string | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(String(body))
  } catch {
    options.onDrop?.()
    return null
  }
  const events = [parsed].flat().flatMap((event) => {
    const kept = report(event, options)
    if (!kept) options.onDrop?.()
    return kept ? [kept] : []
  })
  if (!events.length) return null
  return JSON.stringify(Array.isArray(parsed) ? events : events[0])
}

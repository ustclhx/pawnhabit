/**
 * 关掉脚本后的页面自检：取回已启动站点的 HTML，去掉全部 <script>，核对搜索引擎与 AI 读得到的内容。
 *
 *   node apps/web/scripts/chess-static-check.ts --base http://localhost:3471
 */
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { PLAN_FEATURES } from '../src/features/chess/plans.ts'

const { values } = parseArgs({
  options: { base: { type: 'string', default: 'http://localhost:3471' } },
})
const decode = (text: string) =>
  text
    .replaceAll('&#x27;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
const plain = (html: string) =>
  decode(html.replace(/<!--.*?-->/gs, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ')

let failed = 0
const check = (path: string, name: string, ok: boolean, detail: string | number = '') => {
  if (!ok) failed += 1
  console.log(`${ok ? '通过' : '不通过'}  ${path}  ${name}${detail === '' ? '' : `：${detail}`}`)
}

const PATHS = [
  '/',
  '/chess-review',
  '/chess-weakness-report',
  '/blunder-puzzles',
  '/pricing',
  '/licenses',
  '/changelog',
  '/legal/privacy',
  '/legal/terms',
  '/legal/refund',
]
const titles = new Set<string>()
for (const path of PATHS) {
  const response = await fetch(values.base + path)
  const html = (await response.text()).replace(/<script\b.*?<\/script>/gs, '')
  const text = plain(html.replace(/<style\b.*?<\/style>/gs, '').replace(/^.*?<body/s, '<body'))
  check(path, '返回 200', response.status === 200, response.status)
  const title = decode(/<title[^>]*>(.*?)<\/title>/s.exec(html)?.[1] ?? '')
  titles.add(title)
  check(
    path,
    'Title 不超过 60',
    title.length > 0 && title.length <= 60,
    `${title.length}，${title}`,
  )
  const description = decode(/<meta name="description" content="([^"]*)"/.exec(html)?.[1] ?? '')
  check(
    path,
    'Description 不超过 160',
    description.length > 0 && description.length <= 160,
    description.length,
  )
  check(path, '规范地址', /<link rel="canonical" href="[^"]+"/.test(html))
  const headings = [...html.matchAll(/<h([1-6])\b[^>]*>(.*?)<\/h\1>/gs)].map((match) => ({
    level: Number(match[1]),
    text: plain(match[2] ?? '').trim(),
  }))
  const h1 = headings.filter(({ level }) => level === 1)
  check(
    path,
    '唯一 H1，不超过 80',
    h1.length === 1 && (h1[0]?.text.length ?? 99) <= 80,
    `${h1.length} 个，${h1[0]?.text.length} 字符`,
  )
  const jump = headings.find(({ level }, index) => level > (headings[index - 1]?.level ?? 0) + 1)
  check(
    path,
    '标题不跳级',
    jump === undefined,
    jump?.text ?? headings.map(({ level }) => level).join(''),
  )
  // 法律页标题下先写更新日期，正文从第一段算
  const body = path.startsWith('/legal/') ? /<article.*?<h1.*?<\/h1>.*?<\/p>(.*)/s : /<\/h1>(.*)/s
  const lead = plain(/<p[^>]*>(.*?)<\/p>/s.exec(body.exec(html)?.[1] ?? '')?.[1] ?? '').trim()
  // 更新日志标题下直接是第一条更新
  if (path !== '/changelog')
    check(path, 'H1 后紧跟说清用途的首段', lead.length >= 80, `${lead.split(' ').length} 词`)
  check(path, '没有自吹排名或禁用名称', !/\btop 10\b|#1\b|\bnumber one\b|game review/i.test(text))
  if (path === '/' || path === '/pricing') {
    // 首页是对照表，/pricing 是模板的预告卡片，内容来自同一份 plans.ts
    const table = path === '/' ? plain(/<table.*?<\/table>/s.exec(html)?.[0] ?? '') : plain(html)
    check(
      path,
      '价格表完整',
      ['$0', '$6.99', '$49'].every((price) => table.includes(price)) &&
        PLAN_FEATURES.every(({ label }) => table.includes(label)),
    )
    check(
      path,
      '没有购买按钮',
      !/<(?:a|button)\b[^>]*>[^<]*\b(?:buy|subscribe|upgrade|checkout)\b/i.test(html),
    )
  }
  if (path === '/') {
    const image = /<img\b[^>]*alt="Chess position[^"]*"[^>]*>/.exec(html)?.[0] ?? ''
    const source = /src="([^"]+)"/.exec(image)?.[1]
    const loaded = source ? await fetch(new URL(source, values.base)) : null
    check(
      path,
      '示例棋盘是带说明和宽高的图片',
      /width="\d+"/.test(image) &&
        /height="\d+"/.test(image) &&
        loaded?.headers.get('content-type') === 'image/webp',
      source,
    )
  }
  if (path === '/licenses') {
    const license = readFileSync(
      new URL('../src/features/chess/licenses/gpl-3.0.txt', import.meta.url),
      'utf8',
    )
    check(path, 'GPLv3 全文', text.includes(license.replace(/\s+/g, ' ').trim()))
    check(path, '公有领域棋子说明', /public domain/i.test(text) && /livius/i.test(text))
  }
}
check('全站', '标题互不相同', titles.size === PATHS.length)
if (failed > 0) process.exitCode = 1

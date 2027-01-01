import { readFileSync } from 'node:fs'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { MAX_LESSONS } from './facts/coach.ts'
import { HOME_FAQ, HOME_GUIDE, homeGuideMarkdown } from './home-guide.ts'
import { HomeGuide } from './home-guide-sections.tsx'
import { LESSONS } from './limits.ts'
import { CHESS_PAGES } from './pages.ts'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}))

const paragraphs = HOME_GUIDE.flatMap(({ blocks }) =>
  blocks.filter((block) => typeof block === 'string'),
)
const items = HOME_GUIDE.flatMap(({ blocks }) =>
  blocks.flatMap((block) => (typeof block === 'string' ? [] : block.items)),
)
const LINKS = /\[([^\]]+)\]\(([^)]*)\)/g
const NUMBER = /\S*(?:\d|\b(?:two|three|four|five|six|seven|eight|nine|ten)\b)\S*/gi

/** 正文与问答里的每个数字，连同后一个词，按出现顺序 */
const numbers = homeGuideMarkdown()
  .replace(LINKS, '$1')
  .replace(/^\d\. /gm, '')
  .match(new RegExp(`${NUMBER.source}(?: \\S+)?`, 'gi'))

describe('首页正文与问答', () => {
  // 改了分析代码的常量，或改了任何一处文字里的数字，这里都会失败：核对过那句话仍然成立，再更新清单
  it('每一处数字都核对过', () => {
    expect(numbers).toEqual([
      '800–1600 who',
      '8 key',
      '30-game report',
      '+1.3, and',
      'Rd5. Our',
      '(Rb1, checkmate),',
      '(Rb5), and',
      '0% to',
      '100%, with',
      '5 points',
      '30 recent',
      '5 points',
      'three levels:',
      '800–1100, 1100–1400,',
      '1400–1600. We',
      '30-game report',
      '30-game report',
      '30 finished',
      'six habits,',
      '10 games,',
      '10 are',
      '4 different',
      '15% are',
      '5 games',
      '30-game report.',
      '5 positions',
      '15 win-chance',
      'Chess960.',
      '1.9 MB)',
      '30 games',
      '30 games,',
      '4 of',
      'two months',
    ])
  })

  it('数字从常量取值，不在文字里手写', () => {
    const source = readFileSync(new URL('./home-guide.ts', import.meta.url), 'utf8')
    const written = source
      .slice(source.indexOf('export const HOME_GUIDE'), source.indexOf('const guideBlock'))
      .replace(/\$\{[^}]*\}/g, '')
      .match(NUMBER)
    // 功能名、胜率的两端、分数写法举例与变体名，不随规则变
    const names = /^(?:\W*30-game|\+1\.3,|0%|100%,|Chess960\W*)$/
    expect(written?.filter((number) => !names.test(number))).toEqual([])
    expect(LESSONS).toBe(MAX_LESSONS)
  })

  it('链接只在段落里，只指向站内公开页与 https，且真的渲染成链接', () => {
    const pages: string[] = Object.values(CHESS_PAGES).map(({ path }) => path)
    const links = paragraphs.flatMap((text) => [...text.matchAll(LINKS)])
    for (const [, , href = ''] of links)
      expect(pages.includes(href) || URL.parse(href)?.protocol === 'https:', href).toBe(true)
    const html = renderToStaticMarkup(<HomeGuide />)
    for (const [, label, href] of links) expect(html).toMatch(linkTo(label, href))
    // 写坏的链接、写进标题、列表或问答里的链接都会原样露出来
    expect(html).not.toMatch(/\]\(|\[[^\]]*\]/)
    const plain = [
      ...HOME_GUIDE.map(({ title }) => title),
      ...items.flatMap(({ lead, text }) => [lead, text]),
      ...HOME_FAQ.flatMap(({ q, a }) => [q, a]),
    ]
    for (const text of plain) expect(text).not.toMatch(/\]\(|https?:/)
  })

  it('离开首页也读得懂：不说「上面」「本页」', () => {
    expect(homeGuideMarkdown()).not.toMatch(/\babove\b(?! \d)|\b(?:on|in) this page\b|\bbelow\b:/i)
  })
})

const pattern = (text = '') => text.replace(/&/g, '&amp;').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const linkTo = (label?: string, href?: string) =>
  new RegExp(`<a href="${pattern(href)}"[^>]*>${pattern(label)}</a>`)

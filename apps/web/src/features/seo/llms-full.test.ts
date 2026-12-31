import { describe, expect, it, vi } from 'vitest'

// 内容集合要先构建才有；真实内容在构建产物上核对（test/accountless/run.mjs）
vi.mock('content-collections', () => ({
  allPosts: [],
  allDocs: [],
  allGuides: [],
  allLegalPages: [
    {
      slug: 'terms',
      locale: 'en',
      title: 'Terms',
      description: 'The rules.',
      updatedAt: '2026-12-31',
      markdown: `## Prices\n\nSee the [pricing page](/pricing). ${'Long enough text. '.repeat(3)}`,
    },
  ],
  allChangelogs: [
    {
      slug: 'changelog',
      locale: 'en',
      title: 'Updates',
      description: 'What is new.',
      updates: [
        { date: 'pending', title: 'Not live', changes: ['A change that is not live yet'] },
        { date: '2027-01-05', title: 'First', changes: ['A change'] },
      ],
      updatedAt: '2027-01-05',
    },
  ],
}))

import { templateConfig } from '../../server/template-config.ts'
import { PLANS } from '../chess/plans.ts'
import { indexablePages } from './crawlers.ts'
import { getLlmsFull } from './llms-full.server.ts'
import { getPublicPages } from './pages.server.ts'

const origin = 'https://pawnhabit.com'

describe('/llms-full.txt', () => {
  const text = getLlmsFull(origin)
  const sections = text.split(/^## (?=.*\n\nURL: )/m).slice(1)

  it('每个可收录页面都有一节，且都有正文', () => {
    const pages = indexablePages(getPublicPages()).filter(
      ({ locale }) => locale === templateConfig.i18n.defaultLocale,
    )
    expect(sections).toHaveLength(pages.length)
    for (const [index, page] of pages.entries()) {
      const [title, url, description, ...body] = sections[index]?.trim().split('\n\n') ?? []
      expect([title, description]).toEqual([page.title, page.description])
      expect(url).toBe(`URL: ${origin}${page.path}`)
      // 新增页面时在 llms-full.server.ts 的 pageBodies 里补上正文来源
      expect(body.join('').length, page.path).toBeGreaterThan(50)
    }
  })

  it('正文标题降一级，站内链接写成完整地址，没填的日期不写出来', () => {
    expect(text).toContain(`### Prices\n\nSee the [pricing page](${origin}/pricing).`)
    expect(text).toContain('### Not live\n\n- A change that is not live yet')
    expect(text).toContain('### First (2027-01-05)\n\n- A change')
  })

  it('价格取自套餐表；没有占位文字、标签或站内短链接', () => {
    for (const { price } of PLANS) expect(text).toContain(price)
    expect(text).not.toMatch(/\{\{|\bpending\b|<\/?[a-z]+[ >]|\]\(\/|undefined/)
  })
})

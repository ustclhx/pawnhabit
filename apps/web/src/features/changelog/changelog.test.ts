import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { changelogProblem } from '../../../scripts/check-changelog.mjs'
import { templateConfig } from '../../server/template-config.ts'
import { inOrder, lastUpdated, PENDING_DATE } from './changelog.ts'

describe('changelog 内容', () => {
  it('每种语言一份，条数与日期一致', () => {
    const directory = new URL('../../../content/changelog/', import.meta.url)
    expect(readdirSync(directory).sort()).toEqual([...templateConfig.i18n.locales].sort())
    expect(changelogProblem({})).toBeUndefined()
  })

  it('新的在前，没上线的排最前；最近更新日期不取占位', () => {
    const updates = (...dates: string[]) => dates.map((date) => ({ date }))
    expect(inOrder(updates(PENDING_DATE, '2027-02-01', '2027-01-01'))).toBe(true)
    expect(inOrder(updates('2027-01-01', '2027-02-01'))).toBe(false)
    expect(inOrder(updates('2027-02-01', PENDING_DATE))).toBe(false)
    expect(lastUpdated(updates(PENDING_DATE, '2027-02-01'))).toBe('2027-02-01')
    expect(lastUpdated(updates(PENDING_DATE))).toBeUndefined()
  })
})

describe('构建前的检查按解析后的内容判断', () => {
  const directory = mkdtempSync(join(tmpdir(), 'changelog-'))
  afterAll(() => rmSync(directory, { recursive: true, force: true }))
  const release = { WRANGLER_DEPLOY_CONFIG: 'wrangler.deploy.json' }
  const write = (locale: string, ...updates: string[]) => {
    mkdirSync(join(directory, locale), { recursive: true })
    writeFileSync(
      join(directory, locale, 'index.mdx'),
      `---\nupdates:\n${updates.join('\n')}\n---\n`,
    )
  }

  it('还有 pending 时正式发布停下并写明改哪个文件，平时的构建不管；填好后通过', () => {
    for (const update of [
      '  - date: pending',
      '  - title: A\n    date: "pending" # 上线时填',
      '  - { "date": pending }',
    ]) {
      write('en', update)
      expect(changelogProblem(release, directory)).toMatch(/content\/changelog\/en\/index\.mdx/)
      expect(changelogProblem({}, directory)).toBeUndefined()
    }
    write('en', '  - date: 2027-01-05 # 不是 date: pending\n    title: Fix pending games')
    expect(changelogProblem(release, directory)).toBeUndefined()
  })

  it('带 UTF-8 文件头标记时照样认出 pending', () => {
    writeFileSync(
      join(directory, 'en/index.mdx'),
      '\uFEFF---\nupdates:\n  - date: pending\n    changes: [a]\n---\n',
    )
    expect(changelogProblem({}, directory)).toBeUndefined()
    expect(changelogProblem(release, directory)).toMatch(/没填的上线日期.*en\/index\.mdx/)
  })

  it('读不出更新时停下并写明文件，平时的构建也一样；一份都没有时同样停下', () => {
    for (const text of [
      '',
      'updates:\n  - date: pending\n',
      '\n---\nupdates:\n  - date: pending\n---\n',
      '---\nupdates:\n  - date: pending\n',
      '---\ntitle: Changelog\n---\n',
      '---\nupdates: []\n---\n',
      '---\nupdates: pending\n---\n',
      '---\nupdates: [\n---\n',
    ]) {
      writeFileSync(join(directory, 'en/index.mdx'), text)
      expect(changelogProblem({}, directory), text).toMatch(/读不出更新.*en\/index\.mdx/)
    }
    const empty = mkdtempSync(join(directory, 'empty-'))
    expect(changelogProblem({}, empty)).toMatch(/没有更新日志/)
  })

  it('各语言的日期、条数或说明数不同时，平时的构建也停下；只是写法不同不算', () => {
    write('en', '  - date: 2027-01-05 # en\n    changes: [a, b]')
    write('zh', '  - changes:\n      - 甲\n      - 乙\n    date: "2027-01-05"')
    expect(changelogProblem({}, directory)).toBeUndefined()
    for (const other of [
      '  - date: 2027-01-06 # zh\n    changes: [a, b]',
      '  - date: 2027-01-05\n    changes: [a]',
      '  - date: 2027-01-05\n    changes: [a, b]\n  - date: 2027-01-01\n    changes: [c]',
    ]) {
      write('zh', other)
      expect(changelogProblem({}, directory), other).toMatch(/zh\/index\.mdx/)
    }
  })
})

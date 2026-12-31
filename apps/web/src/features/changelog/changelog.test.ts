import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { changelogProblem } from '../../../scripts/check-changelog.mjs'
import { templateConfig } from '../../server/template-config.ts'
import { inOrder, lastUpdated, PENDING_DATE } from './changelog.ts'

describe('changelog 内容', () => {
  it('每种语言一份，日期与条数一致', () => {
    const shape = (locale: string) =>
      [
        ...readFileSync(
          new URL(`../../../content/changelog/${locale}/index.mdx`, import.meta.url),
          'utf8',
        ).matchAll(/^ {2}- date: (\S+)$|^ {6}- /gm),
      ].map(([, date]) => date ?? 'change')
    const [first, ...rest] = templateConfig.i18n.locales.map(shape)
    expect(first?.length).toBeGreaterThan(1)
    for (const other of rest) expect(other).toEqual(first)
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

describe('正式发布的构建不带没填的日期', () => {
  const directory = mkdtempSync(join(tmpdir(), 'changelog-'))
  afterAll(() => rmSync(directory, { recursive: true, force: true }))
  const release = { WRANGLER_DEPLOY_CONFIG: 'wrangler.deploy.json' }

  it('还有 pending 时停下并写明改哪个文件，平时的构建不管；填好后通过', () => {
    mkdirSync(join(directory, 'en'))
    const file = join(directory, 'en/index.mdx')
    for (const line of ['  - date: pending', '    date: "pending"']) {
      writeFileSync(file, `---\nupdates:\n${line}\n---\n`)
      expect(changelogProblem(release, directory)).toMatch(/content\/changelog\/en\/index\.mdx/)
      expect(changelogProblem({}, directory)).toBeUndefined()
    }
    writeFileSync(file, '---\nupdates:\n  - date: 2027-01-05\n    title: Fix pending games\n---\n')
    expect(changelogProblem(release, directory)).toBeUndefined()
  })
})

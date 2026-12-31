// 更新日志（src/features/changelog/changelog.ts）的构建前检查，按解析后的内容判断，构建与测试共用：
// - 各语言的条数、日期与每条的说明数相同，任何构建都查；
// - 正式发布的构建里不能还有没填的日期。只认发布时才有的 WRANGLER_DEPLOY_CONFIG（scripts/deploy、deploy-production.yml）。
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import { isMain } from '../../../scripts/lib/is-main.mjs'
import { PENDING_DATE } from '../src/features/changelog/changelog.ts'

const DIRECTORY = fileURLToPath(new URL('../content/changelog', import.meta.url))

/** 各文件的更新；字段是否合格由 content-collections.ts 校验 */
function readChangelogs(directory) {
  return readdirSync(directory, { recursive: true })
    .map((file) => String(file).replaceAll('\\', '/'))
    .filter((file) => file.endsWith('.mdx'))
    .sort()
    .map((file) => {
      const text = readFileSync(join(directory, file), 'utf8')
      const { updates = [] } = parse(/^---\r?\n(.*?)\r?\n---/s.exec(text)?.[1] ?? '') ?? {}
      return {
        file: `apps/web/content/changelog/${file}`,
        updates: updates.map(({ date, changes = [] }) => ({ date, changes: changes.length })),
      }
    })
}

/** 返回要停下的原因，没有时为 undefined */
export function changelogProblem(env, directory = DIRECTORY) {
  const logs = readChangelogs(directory)
  const [first, ...rest] = logs
  const shape = ({ updates }) => updates.map(({ date, changes }) => `${date}（${changes} 条）`)
  const different = rest.find((log) => shape(log).join() !== shape(first).join())
  if (different)
    return `check-changelog: 各语言的更新日志对不上：${[first, different].map((log) => `${log.file} 是 ${shape(log).join('、')}`).join('；')}。更新的条数、日期和每次的说明条数要相同`
  if (!env.WRANGLER_DEPLOY_CONFIG) return undefined
  const files = logs.filter(({ updates }) => updates.some(({ date }) => date === PENDING_DATE))
  return files.length === 0
    ? undefined
    : `check-changelog: 更新日志里还有没填的上线日期：${files.map(({ file }) => file).join('、')}。把 date: ${PENDING_DATE} 改成上线当天的日期（YYYY-MM-DD，各语言相同），提交后重新发布`
}

if (isMain(import.meta.url)) {
  const problem = changelogProblem(process.env)
  if (problem) {
    console.error(problem)
    process.exitCode = 1
  }
}

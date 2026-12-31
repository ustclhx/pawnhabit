// 更新日志（src/features/changelog/changelog.ts）的构建前检查，按解析后的内容判断，构建与测试共用：
// - 每份都要读得出更新，读不出就停下，不当成没有更新；
// - 各语言的条数、日期与每条的说明数相同，任何构建都查；
// - 正式发布的构建里不能还有没填的日期。只认发布时才有的 WRANGLER_DEPLOY_CONFIG（scripts/deploy、deploy-production.yml）。
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import { isMain } from '../../../scripts/lib/is-main.mjs'
import { PENDING_DATE } from '../src/features/changelog/changelog.ts'

const DIRECTORY = fileURLToPath(new URL('../content/changelog', import.meta.url))

/**
 * 一份更新日志的 updates，读不出时为 undefined；字段是否合格由 content-collections.ts 校验。
 * 内容构建（@content-collections/core）的解析没有对外导出：这里同样先去掉 UTF-8 文件头标记、用同一个 yaml 库，
 * 比它宽的写法一律算读不出。
 */
function readUpdates(text) {
  const fields = /^---\r?\n(.*?)\r?\n---/s.exec(text.replace(/^\uFEFF/, ''))?.[1]
  if (fields === undefined) return undefined
  try {
    const updates = parse(fields)?.updates
    return updates.length > 0
      ? updates.map(({ date, changes = [] }) => ({ date, changes: changes.length }))
      : undefined
  } catch {
    return undefined
  }
}

function readChangelogs(directory) {
  return readdirSync(directory, { recursive: true })
    .map((file) => String(file).replaceAll('\\', '/'))
    .filter((file) => file.endsWith('.mdx'))
    .sort()
    .map((file) => ({
      file: `apps/web/content/changelog/${file}`,
      updates: readUpdates(readFileSync(join(directory, file), 'utf8')),
    }))
}

/** 返回要停下的原因，没有时为 undefined */
export function changelogProblem(env, directory = DIRECTORY) {
  const logs = readChangelogs(directory)
  if (logs.length === 0)
    return 'check-changelog: apps/web/content/changelog 里没有更新日志：每种语言要有一份 <语言>/index.mdx'
  const unreadable = logs.filter(({ updates }) => !updates)
  if (unreadable.length)
    return `check-changelog: 读不出更新：${unreadable.map(({ file }) => file).join('、')}。文件要以 --- 开头，写好 updates（至少一条），再用单独一行 --- 结束`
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

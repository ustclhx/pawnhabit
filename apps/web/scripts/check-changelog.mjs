// 更新日志的日期（src/features/changelog/changelog.ts）：正式发布的构建里不能还有没填的。只认发布时才有的
// WRANGLER_DEPLOY_CONFIG（scripts/deploy、deploy-production.yml），平时的构建与测试照常通过。
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isMain } from '../../../scripts/lib/is-main.mjs'
import { PENDING_DATE } from '../src/features/changelog/changelog.ts'

const DIRECTORY = fileURLToPath(new URL('../content/changelog', import.meta.url))

/** 还有没填日期的文件 */
export function pendingChangelogs(directory = DIRECTORY) {
  const pending = new RegExp(`^[\\s-]*date:\\s*["']?${PENDING_DATE}\\b`, 'm')
  return readdirSync(directory, { recursive: true })
    .map(String)
    .filter(
      (file) => file.endsWith('.mdx') && pending.test(readFileSync(join(directory, file), 'utf8')),
    )
    .sort()
}

/** 正式发布时返回要停下的原因，其余为 undefined */
export function changelogProblem(env, directory) {
  if (!env.WRANGLER_DEPLOY_CONFIG) return undefined
  const files = pendingChangelogs(directory)
  return files.length === 0
    ? undefined
    : `check-changelog: 更新日志里还有没填的上线日期：${files.map((file) => `apps/web/content/changelog/${file}`).join('、')}。把 date: ${PENDING_DATE} 改成上线当天的日期（YYYY-MM-DD，各语言相同），提交后重新发布`
}

if (isMain(import.meta.url)) {
  const problem = changelogProblem(process.env)
  if (problem) {
    console.error(problem)
    process.exitCode = 1
  }
}

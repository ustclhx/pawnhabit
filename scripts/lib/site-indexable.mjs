import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SOURCE = 'apps/web/src/features/seo/indexing.project.ts'

/**
 * 读取 `root` 那份代码的整站收录开关。按文字读而不是导入：发布检查核对的是目标提交，不一定是运行脚本的这一份。
 * 没有这个文件的提交（加开关之前的版本）返回 undefined，调用方不核对、不拦截；文件在却读不出值时报错。
 */
export function siteIndexable(root = fileURLToPath(new URL('../../', import.meta.url))) {
  const file = join(root, SOURCE)
  if (!existsSync(file)) return undefined
  const value = /^export const SITE_INDEXABLE\b[^=\n]*=\s*(true|false)\s*$/m.exec(
    readFileSync(file, 'utf8'),
  )?.[1]
  if (!value) throw new Error(`${SOURCE}: SITE_INDEXABLE 要直接写成 true 或 false`)
  return value === 'true'
}

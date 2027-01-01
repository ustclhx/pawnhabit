import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const SITE_INDEXABLE_SOURCE = 'apps/web/src/features/seo/indexing.project.ts'

/** 从开关文件的内容里读值，读不出时报错 */
export function parseSiteIndexable(source) {
  const value = /^export const SITE_INDEXABLE\b[^=\n]*=\s*(true|false)\s*$/m.exec(source)?.[1]
  if (!value) throw new Error(`${SITE_INDEXABLE_SOURCE}: SITE_INDEXABLE 要直接写成 true 或 false`)
  return value === 'true'
}

/**
 * 读取 `root` 那份代码的整站收录开关。按文字读而不是导入：发布检查核对的是目标提交，不一定是运行脚本的这一份。
 * 没有这个文件的提交（加开关之前的版本）返回 undefined，调用方不核对、不拦截；文件在却读不出值时报错。
 */
export function siteIndexable(root = fileURLToPath(new URL('../../', import.meta.url))) {
  const file = join(root, SITE_INDEXABLE_SOURCE)
  if (!existsSync(file)) return undefined
  return parseSiteIndexable(readFileSync(file, 'utf8'))
}

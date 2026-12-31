/**
 * 发布与检查脚本从目标提交的 template.config.ts 读配置。配置是代码，放在不带发布令牌的子进程里执行。
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ResourceConfigError } from './resources-lib.mjs'

const CONFIG = 'template.config.ts'

/** 读一项配置；`expression` 里的 `config` 是默认导出。读不出返回 undefined，不输出子进程的报错（可能带本机路径与配置原文） */
export function readTemplateConfig(root, expression) {
  try {
    const stdout = execFileSync(
      process.execPath,
      [
        '--experimental-strip-types',
        '--input-type=module',
        '-e',
        `const { default: config } = await import(${JSON.stringify(pathToFileURL(join(root, CONFIG)).href)})
process.stdout.write('\\n' + JSON.stringify(${expression}))`,
      ],
      {
        cwd: root,
        env: { PATH: process.env.PATH },
        timeout: 60_000,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    )
    return JSON.parse(stdout.slice(stdout.lastIndexOf('\n') + 1))
  } catch {
    return undefined
  }
}

/**
 * 这个检出的站带不带账号（`auth.enabled`）。没有这一项的旧提交都带账号；读不出时报错停下，不猜：
 * 猜成不带，会放过缺数据库的部署。
 */
export function accountsEnabled(root) {
  const enabled = existsSync(join(root, CONFIG))
    ? readTemplateConfig(root, 'config.auth.enabled ?? true')
    : undefined
  if (typeof enabled !== 'boolean')
    throw new ResourceConfigError(
      `读不出 ${CONFIG} 的 auth.enabled：先安装依赖，再确认配置能通过类型检查`,
    )
  return enabled
}

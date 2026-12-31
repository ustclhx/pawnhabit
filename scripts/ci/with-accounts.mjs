#!/usr/bin/env node
// 临时把 template.config.ts 的 auth.enabled 打开，运行给定的命令，结束后恢复原文件。
// 不带账号的站也要保证账号代码随时能用：登录、限流、缺绑定拒绝启动等检查都在带账号的正式构建上跑（docs/ci.md §3）。
// 项目自己已经带账号时不改文件，直接运行命令。
// 用法（仓库根）：node scripts/ci/with-accounts.mjs <命令> [参数…]
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isMain } from '../lib/is-main.mjs'
import { configCall, staticCollection } from '../plugins/static-config.mjs'

const configPath = join(import.meta.dirname, '../../template.config.ts')

/** 省略 auth 或 auth.enabled 时默认就是带账号，原样返回 */
export function withAccounts(source) {
  const auth = configCall(source, 'defineTemplateConfig').members.find(({ key }) => key === 'auth')
  const enabled =
    auth && staticCollection(source, auth.valueStart).members.find(({ key }) => key === 'enabled')
  return enabled ? `${source.slice(0, enabled.valueStart)}true${source.slice(enabled.end)}` : source
}

if (isMain(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2)
  if (!command) {
    console.error('用法：node scripts/ci/with-accounts.mjs <命令> [参数…]')
    process.exit(2)
  }
  const original = readFileSync(configPath, 'utf8')
  const changed = withAccounts(original)
  const restore = () => {
    if (changed !== original) writeFileSync(configPath, original)
  }
  process.on('exit', restore)
  if (changed !== original) writeFileSync(configPath, changed)
  const child = spawn(command, args, { stdio: 'inherit' })
  // 中断时等命令自己收尾，再恢复配置
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal))
  child.on('error', (error) => {
    console.error(error.message)
    process.exit(1)
  })
  child.on('exit', (code) => process.exit(code ?? 1))
}

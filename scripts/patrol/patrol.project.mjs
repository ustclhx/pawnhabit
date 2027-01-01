#!/usr/bin/env node
// 定时巡检入口，给定时任务的 --precheck 用：退出码 0 = 唤醒 bot，1 = 不唤醒（网站正常，或本机没查成）。
// 用法与限时见 docs/runbooks/patrol.md。
// 这里只引用 Node 内置模块：巡检代码加载失败或运行中出错时，也要以 0 退出并留下说明。Node 默认的出错退出码是 1，
// 会被当成「正常」悄悄跳过。
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT_DIR = fileURLToPath(new URL('../../test-results/patrol/', import.meta.url))
const mode = process.argv[2]

let ending = false
function exit(code, text = '') {
  ending = true
  // 写完再退出：输出接在管道上时是异步的。直接退出是为了不让残留的连接拖到限时，被当成跳过
  process.stdout.write(text, () => process.exit(code))
}

function crashed(error) {
  process.exitCode = 0
  if (ending) return
  const at = new Date().toLocaleString('zh-CN', { hour12: false })
  const text = `# 巡检结果：巡检脚本自己出错了

时间：${at}（本机时间）

这次没能查网站，网站好坏还不知道。需要人看一下巡检脚本。

出错信息：${String(error?.message ?? error).slice(0, 500)}
`
  try {
    mkdirSync(OUT_DIR, { recursive: true })
    writeFileSync(join(OUT_DIR, 'report.md'), text)
    appendFileSync(join(OUT_DIR, 'patrol.log'), `${at}\t${mode}\t脚本出错\n`)
  } catch {
    // 连说明都写不进去时，退出码 0 照样唤醒
  }
  exit(0, text)
}

process.on('uncaughtException', crashed)
try {
  const { patrol } = await import('./run.project.mjs')
  exit(await patrol(mode, { outDir: OUT_DIR }))
} catch (error) {
  crashed(error)
}

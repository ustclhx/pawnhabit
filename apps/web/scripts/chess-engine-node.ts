import { spawn } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { EngineClient, type EngineWorker } from '../src/features/chess/engine/client.ts'
import { ENGINE_RELEASE } from '../src/features/chess/engine/release.ts'

/**
 * 在本机用网站分发的同一份引擎批量计算：把命令行进程包成浏览器线程的样子，其余代码共用。
 * 引擎脚本是旧式模块，留在本包里会被 Node 当成新式模块而跑不起来，所以先复制到临时目录。
 */
export function createNodeEngine(): EngineClient {
  return new EngineClient(() => {
    const directory = mkdtempSync(join(tmpdir(), 'chess-engine-'))
    for (const { url } of [ENGINE_RELEASE.script, ENGINE_RELEASE.wasm])
      cpSync(
        fileURLToPath(new URL(`../public${url}`, import.meta.url)),
        join(directory, basename(url)),
      )
    const script = join(directory, basename(ENGINE_RELEASE.script.url))
    const child = spawn(process.execPath, [script], { stdio: ['pipe', 'pipe', 'inherit'] })
    child.once('exit', () => rmSync(directory, { recursive: true, force: true }))
    const worker: EngineWorker = {
      onmessage: null,
      onerror: null,
      postMessage: (command) => void child.stdin.write(`${command}\n`),
      terminate: () => void child.kill(),
    }
    createInterface({ input: child.stdout }).on('line', (data) =>
      worker.onmessage?.({ data } as MessageEvent),
    )
    return worker
  })
}

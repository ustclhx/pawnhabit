// 巡检的 Node 入口，由 patrol.project.sh 启动并限时。退出码 10 = 正常或没查成，11 = 需要唤醒且摘要已写好；
// 启动器把其他任何退出码都当成没跑起来，所以这里不用兜错误。
import { fileURLToPath } from 'node:url'
import { patrol } from './run.project.mjs'

const outDir = fileURLToPath(new URL('../../test-results/patrol/', import.meta.url))
const code = await patrol(process.argv[2], { outDir })
// 输出接在管道上时是异步的，写完再退出；直接退出是为了不让残留的连接拖着进程
process.stdout.write('', () => process.exit(code))

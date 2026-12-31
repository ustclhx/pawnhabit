// 发到浏览器的全部 npm 包及其许可：从客户端产物的 sourcemap 找出实际打进去的包，再读各包的许可文件。
// 产出 src/features/chess/licenses/browser-packages.json（/licenses 的清单）与 public/licenses/third-party-notices.txt（许可全文）。
// 用法：先构建，再 node scripts/browser-licenses.mjs 更新；构建链末尾用 --check 核对，依赖变了没更新就失败。
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const assets = join(root, 'dist/client/assets')
const LIST = join(root, 'src/features/chess/licenses/browser-packages.json')
const NOTICES = join(root, 'public/licenses/third-party-notices.txt')
const PACKAGE = /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//

const directories = new Set()
for (const file of readdirSync(assets).filter((name) => name.endsWith('.js.map')))
  for (const source of JSON.parse(readFileSync(join(assets, file), 'utf8')).sources) {
    const directory = PACKAGE.exec(resolve(assets, dirname(source.split('?')[0])) + '/')?.[1]
    if (directory) directories.add(directory)
  }
// 样式与字体不进 sourcemap：Inter 由共享组件包引入
directories.add(join(root, '../../packages/ui/node_modules/@fontsource-variable/inter'))

const packages = new Map()
for (const directory of directories) {
  const manifest = join(directory, 'package.json')
  if (!existsSync(manifest)) continue
  const { name, version, license } = JSON.parse(readFileSync(manifest, 'utf8'))
  if (!name || !version || !license) throw new Error(`${directory} 缺少名称、版本或许可`)
  const file = readdirSync(directory).find((entry) => /^licen[cs]e/i.test(entry))
  packages.set(`${name}@${version}`, {
    name,
    version,
    license: String(license),
    text: file
      ? readFileSync(join(directory, file), 'utf8').trim()
      : `The package does not include a license file. Its package.json declares: ${license}`,
  })
}
const sorted = [...packages.values()].sort((a, b) =>
  a.name === b.name ? a.version.localeCompare(b.version) : a.name < b.name ? -1 : 1,
)
const list = `${JSON.stringify(
  sorted.map(({ name, version, license }) => ({ name, version, license })),
  null,
  2,
)}\n`
const notices = `${[
  'Licenses of the open-source packages sent to your browser by this site.',
  'The chess engine (Stockfish, GPLv3) and the chess pieces are listed separately on /licenses.',
  ...sorted.map(
    ({ name, version, license, text }) =>
      `${'='.repeat(78)}\n${name} ${version} (${license})\n${'='.repeat(78)}\n\n${text}`,
  ),
].join('\n\n')}\n`

if (process.argv.includes('--check')) {
  const stale = [
    [LIST, list],
    [NOTICES, notices],
  ].filter(([file, content]) => !existsSync(file) || readFileSync(file, 'utf8') !== content)
  if (stale.length > 0) {
    console.error(
      `browser-licenses: 发到浏览器的包有变化，许可清单没更新。在 apps/web 运行 node scripts/browser-licenses.mjs 后重新构建并提交：\n${stale.map(([file]) => `  - ${file}`).join('\n')}`,
    )
    process.exit(1)
  }
  console.log(`browser-licenses: ${sorted.length} 个包的许可清单与产物一致`)
} else {
  writeFileSync(LIST, list)
  writeFileSync(NOTICES, notices)
  console.log(`browser-licenses: 已写入 ${sorted.length} 个包`)
}

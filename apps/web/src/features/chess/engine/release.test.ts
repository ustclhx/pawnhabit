import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { ENGINE_RELEASE } from './release.ts'

const file = (url: string) => readFileSync(new URL(`../../../../public${url}`, import.meta.url))

it.each([ENGINE_RELEASE.script, ENGINE_RELEASE.wasm, ENGINE_RELEASE.source])(
  '$url 与登记的版本逐字节一致',
  ({ url, bytes, sha256 }) => {
    const content = file(url)
    expect(content.byteLength).toBe(bytes)
    expect(createHash('sha256').update(content).digest('hex')).toBe(sha256)
  },
)

it('许可页显示的 GPLv3 全文与随引擎分发的一致', () => {
  const text = (url: URL) => readFileSync(url, 'utf8')
  expect(text(new URL('../licenses/gpl-3.0.txt', import.meta.url))).toBe(
    text(new URL(`../../../../public${ENGINE_RELEASE.licenseUrl}`, import.meta.url)),
  )
})

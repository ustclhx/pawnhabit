/**
 * 画首页那张示例棋盘：一张真正的图片，关掉脚本、进图片搜索、分享出去都看得到。
 * 颜色取自 brand.css 的浅色棋盘；改了示例局面、棋子或颜色后重跑：node apps/web/scripts/chess-example-board.ts
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { ROOK_SAMPLE } from '../src/features/chess/samples.ts'

const SIZE = 800
const root = new URL('../src/', import.meta.url)
const css = readFileSync(new URL('styles/brand.css', root), 'utf8')
const color = (name: string) => new RegExp(`--board-${name}: ([^;]+);`).exec(css)?.[1]
const piece = (char: string) => {
  const name = `${char === char.toUpperCase() ? 'w' : 'b'}${char.toLowerCase()}`
  const svg = readFileSync(new URL(`features/chess/board/livius/${name}.svg`, root))
  return `<img src="data:image/svg+xml;base64,${svg.toString('base64')}">`
}
const squares = (ROOK_SAMPLE.fen.split(' ')[0] ?? '')
  .split('/')
  .flatMap((row) =>
    [...row].flatMap((char) => (/\d/.test(char) ? Array(Number(char)).fill('') : [char])),
  )
const marked = new Set([28, 27])
const cells = squares.map((char: string, index) => {
  const base = color((index + Math.floor(index / 8)) % 2 === 0 ? 'light' : 'dark')
  const mark = marked.has(index) ? `linear-gradient(${color('highlight')} 0 0), ` : ''
  return `<div style="background: ${mark}${base}">${char && piece(char)}</div>`
})
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: SIZE, height: SIZE } })
await page.setContent(
  `<style>body{margin:0;display:grid;grid-template-columns:repeat(8,1fr);height:100vh}div{aspect-ratio:1}img{display:block;width:100%}</style>${cells.join('')}`,
)
const png = await page.screenshot()
// 浏览器自己转成 WebP，不为一张图加图像库
const webp = await page.evaluate(
  async (source) => {
    const image = await createImageBitmap(await (await fetch(source)).blob())
    const canvas = new OffscreenCanvas(image.width, image.height)
    canvas.getContext('2d')?.drawImage(image, 0, 0)
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 })
    return [...new Uint8Array(await blob.arrayBuffer())]
  },
  `data:image/png;base64,${png.toString('base64')}`,
)
await browser.close()
const output = fileURLToPath(new URL('features/chess/board/example-board.webp', root))
writeFileSync(output, Buffer.from(webp))
console.log(`${output}：${webp.length} 字节`)

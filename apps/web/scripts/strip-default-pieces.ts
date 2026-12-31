import { readFile } from 'node:fs/promises'
import type { Plugin } from 'vite'

const BOARD_MODULE = /[\\/]react-chessboard[\\/]dist[\\/]index\.esm\.js$/
const DEFAULT_PIECES = /^const defaultPieces = \{\n[\s\S]*?^\};$/m

/** 去掉棋盘包自带的棋子图案；找不到就报错，避免升级后悄悄带回来 */
export function stripDefaultPieces(code: string): string {
  if (!DEFAULT_PIECES.test(code))
    throw new Error(
      'react-chessboard 里找不到 defaultPieces：包的写法变了，更新 scripts/strip-default-pieces.ts 后再升级',
    )
  return code.replace(DEFAULT_PIECES, 'const defaultPieces = {};')
}

/**
 * react-chessboard 的代码是 MIT，但自带棋子是 CC BY-SA 3.0。我们传自己的棋子也去不掉它（它是参数默认值），
 * 所以构建读文件时就删掉，脚本与 sourcemap 里都不含这套图案。
 */
export function withoutDefaultPieces(): Plugin {
  return {
    name: 'chess:without-default-pieces',
    enforce: 'pre',
    async load(id) {
      const file = id.split('?')[0] ?? ''
      return BOARD_MODULE.test(file) ? stripDefaultPieces(await readFile(file, 'utf8')) : null
    },
  }
}

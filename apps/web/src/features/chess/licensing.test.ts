import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Chess } from 'chess.js'
import { expect, it } from 'vitest'
import { stripDefaultPieces } from '../../../scripts/strip-default-pieces.ts'
import { PIECE_IMAGES } from './board/pieces.ts'
import { boardSquares } from './board/static-board.tsx'
import { ROOK_SAMPLE } from './samples.ts'

const root = fileURLToPath(new URL('../../../', import.meta.url))

it('棋盘包自带的 CC BY-SA 棋子在构建时去掉，其余代码保留', () => {
  const code = readFileSync(join(root, 'node_modules/react-chessboard/dist/index.esm.js'), 'utf8')
  const stripped = stripDefaultPieces(code)
  expect(code).toContain('viewBox: "0 0 45 45"')
  expect(stripped).not.toContain('viewBox: "0 0 45 45"')
  expect(stripped).toContain('function Chessboard(')
  expect(() => stripDefaultPieces(stripped)).toThrow('defaultPieces')
})

it('不用 Chess.com 的功能名，不引入 GPL 棋盘', () => {
  // 说明限制的注释可以提到包名，页面文字、地址与依赖里不行
  const files = ['src/routes', 'src/features/chess', 'src/features/marketing', 'messages/en']
    .flatMap((directory) =>
      readdirSync(join(root, directory), { recursive: true, encoding: 'utf8' }).map((name) =>
        join(directory, name),
      ),
    )
    .filter((name) => /\.(?:tsx?|json|mdx?)$/.test(name) && !/\.test\./.test(name))
  const named = files.filter((name) =>
    /game[ -]review/i.test(readFileSync(join(root, name), 'utf8')),
  )
  expect(named, '功能叫 Game analysis，地址用 /chess-review').toEqual([])
  expect(readFileSync(join(root, 'package.json'), 'utf8')).not.toContain('"chessground"')
})

it('示例局面与首页讲解属实', () => {
  const moves = (fen: string) => new Chess(fen).moves()
  const played = new Chess(ROOK_SAMPLE.fen)
  for (const move of ROOK_SAMPLE.played) played.move(move)
  expect(played.isCheckmate()).toBe(true)

  // 车在 e5 时挡着 d6 象：底线被将还能逃到 h2，而且只有这一步；离开后象管住 h2
  const passed = new Chess(ROOK_SAMPLE.fen.replace(' w ', ' b '))
  passed.move('Rb1+')
  expect(passed.moves()).toEqual(['Kh2'])
  expect(played.attackers('h2', 'b')).toEqual(['d6'])

  // Rb5 后黑车到不了 b1；吃掉白车会被 a4 兵吃回
  const better = new Chess(ROOK_SAMPLE.fen)
  better.move(ROOK_SAMPLE.better)
  expect(moves(better.fen()).filter((move) => move.startsWith('Rb1'))).toEqual([])
  better.move('Rxb5')
  expect(better.moves()).toContain('axb5')
})

it('静态棋盘每一格的棋子与规则库一致，图案齐全', () => {
  const chess = new Chess(ROOK_SAMPLE.fen)
  const squares = boardSquares(ROOK_SAMPLE.fen)
  expect(squares).toHaveLength(64)
  for (const { square, piece } of squares) {
    const actual = chess.get(square as Parameters<Chess['get']>[0])
    expect(piece, square).toBe(actual ? `${actual.color}${actual.type.toUpperCase()}` : null)
  }
  expect(Object.keys(PIECE_IMAGES)).toHaveLength(12)
})

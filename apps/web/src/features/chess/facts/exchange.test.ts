import { readFileSync } from 'node:fs'
import { Chess } from 'chess.js'
import { expect, it } from 'vitest'
import { parseGame } from '../game/pgn.ts'
import { balance, legalMoves, settle, worthOf } from './exchange.ts'

const special = [
  // 牵制、双将、吃过路兵（含会露出王的过路兵）、升变
  '4k3/8/8/8/1b6/2N5/8/R3K2R w KQ - 0 1',
  '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
  '8/8/8/8/k2Pp2Q/8/8/3K4 b - d3 0 1',
  'rnbqkbnr/ppp1p1pp/8/3pPp2/8/8/PPPP1PPP/RNBQKBNR w KQkq f6 0 3',
  'r3k2r/1P4P1/8/8/8/8/1p4p1/R3K2R w KQkq - 0 1',
  'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
]

const positions = (name: string) =>
  parseGame(readFileSync(new URL(`../data/sample-${name}.pgn`, import.meta.url), 'utf8')).moves.map(
    ({ after }) => after,
  )

// 逐盘分开跑：要遍历每个局面的全部走法，放在一条里在忙碌的机器上会超时
it.each([
  ['特殊局面', () => special],
  ['示例 1', () => positions('1-800-1100')],
  ['示例 2', () => positions('2-1100-1400')],
  ['示例 3', () => positions('3-1400-1600')],
])(
  '合法着法与棋规库逐一相同（不含易位）：%s',
  (_, load) => {
    for (const fen of load()) {
      const moves = new Chess(fen).moves({ verbose: true })
      const expected = moves.filter((move) => !move.isKingsideCastle() && !move.isQueensideCastle())
      expect(legalMoves(fen, true).sort(), fen).toEqual(expected.map(({ lan }) => lan).sort())
      expect(legalMoves(fen, false).sort(), fen).toEqual(
        expected
          .filter(({ captured, promotion }) => captured || promotion)
          .map(({ lan }) => lan)
          .sort(),
      )
    }
  },
  20_000,
)

it.each([
  // 黑车吃 d4 的马会被兵吃回：不吃，子力不变
  ['3r2k1/8/8/8/3N4/4P3/8/6K1 b - - 0 1', 5 - 4, []],
  // 没有保护的马：白得
  ['3r2k1/8/8/8/3N4/8/4P3/6K1 b - - 0 1', 5 - 1, ['nd4']],
  // d3 的后守着 d5 的马：兵先吃马，后再吃回兵
  ['6k1/8/4p3/3N4/8/3Q4/8/6K1 b - - 0 1', 1 - 9 - 1, ['nd5', 'pd5']],
  // b2 的马看着 d3 的车，却被 e5 的象牵制在王前，吃不回来：黑白得一车
  ['3r2k1/8/8/4b3/8/3R4/1N6/K7 b - - 0 1', 5 + 3 - 3, ['rd3']],
])('交换走到平静：%s', (fen, value, taken) => {
  const result = settle(fen)
  expect(result.value).toBe(value)
  expect(
    result.path.flatMap(({ taken }) => taken).map(({ piece, square }) => piece + square),
  ).toEqual(taken)
})

it('被将军时不能假装不吃：先应将', () => {
  // 黑车将军，白方只能走王或挡，g2 的车随后被吃
  const { value } = settle('4r1k1/8/8/8/8/8/3P1PR1/4K1n1 w - - 0 1')
  expect(value).toBeLessThanOrEqual(balance('4r1k1/8/8/8/8/8/3P1PR1/4K1n1 w - - 0 1', 'w') + 3)
})

it('升变记进同一份账：多出来的子力等于清单里的合计', () => {
  const fen = '8/P6k/8/8/8/8/7K/8 w - - 0 1'
  const { value, path, cut } = settle(fen)
  const taken = path.flatMap((ply) => ply.taken)
  expect(cut).toBe(false)
  expect(taken).toEqual([{ kind: 'promotion', by: 'w', piece: 'q', square: 'a8' }])
  expect(value - balance(fen, 'w')).toBe(taken.reduce((sum, item) => sum + worthOf(item), 0))
})

it('推演到上限仍没换完时标成未定，不把半路的子力当结论', () => {
  // 满盘子互相牵扯：几千个局面内换不完
  expect(settle('q2q2k1/1r1r1n2/2b1n3/3pp3/3PP3/2N1B3/1R1R1N2/Q2Q2K1 w - - 0 1').cut).toBe(true)
  expect(settle('3r2k1/8/8/8/3N4/8/4P3/6K1 b - - 0 1').cut).toBe(false)
})

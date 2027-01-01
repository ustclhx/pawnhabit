import { spawn } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { expect, it } from 'vitest'
import { ENGINE_RELEASE } from '../engine/release.ts'
import { bandFor } from './bands.ts'
import { hashText, PgnError, parseClock, parseGame, parseTimeControl, sameGame } from './pgn.ts'

const data = (name: string) => readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8')

it.each([
  ['sample-1-800-1100.pgn', 62, 958, 970, '800–1100', 'checkmate'],
  ['sample-2-1100-1400.pgn', 70, 1116, 1141, '1100–1400', 'checkmate'],
  ['sample-3-1400-1600.pgn', null, 1556, 1547, '1400–1600', null],
] as const)('示例 %s：逐手合法，棋钟与分段齐全', (name, plies, white, black, band, end) => {
  const game = parseGame(data(name))
  if (plies) expect(game.moves).toHaveLength(plies)
  expect([game.white.rating, game.black.rating]).toEqual([white, black])
  expect(bandFor(game.white.rating)).toBe(band)
  expect(game).toMatchObject({ platform: 'lichess', result: '0-1', date: '2026-12-29', end })
  expect(game.moves.every(({ clock, spent }) => clock !== null && spent !== null)).toBe(true)
})

it('30 局样板每盘都能读，棋钟齐全', () => {
  const games = data('sample-30-games.pgn')
    .split(/(?=^\[Event )/m)
    .filter((text) => text.trim())
    .map(parseGame)
  expect(games).toHaveLength(30)
  expect(games.reduce((sum, game) => sum + game.moves.length, 0)).toBe(1896)
  expect(games.flatMap((game) => game.moves).every((move) => move.clock !== null)).toBe(true)
  expect(new Set(games.map((game) => game.hash)).size).toBe(30)
  // 真的要读完 1896 步，忙碌的机器上几秒钟是正常的
}, 20_000)

it('同一盘只改注释仍算同一盘；着法、对手、日期或平台地址不同就不是', () => {
  const text = (extra = '', moves = '1. e4 e5 2. Nf3 Nc6') =>
    parseGame(`[White "Me"]\n[Black "A"]\n[Date "2026.12.01"]\n${extra}\n${moves} 1-0`)
  const game = text()
  const copy = text('', '1. e4 {best by test} e5 2. Nf3 {!} Nc6')
  expect(copy.hash).not.toBe(game.hash)
  expect(sameGame(game, copy)).toBe(true)
  expect(sameGame(game, text('', '1. e4 e5 2. Nf3 Nf6'))).toBe(false)
  expect(sameGame(game, { ...game, hash: 'x', date: '2026-12-02' })).toBe(false)
  expect(sameGame(game, { ...game, hash: 'x', black: { name: 'B', rating: null } })).toBe(false)
  const at = (id: string) => text(`[Link "https://www.chess.com/game/live/${id}"]\n`)
  expect(sameGame(at('1'), at('2'))).toBe(false)
})

it('按剩余时间与加秒算出单步用时', () => {
  const game = parseGame(
    '[TimeControl "60+2"]\n[Site "Chess.com"]\n[Result "1-0"]\n\n1. e4 {[%clk 0:01:01.5]} e5 {[%clk 0:00:50]} 2. Nf3 {[%clk 0:00:55.1]} 1-0',
  )
  expect(game.platform).toBe('chess.com')
  expect(game.moves.map(({ clock, spent }) => [clock, spent])).toEqual([
    [61.5, 0.5],
    [50, 12],
    [55.1, 8.4],
  ])
  expect(parseClock('[%eval 0.3] [%clk 1:02:03]')).toBe(3723)
  expect(parseTimeControl('1/86400')).toBeNull()
})

it('没有棋钟和分数的棋谱照样能读', () => {
  const game = parseGame('1. e4 e5 2. Nf3')
  expect(game).toMatchObject({ platform: null, white: { name: 'White', rating: null } })
  expect(game.moves[0]).toMatchObject({ uci: 'e2e4', clock: null, spent: null, forced: false })
  expect(bandFor(null)).toBe('1100–1400')
})

it.each([
  ['', 'finished game first'],
  ['hello world', '“hello”'],
  ['1. e4 e5 2. Ke3', '“Ke3”'],
  ['[Event "x"]\n[Result "1-0"]\n\n1-0', 'no moves'],
  ['[Event "a"]\n\n1. e4 *\n\n[Event "b"]\n\n1. d4 *', 'more than one game'],
  ['[Variant "Chess960"]\n\n1. e4 e5 *', 'standard chess'],
  ['[Site "https://lichess.org/abcdefgh"]\n[Result "*"]\n\n1. e4 e5 *', 'not finished'],
])('读不了的棋谱给出能看懂的原因：%j', (pgn, reason) => {
  expect(() => parseGame(pgn)).toThrow(PgnError)
  expect(() => parseGame(pgn)).toThrow(reason)
})

it('起始局面不合法时说的是起始局面，不是着法', () => {
  const noKing =
    '[SetUp "1"]\n[FEN "rnbq1bnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1"]\n\n1. e4 *'
  expect(() => parseGame(noKing)).toThrow(PgnError)
  expect(() => parseGame(noKing)).toThrow('FEN')
})

/** 随站分发的引擎能不能算这个局面；拒绝时它直接退出，不给 bestmove */
const engineAccepts = (script: string, fen: string) =>
  new Promise<boolean>((resolve) => {
    const engine = spawn(process.execPath, [script])
    let output = ''
    engine.stdout.on('data', (chunk) => {
      output += chunk
      if (/^bestmove /m.test(output)) engine.kill()
    })
    engine.on('close', () => resolve(/^bestmove [a-h]/m.test(output)))
    // 不关输入：输入一结束引擎就退出，等不到结果
    engine.stdin.write(`uci\nposition fen ${fen}\ngo nodes 100\n`)
  })

it('自定义起始局面：引擎能算的照常读，引擎拒绝的说明原因', async () => {
  // 引擎脚本是 CommonJS，要放到没有 "type": "module" 的目录里才能在 Node 里跑
  const directory = mkdtempSync(join(tmpdir(), 'engine-'))
  for (const { url } of [ENGINE_RELEASE.script, ENGINE_RELEASE.wasm])
    copyFileSync(
      new URL(`../../../../public${url}`, import.meta.url),
      join(directory, basename(url)),
    )
  try {
    for (const [fen, move, reason] of [
      ['rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/R3KBNR w KQkq - 0 1', '1. e4', null],
      ['rnbq1b1r/pp2pkp1/2p2n1p/8/3P4/8/PPP2PPP/R1BQKBNR w KQ - 0 7', '7. Nf3', null],
      ['qqqqkqqq/8/8/8/8/8/PPPPPPPP/RNBQKBNR w KQ - 0 1', '1. e4', null],
      ['qqqqkqqq/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1', '1. e4', 'Black'],
      ['rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/NNNNKNNN w - - 0 1', '1. e4', 'White'],
      ['rnbqkbnr/pppppppp/8/8/8/P7/PPPPPPPP/RNBQKBNR w KQkq - 0 1', '1. e4', 'White'],
      ['4k3/8/8/8/8/8/4R3/4K3 w - - 0 1', '1. Kd1', 'Black'],
      ['4k3/8/8/8/8/8/4P3/4K3 w - - 40000 1', '1. e4', 'number'],
      ['4k3/8/8/8/8/8/4P3/4K3 w - - 0 100001', '100001. e4', 'number'],
    ] as const) {
      const read = () => parseGame(`[SetUp "1"]\n[FEN "${fen}"]\n\n${move} 1-0`)
      expect(
        await engineAccepts(join(directory, basename(ENGINE_RELEASE.script.url)), fen),
        fen,
      ).toBe(reason === null)
      if (reason === null) expect(read().startFen).toBe(fen)
      else {
        expect(read, fen).toThrow(PgnError)
        expect(read, fen).toThrow(reason)
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}, 30_000)

it.each([
  ['b - - 0 99999', 'b - - 0 100000', '100000... Kd7 100001. e4'],
  ['w - - 32765 1', 'w - - 32766 1', '1. Kd1 Kd7'],
])('起始局面合法、走到中途计数越过引擎上限的也拦下：%s 能读，%s 不能', (fits, over, moves) => {
  const read = (rest: string) => () =>
    parseGame(`[SetUp "1"]\n[FEN "4k3/8/8/8/8/8/4P3/4K3 ${rest}"]\n\n${moves} *`)
  expect(read(over)).toThrow('number')
  expect(read(fits)).not.toThrow()
})

it.each([
  ['checkmate', '8/8/8/8/8/2k5/2q5/K7 b - - 0 100000', '100000... Qb2# 0-1'],
  ['draw', '8/8/8/8/8/8/1kQ5/7K b - - 0 100000', '100000... Kxc2 1/2-1/2'],
])('只有终局的计数越界、终局又不用引擎算的照常读：%s', (end, fen, moves) => {
  expect(parseGame(`[SetUp "1"]\n[FEN "${fen}"]\n\n${moves}`).end).toBe(end)
})

it('链接只认对局平台的 https 地址', () => {
  const url = (site: string) => parseGame(`[Link "${site}"]\n[Result "1-0"]\n\n1. e4 1-0`).url
  expect(url('https://www.chess.com/game/live/1')).toBe('https://www.chess.com/game/live/1')
  expect(url('https://chess.com.evil.example/1')).toBeNull()
  expect(url('javascript:alert(1)')).toBeNull()
})

it('指纹稳定，换行写法不同算同一盘', () => {
  expect(parseGame('1. e4\r\ne5').hash).toBe(parseGame('1. e4\ne5\n').hash)
  expect(hashText('a')).not.toBe(hashText('b'))
})

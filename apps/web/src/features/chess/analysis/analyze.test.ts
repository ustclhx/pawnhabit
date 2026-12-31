import { readFileSync } from 'node:fs'
import { Chess } from 'chess.js'
import { expect, it } from 'vitest'
import type { EvaluateRequest, Evaluation } from '../engine/client.ts'
import { parseGame } from '../game/pgn.ts'
import {
  type AnalysisProgress,
  analyzeGame,
  BUDGET,
  EMPTY_PROGRESS,
  isMistake,
  pickCandidates,
  winChance,
} from './analyze.ts'

const sample = parseGame(
  readFileSync(new URL('../data/sample-1-800-1100.pgn', import.meta.url), 'utf8'),
)

/** 按子力算分的假引擎：结果确定，走法一定合法 */
class FakeEngine {
  readonly requests: EvaluateRequest[] = []
  /** 有备选的那次搜索多给这么多分，让实战着法显得差 */
  constructor(private readonly bonus = 0) {}
  async evaluate(request: EvaluateRequest): Promise<Evaluation> {
    this.requests.push(request)
    const chess = new Chess(request.fen)
    const values: Record<string, number> = { p: 100, n: 300, b: 300, r: 500, q: 900, k: 0 }
    const material = chess
      .board()
      .flat()
      .reduce(
        (sum, piece) =>
          sum + (piece ? (values[piece.type] ?? 0) * (piece.color === chess.turn() ? 1 : -1) : 0),
        0,
      )
    const moves = chess.moves({ verbose: true }).slice(0, request.choices ?? 1)
    return {
      bestMove: moves[0]?.lan ?? null,
      lines: moves.map((move, index) => ({
        rank: index + 1,
        depth: 1,
        nodes: request.nodes,
        score: {
          kind: 'cp',
          value: material - index * 50 + (request.choices === 2 ? this.bonus : 0),
        },
        moves: [move.lan, 'a1a1'],
      })),
      elapsedMs: 1,
      timedOut: false,
    }
  }
}

const run = (
  progress: AnalysisProgress,
  engine: FakeEngine,
  signal = new AbortController().signal,
  onProgress: (progress: AnalysisProgress) => void = () => {},
  game = sample,
) => analyzeGame(game, 'white', progress, engine, signal, onProgress)

it('先逐个局面粗扫，再用两个备选精算 8–14 步；终局不问引擎', async () => {
  const engine = new FakeEngine()
  const result = await run(EMPTY_PROGRESS, engine)
  expect(result.sweep).toHaveLength(sample.moves.length + 1)
  // 黑方将死白方
  expect(result.sweep.at(-1)).toEqual({ white: 0, best: null })
  const sweeps = engine.requests.slice(0, sample.moves.length)
  expect(sweeps.every(({ nodes, moveTimeMs }) => nodes === 8_000 && moveTimeMs === 250)).toBe(true)
  const refined = Object.values(result.refined)
  expect(refined.length).toBeGreaterThanOrEqual(BUDGET.candidates.min)
  expect(refined.length).toBeLessThanOrEqual(BUDGET.candidates.max)
  expect(engine.requests.filter(({ choices }) => choices === 2)).toHaveLength(refined.length)
  for (const { ply, best, played, loss } of refined) {
    expect(sample.moves[ply - 1]?.side).toBe('white')
    expect(played.san[0]).toBe(sample.moves[ply - 1]?.san)
    // 不合法的后续（a1a1）被截掉
    expect(best.san).toHaveLength(1)
    expect(loss).toBeGreaterThanOrEqual(0)
  }
  // 整盘都要走一遍
}, 20_000)

it('只对够得上失误的步补一次空着测试，看对手本来就能做什么', async () => {
  const engine = new FakeEngine(300)
  const refined = Object.values((await run(EMPTY_PROGRESS, engine)).refined)
  const tested = refined.filter(({ threat }) => threat !== null)
  expect(tested.length).toBeGreaterThan(0)
  expect(tested.every(({ loss }) => isMistake(loss))).toBe(true)
  const asked = engine.requests.filter(({ nodes }) => nodes === BUDGET.threat.nodes)
  expect(asked).toHaveLength(tested.length)
  // 问的是同一局面、轮到对手走
  expect(asked.every(({ fen }) => fen.split(' ')[1] === 'b')).toBe(true)
  // 整盘都要走一遍
}, 20_000)

it('取消后立即停下，从断点接着算，结果与一次算完相同', async () => {
  // 断点与对局长短无关，取前 8 回合就够
  const short = { ...sample, moves: sample.moves.slice(0, 16), end: null }
  const whole = await run(EMPTY_PROGRESS, new FakeEngine(), undefined, undefined, short)
  for (const stopAt of [8, short.moves.length + 4]) {
    const controller = new AbortController()
    const engine = new FakeEngine()
    let saved = EMPTY_PROGRESS
    let steps = 0
    await expect(
      run(
        EMPTY_PROGRESS,
        engine,
        controller.signal,
        (progress) => {
          saved = progress
          steps += 1
          if (steps === stopAt) controller.abort()
        },
        short,
      ),
    ).rejects.toThrow()
    expect(steps).toBe(stopAt)
    const rest = new FakeEngine()
    const resumed = await run(saved, rest, undefined, undefined, short)
    expect(resumed.sweep).toEqual(whole.sweep)
    expect(resumed.refined).toEqual(whole.refined)
  }
})

it('换到另一方时粗扫不重算，已精算的留着', async () => {
  const first = await run(EMPTY_PROGRESS, new FakeEngine())
  const engine = new FakeEngine()
  const both = await analyzeGame(
    sample,
    'black',
    first,
    engine,
    new AbortController().signal,
    () => {},
  )
  expect(engine.requests.every(({ nodes }) => nodes === BUDGET.refine.nodes)).toBe(true)
  expect(both.refined).toMatchObject(first.refined)
})

it('只有一种走法的步不算候选', () => {
  const only = parseGame('1. e4 e5 2. Qh5 Ke7 3. Qxe5# 1-0')
  expect(pickCandidates(only, [], 'white').map(({ san }) => san)).toEqual(['e4', 'Qh5', 'Qxe5#'])
  const moves = only.moves.map((move, index) => ({ ...move, forced: index === 2 }))
  expect(pickCandidates({ ...only, moves }, [], 'white').map(({ san }) => san)).toEqual([
    'e4',
    'Qxe5#',
  ])
})

it('分数换算成走子方胜率', () => {
  expect(winChance({ kind: 'cp', value: 0 })).toBe(50)
  expect(winChance({ kind: 'cp', value: 100 })).toBeCloseTo(59.1, 1)
  expect(winChance({ kind: 'mate', value: 3 })).toBe(100)
  expect(winChance({ kind: 'mate', value: -3 })).toBe(0)
  // 正在走棋的一方已被将死
  expect(winChance({ kind: 'mate', value: 0 })).toBe(0)
  expect(pickCandidates(sample, [], 'white')).toHaveLength(BUDGET.candidates.min)
})

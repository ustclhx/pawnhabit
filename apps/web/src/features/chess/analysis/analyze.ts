import { Chess } from 'chess.js'
import type { EvaluateRequest, Evaluation } from '../engine/client.ts'
import type { EngineLine, EngineScore } from '../engine/uci.ts'
import type { GameMove, ParsedGame, Side } from '../game/pgn.ts'

/** 单局两段计算的算力。节点数与时间上限先到先停：慢手机由时间上限兜住总耗时 */
export const BUDGET = {
  sweep: { nodes: 8_000, moveTimeMs: 250, timeoutMs: 5_000 },
  refine: { nodes: 100_000, moveTimeMs: 1_200, timeoutMs: 10_000 },
  /** 空着测试只问「对手本来就威胁什么」，不需要精确分数 */
  threat: { nodes: 40_000, moveTimeMs: 500, timeoutMs: 10_000 },
  /**
   * 30 局报告只按节点数限制、不设时间上限：同一份对局在哪台设备上算、提前算还是现场算，结论都一样。
   * scan 逐步轻扫；clarify 给说不清原因的步补算；confirm 核对证据与题目，分差接近门槛时用 recheck 再算
   */
  report: {
    scan: { nodes: 8_000, timeoutMs: 20_000 },
    clarify: { nodes: 40_000, timeoutMs: 30_000 },
    confirm: { nodes: 100_000, timeoutMs: 60_000 },
    recheck: { nodes: 300_000, timeoutMs: 120_000 },
  },
  candidates: { min: 8, max: 14 },
} as const

/** 算力或算法变了就作废本地缓存的旧结果 */
export const ANALYSIS_VERSION = `3:${JSON.stringify(BUDGET)}`

/** 比最好的走法差这么多（百分点）以内都算好棋，超过才算失误。找失误与判题用同一条线 */
export const MISTAKE_LOSS = 5
export const isMistake = (loss: number) => loss > MISTAKE_LOSS
/** 保存的变化最长几个半回合 */
const LINE_PLIES = 8

export interface SweptPosition {
  /** 白方胜率，0–100 */
  readonly white: number
  /** 引擎的首选（引擎写法）；终局为 null */
  readonly best: string | null
}

export interface RefinedLine {
  /** 从走这一步之前的局面开始，已逐手验证合法 */
  readonly san: readonly string[]
  readonly uci: readonly string[]
  /** 走子方胜率，0–100 */
  readonly win: number
  readonly score: EngineScore
}

export interface RefinedMove {
  readonly ply: number
  readonly best: RefinedLine
  readonly second: RefinedLine | null
  /** 实战这一步，后接对手的最佳应对 */
  readonly played: RefinedLine
  /**
   * 空着测试：走这一步之前，假设轮到对手走，他最好的走法（对手视角的胜率）。
   * 用来区分「威胁早就在」与「这一步才造成」；被将军、只剩王兵或损失不够大时为 null
   */
  readonly threat: RefinedLine | null
  /** 实战比最佳少的胜率（百分点），不小于 0 */
  readonly loss: number
}

/** 可以存下来、从中间接着算的进度 */
export interface AnalysisProgress {
  /** 第 i 项是走完 i 个半回合后的局面；没算的在末尾缺着 */
  readonly sweep: readonly SweptPosition[]
  readonly refined: Readonly<Record<number, RefinedMove>>
  readonly sweepMs: number
  readonly refineMs: number
}

export const EMPTY_PROGRESS: AnalysisProgress = { sweep: [], refined: {}, sweepMs: 0, refineMs: 0 }

export interface AnalysisEngine {
  evaluate(request: EvaluateRequest): Promise<Evaluation>
}

/** 引擎分数 → 走子方胜率。系数取自 Lichess 开源代码 scalachess 的 eval.scala（2026-12-29 核对） */
export function winChance({ kind, value }: EngineScore): number {
  if (kind === 'mate') return value > 0 ? 100 : 0
  return 100 / (1 + Math.exp(-0.00368208 * value))
}

const forWhite = (win: number, mover: Side) => (mover === 'white' ? win : 100 - win)
const moverWin = (white: number, mover: Side) => (mover === 'white' ? white : 100 - white)

/** 一步棋让走子方少了多少胜率；前后局面还没算时为 null */
export function sweptLoss(move: GameMove, sweep: readonly SweptPosition[]): number | null {
  const before = sweep[move.ply - 1]
  const after = sweep[move.ply]
  if (!before || !after) return null
  if (before.best === move.uci) return 0
  return Math.max(0, moverWin(before.white, move.side) - moverWin(after.white, move.side))
}

/** 粗扫后挑出要精算的步：这一方损失最大的 8–14 步，只有一种走法的不算 */
export function pickCandidates(
  game: ParsedGame,
  sweep: readonly SweptPosition[],
  side: Side,
): GameMove[] {
  const { min, max } = BUDGET.candidates
  return game.moves
    .filter((move) => move.side === side && !move.forced)
    .map((move) => ({ move, loss: sweptLoss(move, sweep) ?? 0 }))
    .sort((a, b) => b.loss - a.loss || a.move.ply - b.move.ply)
    .filter(({ loss }, index) => index < min || (index < max && isMistake(loss)))
    .map(({ move }) => move)
}

/** 引擎给的变化逐手走一遍；遇到不合法的就截断 */
function verifiedLine(fen: string, moves: readonly string[]): { san: string[]; uci: string[] } {
  const chess = new Chess(fen)
  const san: string[] = []
  const uci: string[] = []
  for (const move of moves.slice(0, LINE_PLIES)) {
    try {
      const played = chess.move({
        from: move.slice(0, 2),
        to: move.slice(2, 4),
        ...(move[4] && { promotion: move[4] }),
      })
      san.push(played.san)
      uci.push(played.lan)
    } catch {
      break
    }
  }
  return { san, uci }
}

function refinedLine(fen: string, line: EngineLine): RefinedLine | null {
  const verified = verifiedLine(fen, line.moves)
  return verified.san.length > 0
    ? { ...verified, win: winChance(line.score), score: line.score }
    : null
}

/** 换成对手走的同一局面；正被将军时不合法，只剩王兵时「不走」反而可能吃亏，都返回 null */
export function passFen(fen: string): string | null {
  const [board = '', turn, castling, , half, full] = fen.split(' ')
  if (!/[nbrq]/i.test(board) || new Chess(fen).isCheck()) return null
  return [board, turn === 'w' ? 'b' : 'w', castling, '-', half, full].join(' ')
}

/** 走子方视角换到对手视角 */
const flip = ({ kind, value }: EngineScore): EngineScore => ({ kind, value: -value })

/** 走完这一步对局是否已经结束 */
export const endAfter = (game: ParsedGame, move: GameMove) =>
  move.ply === game.moves.length ? game.end : null

export type Search = Pick<EvaluateRequest, 'nodes' | 'moveTimeMs' | 'timeoutMs' | 'choices'>

/** 算清一步棋：最好的走法、实战这一步的后果；够得上失误的再补一次空着测试 */
export async function measureMove(
  move: GameMove,
  end: ParsedGame['end'],
  engine: AnalysisEngine,
  signal: AbortSignal,
  {
    search,
    threat: pause,
    minWin = 0,
    fresh = false,
  }: { search: Search; threat: Search; minWin?: number; fresh?: boolean } = {
    search: { ...BUDGET.refine, choices: 2 },
    threat: BUDGET.threat,
  },
): Promise<RefinedMove | null> {
  const before = await engine.evaluate({ fen: move.before, signal, fresh, ...search })
  const [best, second = null] = before.lines
    .map((line) => refinedLine(move.before, line))
    .filter((line) => line !== null)
  // 走之前就快输了的不再往下算
  if (!best || best.win < minWin) return null
  if (best.uci[0] === move.uci)
    return { ply: move.ply, best, second, played: best, threat: null, loss: 0 }
  let played: RefinedLine
  if (end)
    played = {
      san: [move.san],
      uci: [move.uci],
      win: end === 'checkmate' ? 100 : 50,
      score: end === 'checkmate' ? { kind: 'mate', value: 1 } : { kind: 'cp', value: 0 },
    }
  else {
    const after = await engine.evaluate({ fen: move.after, signal, ...search, choices: 1 })
    const reply = after.lines[0]
    if (!reply) return null
    // 对手已被将死的情况在 end 里处理，这里的 mate 0 不会出现
    const score = flip(reply.score)
    const rest = verifiedLine(move.after, reply.moves)
    played = {
      san: [move.san, ...rest.san],
      uci: [move.uci, ...rest.uci],
      win: 100 - winChance(reply.score),
      score,
    }
  }
  const loss = Math.max(0, best.win - played.win)
  const pass = isMistake(loss) ? passFen(move.before) : null
  const answer = pass
    ? (await engine.evaluate({ fen: pass, signal, ...pause })).lines[0]
    : undefined
  const threat = pass && answer ? refinedLine(pass, answer) : null
  return { ply: move.ply, best, second, played, threat, loss }
}

/**
 * 单局两段计算：先把每个局面轻算一遍得到胜率曲线，再精算 side 一方损失最大的 8–14 步。
 * 从 progress 接着算，每完成一步回调一次；signal 取消时立即抛出取消原因，已完成的步不丢。
 */
export async function analyzeGame(
  game: ParsedGame,
  side: Side,
  progress: AnalysisProgress,
  engine: AnalysisEngine,
  signal: AbortSignal,
  onProgress: (progress: AnalysisProgress) => void,
): Promise<AnalysisProgress> {
  let current = progress
  const update = (next: AnalysisProgress) => {
    signal.throwIfAborted()
    current = next
    onProgress(next)
  }
  signal.throwIfAborted()

  for (let index = current.sweep.length; index <= game.moves.length; index += 1) {
    const started = performance.now()
    const mover: Side =
      game.moves[index]?.side ?? (game.moves.at(-1)?.side === 'white' ? 'black' : 'white')
    let position: SweptPosition
    if (index === game.moves.length && game.end)
      position = {
        white: game.end === 'draw' ? 50 : forWhite(0, mover),
        best: null,
      }
    else {
      const fen = game.moves[index]?.before ?? game.moves.at(-1)?.after ?? game.startFen
      const { lines, bestMove } = await engine.evaluate({ fen, signal, ...BUDGET.sweep })
      const line = lines[0]
      // 没有分数（极少见，例如时间极短）时沿用上一个局面，曲线不断开
      const white = line
        ? forWhite(winChance(line.score), mover)
        : (current.sweep.at(-1)?.white ?? 50)
      position = { white, best: bestMove }
    }
    update({
      ...current,
      sweep: [...current.sweep, position],
      sweepMs: current.sweepMs + performance.now() - started,
    })
  }

  for (const move of pickCandidates(game, current.sweep, side)) {
    if (current.refined[move.ply]) continue
    const started = performance.now()
    const refined = await measureMove(move, endAfter(game, move), engine, signal)
    if (!refined) continue
    update({
      ...current,
      refined: { ...current.refined, [move.ply]: refined },
      refineMs: current.refineMs + performance.now() - started,
    })
  }
  return current
}

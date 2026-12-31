import {
  type AnalysisEngine,
  BUDGET,
  endAfter,
  isMistake,
  MISTAKE_LOSS,
  measureMove,
  type RefinedMove,
  type Search,
} from '../analysis/analyze.ts'
import { type Context, type Habit, mistakeFacts } from '../facts/facts.ts'
import type { GameMove, ParsedGame, Side } from '../game/pgn.ts'

/** 走之前胜率低于这个值的不计：已经输定的局面里，怎么走都说明不了习惯 */
export const MIN_WIN = 15

export interface ScannedMistake {
  readonly refined: RefinedMove
  readonly habit: Habit | 'UNCLEAR'
  readonly contexts: readonly Context[]
}

/** 一盘的快扫结果：只有玩家自己的失误 */
export interface GameScan {
  readonly mistakes: readonly ScannedMistake[]
  /** 轻扫说不清或刚过门槛、多花算力复核的步：复核几步、其中说不清的有几步、因此说清几步、其实不算失误的几步 */
  readonly clarified: {
    readonly asked: number
    readonly unclear: number
    readonly explained: number
    readonly dropped: number
  }
  /** 这一盘用了多少毫秒 */
  readonly ms: number
}

/** 轻扫的误差有几个百分点：损失只比门槛多这么一点的，不管归到哪类都要复核 */
const NEAR = 3
/** 每盘最多复核几步，从损失最大的开始 */
const MAX_CLARIFY = 10

/**
 * 只看玩家自己的走法，每步一到三次轻搜索：走对了就不再往下算，走错了才看对手怎么惩罚、
 * 威胁是不是早就在；说不清的和刚过门槛的再复核一次。比单局复盘浅，够用来比较六类毛病；进练习的题另外精算。
 * 每盘从清空的引擎开始：结论只由这盘棋决定，与先扫了哪几盘无关。
 */
export async function scanGame(
  game: ParsedGame,
  side: Side,
  engine: AnalysisEngine,
  signal: AbortSignal,
): Promise<GameScan> {
  const started = performance.now()
  let fresh = true
  const measure = async (move: GameMove, budget: Search): Promise<ScannedMistake | null> => {
    const refined = await measureMove(move, endAfter(game, move), engine, signal, {
      search: budget,
      threat: budget,
      minWin: MIN_WIN,
      fresh,
    })
    fresh = false
    if (!refined || !isMistake(refined.loss)) return null
    const facts = mistakeFacts(game, refined)
    return facts && { refined, habit: facts.habit, contexts: facts.contexts }
  }
  const mistakes = new Map<number, ScannedMistake>()
  for (const move of game.moves) {
    if (move.side !== side || move.forced) continue
    const found = await measure(move, BUDGET.report.scan)
    if (found) mistakes.set(move.ply, found)
  }
  const doubtful = [...mistakes.values()]
    .filter(({ habit, refined }) => habit === 'UNCLEAR' || refined.loss <= MISTAKE_LOSS + NEAR)
    .sort((a, b) => b.refined.loss - a.refined.loss)
    .slice(0, MAX_CLARIFY)
  let explained = 0
  let dropped = 0
  for (const { refined, habit } of doubtful) {
    const move = game.moves[refined.ply - 1]
    if (!move) continue
    const found = await measure(move, BUDGET.report.clarify)
    if (!found) {
      mistakes.delete(move.ply)
      dropped += 1
      continue
    }
    mistakes.set(move.ply, found)
    if (habit === 'UNCLEAR' && found.habit !== 'UNCLEAR') explained += 1
  }
  signal.throwIfAborted()
  return {
    mistakes: [...mistakes.values()],
    clarified: {
      asked: doubtful.length,
      unclear: doubtful.filter(({ habit }) => habit === 'UNCLEAR').length,
      explained,
      dropped,
    },
    ms: performance.now() - started,
  }
}

import {
  type AnalysisEngine,
  BUDGET,
  endAfter,
  isMistake,
  measureMove,
  type RefinedMove,
  type Search,
} from '../analysis/analyze.ts'
import { mistakeFacts } from '../facts/facts.ts'
import type { GameMove, ParsedGame } from '../game/pgn.ts'
import { MIN_WIN } from './scan.ts'
import type { HabitTotal, ScannedGames } from './verdict.ts'

export const PUZZLES = 5
/** 最好的走法要比第二好的强这么多，答案才唯一到能当题 */
export const PUZZLE_GAP = 15
/** 分差离门槛这么近时，换更大的算力再确认一次 */
const NEAR_GAP = 5
/** 最多精算几步：找不满 5 题时到此为止 */
const MAX_CHECKS = 36

/** 精算后仍属于头号毛病的一步 */
export interface Confirmed {
  readonly hash: string
  readonly refined: RefinedMove
}

const gapOf = ({ best, second }: RefinedMove) => (second ? best.win - second.win : 0)
export const isPuzzle = (refined: RefinedMove) => gapOf(refined) >= PUZZLE_GAP

/** 由易到难：先是吃子或将军这类看得见的，再按答案有多突出 */
export function byDifficulty(a: Confirmed, b: Confirmed): number {
  const quiet = ({ refined }: Confirmed) => Number(!/[x+#]/.test(refined.best.san[0] ?? ''))
  const gap = ({ refined: { best, second } }: Confirmed) => best.win - (second?.win ?? 0)
  return quiet(a) - quiet(b) || gap(b) - gap(a)
}

/** 每盘最多一题 */
export const puzzlesOf = (confirmed: readonly Confirmed[]): Confirmed[] => {
  const seen = new Set<string>()
  return confirmed
    .filter(({ refined }) => isPuzzle(refined))
    .filter(({ hash }) => !seen.has(hash) && seen.add(hash))
    .slice(0, PUZZLES)
    .sort(byDifficulty)
}

/**
 * 快扫只用来排名；要给人看的证据和题目逐步精算一遍，毛病变了或不再是失误的丢掉。
 * 先看每盘最重的一次，不够再到还没出题的对局里看同一毛病的其余失误，凑够 5 题就停。
 * 每一步都从清空的引擎开始算，所以结果不受先后影响。
 */
export async function confirmTop(
  games: ScannedGames,
  { habit, worst }: HabitTotal,
  gameOf: (hash: string) => ParsedGame | undefined,
  engine: AnalysisEngine,
  signal: AbortSignal,
): Promise<Confirmed[]> {
  const spares = games
    .flatMap(({ hash, mistakes }) => mistakes.map((mistake) => ({ ...mistake, hash })))
    .filter(
      (found) =>
        found.habit === habit &&
        !worst.some(
          ({ hash, refined }) => hash === found.hash && refined.ply === found.refined.ply,
        ),
    )
    .sort((a, b) => b.refined.loss - a.refined.loss)
  const measure = (game: ParsedGame, move: GameMove, search: Search) =>
    measureMove(move, endAfter(game, move), engine, signal, {
      search: { ...search, choices: 2 },
      threat: search,
      minWin: MIN_WIN,
      fresh: true,
    })
  const confirmed: Confirmed[] = []
  let checks = 0
  for (const { hash, refined } of [...worst, ...spares]) {
    const puzzles = puzzlesOf(confirmed)
    if (puzzles.length >= PUZZLES || checks >= MAX_CHECKS) break
    if (puzzles.some((puzzle) => puzzle.hash === hash)) continue
    const game = gameOf(hash)
    const move = game?.moves[refined.ply - 1]
    if (!game || !move) continue
    checks += 1
    let measured = await measure(game, move, BUDGET.report.confirm)
    if (measured && Math.abs(gapOf(measured) - PUZZLE_GAP) <= NEAR_GAP)
      measured = await measure(game, move, BUDGET.report.recheck)
    if (!measured || !isMistake(measured.loss)) continue
    if (mistakeFacts(game, measured)?.habit === habit) confirmed.push({ hash, refined: measured })
  }
  signal.throwIfAborted()
  return confirmed
}

const MAX_EVIDENCE = 5

/** 给人看的证据：不同对局，从重到轻。精算前先用快扫的结果 */
export function evidenceOf(top: HabitTotal, confirmed: readonly Confirmed[] | null): Confirmed[] {
  const seen = new Set<string>()
  return [...(confirmed ?? top.worst)]
    .sort((a, b) => b.refined.loss - a.refined.loss)
    .filter(({ hash }) => !seen.has(hash) && seen.add(hash))
    .slice(0, MAX_EVIDENCE)
}

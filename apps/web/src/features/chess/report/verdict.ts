import type { Habit } from '../facts/facts.ts'
import { MIN_GAMES } from '../limits.ts'
import { MIN_WIN, type ScannedMistake } from './scan.ts'

export { MIN_GAMES }

/** 前两名差距小于这个比例算接近 */
const CLOSE_GAP = 0.15

/** 一盘里的一步失误 */
export interface Found extends ScannedMistake {
  readonly hash: string
}

export interface HabitTotal {
  readonly habit: Habit
  /** 每盘只取最重一次，胜率损失加总 */
  readonly cost: number
  /** 每盘最重的一次，从重到轻；长度就是出现的盘数 */
  readonly worst: readonly Found[]
}

export interface Verdict {
  /** 代价从高到低；没出现的毛病不列 */
  readonly ranking: readonly HabitTotal[]
  /** 头号毛病；出现的盘数不够时为 null */
  readonly top: HabitTotal | null
  /** 与头号差距不到 15% 的第二名 */
  readonly runnerUp: HabitTotal | null
  /** 代价最大的三步，不分毛病：没有结论时给用户看 */
  readonly costliest: readonly Found[]
  /** 失误总数，以及其中说不清原因的 */
  readonly mistakes: number
  readonly unclear: number
}

export type ScannedGames = readonly {
  readonly hash: string
  readonly mistakes: readonly ScannedMistake[]
}[]

const byLoss = (a: Found, b: Found) => b.refined.loss - a.refined.loss

/**
 * 找头号毛病。防偏的规则：走之前已经快输的不计；同一盘同一毛病只取最重一次，
 * 免得一盘乱局左右结论；头号必须在至少 4 盘里出现过。
 */
export function verdict(games: ScannedGames): Verdict {
  const all: Found[] = games.flatMap(({ hash, mistakes }) =>
    mistakes
      .filter(({ refined }) => refined.best.win >= MIN_WIN)
      .map((mistake) => ({ ...mistake, hash })),
  )
  const totals = new Map<Habit, Map<string, Found>>()
  for (const found of all) {
    if (found.habit === 'UNCLEAR') continue
    const worst = totals.get(found.habit) ?? new Map<string, Found>()
    totals.set(found.habit, worst)
    const known = worst.get(found.hash)
    if (!known || byLoss(found, known) < 0) worst.set(found.hash, found)
  }
  const ranking = [...totals]
    .map(([habit, worst]): HabitTotal => {
      const list = [...worst.values()].sort(byLoss)
      return { habit, worst: list, cost: list.reduce((sum, { refined }) => sum + refined.loss, 0) }
    })
    .sort((a, b) => b.cost - a.cost)
  const [first, second] = ranking
  const top = first && first.worst.length >= MIN_GAMES ? first : null
  return {
    ranking,
    top,
    runnerUp: top && second && (top.cost - second.cost) / top.cost < CLOSE_GAP ? second : null,
    costliest: [...all].sort(byLoss).slice(0, 3),
    mistakes: all.length,
    unclear: all.filter(({ habit }) => habit === 'UNCLEAR').length,
  }
}

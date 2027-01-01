import { ANALYSIS_VERSION, type AnalysisEngine } from '../analysis/analyze.ts'
import { RULES_VERSION } from '../facts/facts.ts'
import { FIRST_LOOK } from '../limits.ts'
import { gameOf, type ReportGame } from './games.ts'
import { type Confirmed, confirmTop } from './puzzles.ts'
import { type GameScan, scanGame } from './scan.ts'
import { type ScannedGames, type Verdict, verdict } from './verdict.ts'

export { FIRST_LOOK }

/** 报告里存着按规则归好的类，所以算力或规则变了都要重算；单盘只存引擎结果，不受规则影响 */
export const REPORT_VERSION = `rules-${RULES_VERSION}:${ANALYSIS_VERSION}`

/** 一份 30 局报告：对局、逐盘快扫结果与精算过的题。能存、能从中间接着算 */
export interface SavedReport {
  readonly player: string
  /** 最近的在前 */
  readonly games: readonly ReportGame[]
  /** 棋谱读不出来或太短而没算进去的盘数 */
  readonly skipped: number
  readonly scans: Readonly<Record<string, GameScan>>
  /** 头号毛病精算后的结果；还没算到为 null */
  readonly confirmed: readonly Confirmed[] | null
  readonly confirmMs: number
  /** 用户按了停止；重新打开时不自动接着算 */
  readonly stopped: boolean
  readonly version: string
}

export const freshReport = ({
  player,
  games,
  skipped,
}: Pick<SavedReport, 'player' | 'games' | 'skipped'>): SavedReport => ({
  player,
  games,
  skipped,
  scans: {},
  confirmed: null,
  confirmMs: 0,
  stopped: false,
  version: REPORT_VERSION,
})

/** 存下来的报告版本不对就作废，只留对局重新算 */
export const currentReport = (report: SavedReport): SavedReport =>
  report.version === REPORT_VERSION ? report : freshReport(report)

/** 已经扫完的对局，按报告里的顺序 */
const scanned = ({ games, scans }: SavedReport): ScannedGames =>
  games.flatMap(({ hash }) => {
    const scan = scans[hash]
    return scan ? [{ hash, mistakes: scan.mistakes }] : []
  })

export type Stage = 'reading' | 'first' | 'final'

/** 现在能下什么结论：不满 10 局不下；满 10 局按最近 10 局给初判，中途不跳动；全扫完给终判 */
export function conclusion(report: SavedReport): {
  readonly stage: Stage
  readonly scanned: number
  readonly verdict: Verdict | null
} {
  const done = scanned(report)
  const total = report.games.length
  if (done.length === total) return { stage: 'final', scanned: total, verdict: verdict(done) }
  if (done.length < FIRST_LOOK) return { stage: 'reading', scanned: done.length, verdict: null }
  return { stage: 'first', scanned: done.length, verdict: verdict(done.slice(0, FIRST_LOOK)) }
}

/** 冷算用时：首批 10 局与全部，只算真正在算的时间 */
export function scanTimes({ games, scans, confirmMs }: SavedReport): {
  readonly first: number
  readonly all: number
} {
  const times = games.map(({ hash }) => scans[hash]?.ms ?? 0)
  const sum = (list: readonly number[]) => list.reduce((total, ms) => total + ms, 0)
  return { first: sum(times.slice(0, FIRST_LOOK)), all: sum(times) + confirmMs }
}

/**
 * 逐盘快扫，再精算头号毛病的证据与题目。每完成一盘回调一次；
 * 取消时抛出取消原因，扫完的盘不丢。
 */
export async function runReport(
  report: SavedReport,
  engine: AnalysisEngine,
  signal: AbortSignal,
  onProgress: (report: SavedReport) => void,
): Promise<SavedReport> {
  let current = report
  const update = (change: Partial<SavedReport>) => {
    signal.throwIfAborted()
    current = { ...current, ...change }
    onProgress(current)
  }
  for (const entry of report.games) {
    if (current.scans[entry.hash]) continue
    const scan = await scanGame(gameOf(entry), entry.side, engine, signal)
    update({ scans: { ...current.scans, [entry.hash]: scan } })
  }
  if (current.confirmed === null) {
    const started = performance.now()
    const games = scanned(current)
    const { top } = verdict(games)
    const find = (hash: string) => {
      const entry = report.games.find((game) => game.hash === hash)
      return entry && gameOf(entry)
    }
    const confirmed = top ? await confirmTop(games, top, find, engine, signal) : []
    update({ confirmed, confirmMs: performance.now() - started })
  }
  return current
}

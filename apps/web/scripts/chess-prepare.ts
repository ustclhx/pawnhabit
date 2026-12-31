/**
 * 用网站同一套引擎与规则提前算好示例：3 盘单局复盘、1 份公开 30 局报告，写进 data/prepared-*.json。
 * 只按搜索局面数限制、不限时间，结果与机器快慢无关；改了算力、规则或示例后重跑。
 *
 *   node apps/web/scripts/chess-prepare.ts [--check] && npx biome check --write apps/web/src/features/chess/data
 *
 * --check 不写文件：照网页的做法，用一个引擎从头连着算完 30 局，核对与已提交的那份逐步相同。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import {
  ANALYSIS_VERSION,
  type AnalysisEngine,
  analyzeGame,
  EMPTY_PROGRESS,
} from '../src/features/chess/analysis/analyze.ts'
import { parseGame, splitGames } from '../src/features/chess/game/pgn.ts'
import { gameOf, reportGame, sideOf } from '../src/features/chess/report/games.ts'
import { puzzlesOf } from '../src/features/chess/report/puzzles.ts'
import {
  conclusion,
  freshReport,
  runReport,
  type SavedReport,
} from '../src/features/chess/report/report.ts'
import { type GameScan, scanGame } from '../src/features/chess/report/scan.ts'
import { createNodeEngine } from './chess-engine-node.ts'

const PLAYER = 'LOHI_01'
const file = (name: string) => new URL(`../src/features/chess/data/${name}`, import.meta.url)
const { signal } = new AbortController()

/** 胜率保留两位小数，时间清零：文件小，重跑时没有无关改动 */
const rounded = (item: unknown) => (typeof item === 'number' ? Math.round(item * 100) / 100 : item)
const write = (name: string, value: unknown) =>
  writeFileSync(
    file(name),
    `${JSON.stringify(value, (key, item) =>
      ['ms', 'sweepMs', 'refineMs', 'confirmMs'].includes(key) ? 0 : rounded(item),
    )}\n`,
  )

/**
 * 每个任务用一个全新的引擎。报告的计算本来就在每盘、每道题前清空引擎，
 * 所以分开并行算与用户现场用一个引擎连着算，结果相同（--check 会核对）。
 */
async function withEngine<T>(task: (engine: AnalysisEngine) => Promise<T>): Promise<T> {
  const engine = createNodeEngine()
  try {
    return await task({
      evaluate: ({ moveTimeMs: _, ...request }) =>
        engine.evaluate({ ...request, timeoutMs: 120_000 }),
    })
  } finally {
    engine.release()
  }
}

const games: Record<string, unknown> = {}
const scans: Record<string, GameScan> = {}
const report = freshReport({
  player: PLAYER,
  skipped: 0,
  games: splitGames(readFileSync(file('sample-30-games.pgn'), 'utf8')).flatMap((pgn) => {
    const side = sideOf(pgn, PLAYER)
    const game = side && reportGame(pgn, side)
    return game ? [game] : []
  }),
})
/** 去掉用时，按写进文件的精度比较 */
const plain = ({ scans, confirmed }: SavedReport) =>
  JSON.stringify({ scans, confirmed }, (key, item) => (key === 'ms' ? 0 : rounded(item)))
if (process.argv.includes('--check')) {
  const known: SavedReport = JSON.parse(readFileSync(file('prepared-report.json'), 'utf8'))
  const engine = createNodeEngine()
  const started = performance.now()
  const cold = await runReport(report, engine, signal, ({ scans }) =>
    process.stdout.write(`\r${Object.keys(scans).length}/${report.games.length}`),
  )
  engine.release()
  const same = plain(cold) === plain(known)
  const { verdict: result } = conclusion(cold)
  console.log(
    `\n${((performance.now() - started) / 1000).toFixed(0)} 秒；头号 ${result?.top?.habit}，说不清 ${result?.unclear}/${result?.mistakes}，合格题 ${puzzlesOf(cold.confirmed ?? []).length}；${same ? '与提交的样板逐步相同' : '与提交的样板不同'}`,
  )
  process.exit(same ? 0 : 1)
}
const tasks = [
  ...Object.entries({
    '800-1100': 'sample-1-800-1100.pgn',
    '1100-1400': 'sample-2-1100-1400.pgn',
    '1400-1600': 'sample-3-1400-1600.pgn',
  }).map(([id, name]) => async () => {
    const game = parseGame(readFileSync(file(name), 'utf8'))
    games[id] = await withEngine(async (engine) => {
      let progress = EMPTY_PROGRESS
      for (const side of ['white', 'black'] as const)
        progress = await analyzeGame(game, side, progress, engine, signal, () => {})
      return progress
    })
  }),
  ...report.games.map((entry) => async () => {
    scans[entry.hash] = await withEngine((engine) =>
      scanGame(gameOf(entry), entry.side, engine, signal),
    )
  }),
]
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let task = tasks.shift(); task; task = tasks.shift()) await task()
  }),
)
const sorted = Object.fromEntries(report.games.map(({ hash }) => [hash, scans[hash] as GameScan]))
const finished = await withEngine((engine) =>
  runReport({ ...report, scans: sorted }, engine, signal, () => {}),
)
write('prepared-games.json', { version: ANALYSIS_VERSION, games })
write('prepared-report.json', finished)
const { verdict } = conclusion(finished)
for (const { habit, cost, worst } of verdict?.ranking ?? [])
  console.log(`${habit}：${worst.length} 盘，合计 ${cost.toFixed(0)}`)
console.log(`头号 ${verdict?.top?.habit}，接近的第二名 ${verdict?.runnerUp?.habit ?? '无'}`)
console.log(
  `失误 ${verdict?.mistakes}，说不清 ${verdict?.unclear}，精算确认 ${finished.confirmed?.length}，合格题 ${puzzlesOf(finished.confirmed ?? []).length}`,
)

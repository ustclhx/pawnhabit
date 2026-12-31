import {
  ANALYSIS_VERSION,
  type AnalysisProgress,
  EMPTY_PROGRESS,
  type RefinedMove,
} from '../analysis/analyze.ts'
import { loadExampleReport } from '../data/samples.ts'
import type { Band } from '../game/bands.ts'
import type { Side } from '../game/pgn.ts'
import { forgetGames } from '../report/games.ts'
import { currentReport, type SavedReport } from '../report/report.ts'

/** 一盘棋的本地存档：棋谱、选择与算到哪了。只存在这台设备的浏览器里 */
export interface SavedGame {
  readonly hash: string
  readonly pgn: string
  readonly side: Side
  readonly band: Band
  readonly progress: AnalysisProgress
  /** 示例：结果随网站提前算好，不是这台设备算的 */
  readonly prepared?: boolean
  /** 用户按了停止；重新打开时不自动接着算 */
  readonly stopped: boolean
  readonly version: string
  readonly updatedAt: number
}

const DATABASE = 'chess-analysis'
/** 打开过的对局按棋谱指纹存；30 局报告只留最近一份 */
const STORES = { games: 'hash', reports: 'id' } as const
type Store = keyof typeof STORES

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 2)
    request.onupgradeneeded = () => {
      for (const [name, keyPath] of Object.entries(STORES))
        if (!request.result.objectStoreNames.contains(name))
          request.result.createObjectStore(name, { keyPath })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function run<T>(
  name: Store,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await openDatabase()
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(name, mode)
      const request = action(transaction.objectStore(name))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
  } finally {
    database.close()
  }
}

/** 算法版本变了，旧结果作废，棋谱与选择保留 */
const current = (game: SavedGame): SavedGame =>
  game.version === ANALYSIS_VERSION
    ? game
    : { ...game, version: ANALYSIS_VERSION, progress: EMPTY_PROGRESS, prepared: false }

export const saveGame = (game: SavedGame) => run('games', 'readwrite', (store) => store.put(game))

export async function loadGame(hash: string): Promise<SavedGame | null> {
  const game = await run<SavedGame | undefined>('games', 'readonly', (store) => store.get(hash))
  return game ? current(game) : null
}

/** 最近打开的一盘 */
export async function latestGame(): Promise<SavedGame | null> {
  const games = await run<SavedGame[]>('games', 'readonly', (store) => store.getAll())
  const latest = games.sort((a, b) => b.updatedAt - a.updatedAt)[0]
  return latest ? current(latest) : null
}

const LATEST = 'latest'
/** 当前的报告。本地存不了时，页面之间靠它传 */
let recent: SavedReport | null = null

export async function saveReport(report: SavedReport): Promise<void> {
  recent = report
  await run('reports', 'readwrite', (store) => store.put({ ...report, id: LATEST }))
}

/** 最近一份 30 局报告；算力或规则版本变了就只留对局，重新算 */
export async function loadReport(): Promise<SavedReport | null> {
  if (recent) return recent
  const report = await run<SavedReport | undefined>('reports', 'readonly', (store) =>
    store.get(LATEST),
  ).catch(() => undefined)
  recent = report ? currentReport(report) : null
  return recent
}

/** 报告里的一盘：先找这台设备上的报告，再找示例报告，最后找以前单独打开过的对局 */
export async function findGame(
  hash: string,
  ply?: number,
): Promise<{ pgn: string; side: Side; refined: RefinedMove | null } | null> {
  for (const load of [loadReport, loadExampleReport]) {
    const report = await load()
    const entry = report?.games.find((game) => game.hash === hash)
    if (!report || !entry) continue
    const refined =
      report.confirmed?.find((item) => item.hash === hash && item.refined.ply === ply)?.refined ??
      report.scans[hash]?.mistakes.find((item) => item.refined.ply === ply)?.refined ??
      null
    return { pgn: entry.pgn, side: entry.side, refined }
  }
  const saved = await loadGame(hash).catch(() => null)
  return saved && { pgn: saved.pgn, side: saved.side, refined: null }
}

/** 删掉本站在这台设备上存的全部对局与报告 */
export async function clearSession(): Promise<void> {
  recent = null
  forgetGames()
  await run('games', 'readwrite', (store) => store.clear())
  await run('reports', 'readwrite', (store) => store.clear())
}

import type { SavedReport } from '../report/report.ts'
import report from './prepared-report.json'

/** Lichess 玩家 LOHI_01 的 30 盘公开对局，结果由 scripts/chess-prepare.ts 提前算好 */
export const PREPARED_REPORT = report as unknown as SavedReport

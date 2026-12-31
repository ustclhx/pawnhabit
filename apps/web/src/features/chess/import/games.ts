import type { Platform, Side } from '../game/pgn.ts'

/** 导入接口返回的一盘棋；浏览器与服务端共用 */
export interface ImportedGame {
  readonly id: string
  /** 结束时间，毫秒 */
  readonly endedAt: number
  /** 查询的玩家执哪一方 */
  readonly side: Side
  readonly opponent: string
  readonly outcome: 'win' | 'loss' | 'draw'
  /** 如 `rapid`、`blitz` */
  readonly speed: string
  readonly pgn: string
}

export interface ImportResponse {
  readonly platform: Platform
  readonly username: string
  readonly games: readonly ImportedGame[]
}

export const IMPORT_PATH = '/api/chess/import'
export const PLATFORM_NAMES: Record<Platform, string> = {
  'chess.com': 'Chess.com',
  lichess: 'Lichess',
}
export const isPlatform = (value: unknown): value is Platform =>
  value === 'chess.com' || value === 'lichess'

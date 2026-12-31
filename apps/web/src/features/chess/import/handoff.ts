import type { Platform } from '../game/pgn.ts'

/** 用户要打开的对局：粘贴的棋谱，或某个平台的用户名 */
export type GameRequest =
  | { readonly kind: 'pgn'; readonly pgn: string }
  | { readonly kind: 'user'; readonly platform: Platform; readonly username: string }

let waiting: GameRequest | null = null

/** 首页把选择交给复盘页。棋谱不进地址栏，所以不走网址参数 */
export function handOver(request: GameRequest): void {
  waiting = request
}

/** 取走后清空，刷新或返回时不重复打开 */
export function takeRequest(): GameRequest | null {
  const request = waiting
  waiting = null
  return request
}

import { PgnError } from '../game/pgn.ts'
import { IMPORT_PATH, type ImportResponse } from './games.ts'
import type { GameRequest } from './handoff.ts'

export const NETWORK_ERROR = 'We could not load the games. Check your connection and try again.'

/** 向本站的导入接口要一位玩家最近的对局；失败时抛出可以直接给用户看的说明 */
export async function fetchGames(
  { platform, username }: Extract<GameRequest, { kind: 'user' }>,
  signal: AbortSignal,
): Promise<ImportResponse> {
  const query = new URLSearchParams({ platform, username })
  const response = await fetch(`${IMPORT_PATH}?${query}`, { signal })
  const body = (await response.json()) as ImportResponse & { error?: { message?: string } }
  if (!response.ok) throw new PgnError(body.error?.message ?? NETWORK_ERROR)
  return body
}

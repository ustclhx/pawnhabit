import { isRushed } from '../facts/facts.ts'
import {
  type ParsedGame,
  PgnError,
  PositionError,
  parseGame,
  type Side,
  sameGame,
  splitGames,
} from '../game/pgn.ts'

/** 一份报告最多看几盘 */
export const REPORT_GAMES = 30
/** 不到 5 回合就结束的多半是掉线或放弃，不算一盘 */
const MIN_PLIES = 10

/** 报告里的一盘：棋谱原文加上不用引擎就能知道的事 */
export interface ReportGame {
  readonly hash: string
  readonly pgn: string
  readonly side: Side
  readonly opponent: string
  /** 玩家在这一盘的等级分 */
  readonly rating: number | null
  readonly outcome: 'win' | 'loss' | 'draw' | null
  readonly date: string | null
  readonly opening: string | null
  /** 玩家有几步是在时间不多时匆忙走的；棋谱没有棋钟时为 null */
  readonly rushed: number | null
}

const parsed = new Map<string, ParsedGame>()

/** 同一盘只解析一次 */
export function gameOf({ hash, pgn }: Pick<ReportGame, 'hash' | 'pgn'>): ParsedGame {
  const known = parsed.get(hash)
  if (known) return known
  const game = parseGame(pgn)
  parsed.set(hash, game)
  return game
}

/** 清除本机数据时，读过的棋谱也一并忘掉 */
export const forgetGames = () => parsed.clear()

/** 同一盘贴了几次只算一次 */
export const uniqueGames = (games: readonly ReportGame[]): ReportGame[] =>
  games.filter(
    (game, index) =>
      !games.slice(0, index).some((earlier) => sameGame(gameOf(earlier), gameOf(game))),
  )

const WINNERS: Readonly<Record<string, Side | 'draw'>> = {
  '1-0': 'white',
  '0-1': 'black',
  '1/2-1/2': 'draw',
}

/** 读一盘；太短的返回 null，读不出来时抛 PgnError */
export function reportGame(pgn: string, side: Side): ReportGame | null {
  const game = parseGame(pgn)
  if (game.moves.length < MIN_PLIES) return null
  parsed.set(game.hash, game)
  const mine = game.moves.filter((move) => move.side === side)
  const winner = WINNERS[game.result]
  return {
    hash: game.hash,
    pgn,
    side,
    opponent: game[side === 'white' ? 'black' : 'white'].name,
    rating: game[side].rating,
    outcome:
      winner === undefined ? null : winner === 'draw' ? 'draw' : winner === side ? 'win' : 'loss',
    date: game.date,
    opening: game.opening,
    rushed: mine.some(({ clock }) => clock !== null)
      ? mine.filter((move) => isRushed(game, move)).length
      : null,
  }
}

/**
 * 逐盘读，每盘之间让出主线程，手机上页面不卡住。
 * 一盘都没读成时 reason 说明原因：有引擎不能算的局面就说第一个，否则各盘原因相同才说；为 null 时只能笼统提示。
 */
export async function readGames(
  list: readonly { readonly pgn: string; readonly side: Side | null }[],
  signal: AbortSignal,
): Promise<{ games: ReportGame[]; skipped: number; reason: string | null }> {
  const games: ReportGame[] = []
  const failures: (PgnError | null)[] = []
  for (const { pgn, side } of list.slice(0, REPORT_GAMES)) {
    await new Promise((resolve) => setTimeout(resolve))
    signal.throwIfAborted()
    try {
      const game = side && reportGame(pgn, side)
      if (game) games.push(game)
      else failures.push(null)
    } catch (cause) {
      if (!(cause instanceof PgnError)) throw cause
      failures.push(cause)
    }
  }
  const reasons = new Set(failures.map((failure) => failure?.message ?? null))
  const refused = failures.find((failure) => failure instanceof PositionError)
  const [only = null] = reasons.size === 1 ? reasons : []
  return { games: uniqueGames(games), skipped: failures.length, reason: refused?.message ?? only }
}

const header = (pgn: string, name: string) =>
  new RegExp(`^\\[${name} "([^"]*)"\\]`, 'm').exec(pgn)?.[1]?.trim() ?? ''

export interface PastedGames {
  readonly pgns: readonly string[]
  /** 每一盘都出现的名字：只有一个就是玩家本人，有几个就要问 */
  readonly players: readonly string[]
  /** 至少有一盘写了棋手名字；一盘都没有时多半不是棋谱 */
  readonly named: boolean
}

/** 粘贴的多盘棋谱：认出玩家是谁，靠的是每盘都有他 */
export function pastedGames(text: string): PastedGames {
  const pgns = splitGames(text)
  const names = pgns.map((pgn) => [header(pgn, 'White'), header(pgn, 'Black')])
  const [first = []] = names
  const players = first.filter(
    (name) =>
      name && names.every((pair) => pair.some((item) => item.toLowerCase() === name.toLowerCase())),
  )
  return { pgns, players: [...new Set(players)], named: names.flat().some(Boolean) }
}

/** 这位玩家在这一盘执哪一方；没有他时返回 null */
export function sideOf(pgn: string, player: string): Side | null {
  const name = player.toLowerCase()
  if (header(pgn, 'White').toLowerCase() === name) return 'white'
  return header(pgn, 'Black').toLowerCase() === name ? 'black' : null
}

interface Tally {
  readonly games: number
  readonly win: number
  readonly loss: number
  readonly draw: number
}

export interface Summary {
  readonly all: Tally
  readonly white: Tally
  readonly black: Tally
  /** 最常下的开局，最多 4 个 */
  readonly openings: readonly (Tally & { readonly name: string })[]
  /** 有棋钟的对局数，以及其中匆忙走过的盘数；都没有棋钟时为 null */
  readonly clock: { readonly games: number; readonly rushed: number } | null
}

const tally = (games: readonly ReportGame[]): Tally => {
  const count = (outcome: ReportGame['outcome']) =>
    games.filter((game) => game.outcome === outcome).length
  return { games: games.length, win: count('win'), loss: count('loss'), draw: count('draw') }
}

/** 不用引擎的统计：胜负、开局、时间 */
export function summarize(games: readonly ReportGame[]): Summary {
  const openings = new Map<string, ReportGame[]>()
  for (const game of games)
    if (game.opening) openings.set(game.opening, [...(openings.get(game.opening) ?? []), game])
  const timed = games.filter(({ rushed }) => rushed !== null)
  return {
    all: tally(games),
    white: tally(games.filter(({ side }) => side === 'white')),
    black: tally(games.filter(({ side }) => side === 'black')),
    openings: [...openings]
      .map(([name, list]) => ({ name, ...tally(list) }))
      .sort((a, b) => b.games - a.games || a.name.localeCompare(b.name))
      .slice(0, 4),
    clock:
      timed.length > 0
        ? { games: timed.length, rushed: timed.filter(({ rushed }) => (rushed ?? 0) > 0).length }
        : null,
  }
}

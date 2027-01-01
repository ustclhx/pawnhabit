import { Chess, DEFAULT_POSITION } from 'chess.js'
import { legalMoves } from '../facts/exchange.ts'

export type Side = 'white' | 'black'
export type Platform = 'chess.com' | 'lichess'

export interface GameMove {
  /** 第几个半回合，从 1 起 */
  readonly ply: number
  readonly side: Side
  readonly san: string
  /** 引擎写法，如 `e2e4`、`e7e8q` */
  readonly uci: string
  readonly from: string
  readonly to: string
  readonly before: string
  readonly after: string
  /** 只有这一步能走 */
  readonly forced: boolean
  /** 走完后剩余秒数；棋谱没有记时为 null */
  readonly clock: number | null
  /** 这一步用了几秒；算不出时为 null */
  readonly spent: number | null
}

export interface Player {
  readonly name: string
  readonly rating: number | null
}

export interface ParsedGame {
  /** 棋谱内容的指纹，用作本地缓存的键 */
  readonly hash: string
  readonly platform: Platform | null
  readonly url: string | null
  readonly white: Player
  readonly black: Player
  readonly result: string
  readonly date: string | null
  readonly timeControl: string | null
  /** 开局名，只到大类：`Italian Game`；棋谱没写时为 null */
  readonly opening: string | null
  readonly startFen: string
  readonly moves: readonly GameMove[]
  /** 终局局面已分胜负或成和，不用引擎算 */
  readonly end: 'checkmate' | 'draw' | null
}

/** 棋谱读不出来；message 直接显示给用户 */
export class PgnError extends Error {
  override readonly name = 'PgnError'
}

/** 棋谱读得懂，但里面的局面不能交给引擎：原因具体、换一盘就能解决 */
export class PositionError extends PgnError {}

/** 单盘棋谱的长度上限：防止误粘大文件卡住页面 */
const MAX_PGN_LENGTH = 200_000

/** `[%clk 1:02:03.4]` → 秒 */
export function parseClock(comment: string): number | null {
  const match = /\[%clk\s+(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)\]/.exec(comment)
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : null
}

/** `600+5` → 基本时间与每步加秒；通信棋（`1/86400`）与分段时限没有单一棋钟，返回 null */
export function parseTimeControl(value: string | undefined): { base: number; inc: number } | null {
  const match = /^(\d+)(?:\+(\d+(?:\.\d+)?))?$/.exec(value ?? '')
  return match ? { base: Number(match[1]), inc: Number(match[2] ?? 0) } : null
}

/**
 * 棋谱指纹（53 位）。不用 crypto.subtle：手机经局域网地址打开本机 Demo 时不是安全来源，浏览器不提供它。
 * 只用来认出同一盘棋，不作安全用途。
 */
export function hashText(text: string): string {
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    a = Math.imul(a ^ code, 2654435761)
    b = Math.imul(b ^ code, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, '0')
}

const known = (value: string | undefined) => (value && !/^[?.*-]+$/.test(value) ? value : null)

function player(name: string | undefined, elo: string | undefined, fallback: string): Player {
  const rating = Number(elo)
  return {
    name: known(name) ?? fallback,
    rating: elo && Number.isInteger(rating) && rating > 0 ? rating : null,
  }
}

function origin(headers: Record<string, string>): Pick<ParsedGame, 'platform' | 'url'> {
  for (const value of [headers.Link, headers.Site]) {
    if (!value) continue
    if (value.toLowerCase() === 'chess.com') return { platform: 'chess.com', url: null }
    if (!URL.canParse(value)) continue
    const { protocol, hostname, href } = new URL(value)
    if (protocol !== 'https:') continue
    if (/^(?:www\.)?chess\.com$/.test(hostname)) return { platform: 'chess.com', url: href }
    if (hostname === 'lichess.org') return { platform: 'lichess', url: href }
  }
  return { platform: null, url: null }
}

/** 只有一种走法。用自带的小棋盘数：一次读 30 盘时比棋规库快十倍 */
function onlyMove(fen: string): boolean {
  const [move, ...rest] = legalMoves(fen, true)
  // 升变的四种选择在小棋盘里只算一种
  return move !== undefined && rest.length === 0 && new Chess(fen).moves().length === 1
}

/** Lichess 写在 Opening 里，冒号后是变例；Chess.com 只给开局页地址，取到大类名为止 */
export function openingName(headers: Record<string, string>): string | null {
  const name = known(headers.Opening)
  if (name) return name.split(':')[0]?.trim() ?? null
  const slug = /\/openings\/([A-Za-z0-9.-]+)$/.exec(headers.ECOUrl ?? '')?.[1]
  if (!slug) return null
  const words = slug.replace(/-\d.*$/, '').replaceAll('-', ' ')
  return /^.*?\b(?:Game|Defense|Opening|Attack|Gambit|System)\b/.exec(words)?.[0] ?? words
}

/** 一段文字里的多盘棋谱，按 [Event 开头切开 */
export const splitGames = (text: string): string[] =>
  text
    .replace(/\r\n?/g, '\n')
    .split(/\n(?=\[Event )/)
    .map((game) => game.trim())
    .filter(Boolean)

/**
 * 是不是同一盘：平台地址都有就看地址；否则看起始局面、逐手着法、双方名字与日期。
 * 指纹按棋谱原文算，只改注释就会变，不能拿来数「出现在几盘里」。
 */
export function sameGame(a: ParsedGame, b: ParsedGame): boolean {
  if (a.hash === b.hash) return true
  if (a.url && b.url) return a.url === b.url
  const known = <T>(one: T | null, two: T | null) => one === null || two === null || one === two
  return (
    a.startFen === b.startFen &&
    a.white.name.toLowerCase() === b.white.name.toLowerCase() &&
    a.black.name.toLowerCase() === b.black.name.toLowerCase() &&
    known(a.date, b.date) &&
    a.moves.length === b.moves.length &&
    a.moves.every(({ uci }, index) => uci === b.moves[index]?.uci)
  )
}

/**
 * 引擎拒绝的起始局面，返回原因；能算的返回 null。引擎收到这样的局面会直接退出，重试也没用。
 * 条件照抄引擎源码 position.cpp 的 Position::set，棋规库已经拦下的不再查。子力与将军只用看起始局面：合法着法不会让它们变得不合法。
 */
function refusedStart(fen: string): string | null {
  if (fen === DEFAULT_POSITION) return null
  const [board = '', turn] = fen.split(' ')
  for (const [side, set] of [
    ['White', 'PNBRQ'],
    ['Black', 'pnbrq'],
  ] as const) {
    const [pawns = 0, knights = 0, bishops = 0, rooks = 0, queens = 0] = [...set].map(
      (piece) => board.split(piece).length - 1,
    )
    // 多出来的子只能由兵升变而来
    const extra = [knights - 2, bishops - 2, rooks - 2, queens - 1].reduce(
      (sum, count) => sum + Math.max(0, count),
      0,
    )
    if (pawns + extra > 8)
      return `${side} has a set of pieces that is not possible in a normal game`
  }
  const chess = new Chess(fen)
  const [mover, waiting] = turn === 'w' ? (['w', 'b'] as const) : (['b', 'w'] as const)
  const king = chess.findPiece({ type: 'k', color: waiting })[0]
  if (king && chess.isAttacked(king, mover))
    return waiting === 'w'
      ? 'White is in check, but it is Black’s turn'
      : 'Black is in check, but it is White’s turn'
  return null
}

/** 引擎对计数的上限，同样出自 Position::set。计数每步都在涨，要送给引擎的局面都得看 */
function countsTooHigh(fen: string): boolean {
  const [half, full] = fen.split(' ').slice(4)
  return Number(half) > 32_767 || Number(full) > 100_000
}

/** 解析并逐手验证一盘棋谱；不合法时抛 PgnError */
export function parseGame(input: string): ParsedGame {
  const pgn = input.replace(/\r\n?/g, '\n').trim()
  if (!pgn) throw new PgnError('Paste the moves of a finished game first.')
  if (pgn.length > MAX_PGN_LENGTH) throw new PgnError('This text is too long for one game.')
  if ((pgn.match(/^\[Event /gm)?.length ?? 0) > 1)
    throw new PgnError('This text has more than one game. Paste one game at a time.')

  const chess = new Chess()
  try {
    chess.loadPgn(pgn)
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message.startsWith('Invalid FEN'))
      throw new PositionError(
        'The starting position in this PGN is not valid. Check the [FEN] line, or paste a game with the standard starting position.',
      )
    const move = /Invalid move in PGN: (\S+)/.exec(message)?.[1]
    throw new PgnError(
      move
        ? `We could not read the move “${move.slice(0, 20)}”. Check the text and try again.`
        : 'We could not read this game. Copy the full PGN and try again.',
    )
  }
  const headers = chess.getHeaders()
  // 棋规库只懂标准规则：其他变体即使走法碰巧能读，评估也不对
  if (headers.Variant && !/^(?:standard|chess|from position)$/i.test(headers.Variant))
    throw new PgnError('Only standard chess games are supported.')
  const history = chess.history({ verbose: true })
  const first = history[0]
  if (!first) throw new PgnError('This game has no moves.')
  if (headers.Result === '*' && origin(headers).platform)
    throw new PgnError('This game is not finished. Analysis is for finished games only.')
  const end = chess.isCheckmate()
    ? 'checkmate'
    : chess.isStalemate() || chess.isInsufficientMaterial()
      ? 'draw'
      : null
  // 已经结束的终局不送给引擎，计数越界也不影响分析
  const searched = [...history.map(({ before }) => before), ...(end ? [] : [chess.fen()])]
  const refused =
    refusedStart(first.before) ??
    (searched.some(countsTooHigh) ? 'The move numbers are too high' : null)
  if (refused)
    throw new PositionError(
      `We cannot analyze this custom starting position. ${refused}. Paste a game with the standard starting position instead.`,
    )

  const comments = new Map(chess.getComments().map(({ fen, comment }) => [fen, comment]))
  const control = parseTimeControl(headers.TimeControl)
  const left: Record<Side, number | null> = {
    white: control?.base ?? null,
    black: control?.base ?? null,
  }
  const moves = history.map((move, index): GameMove => {
    const side: Side = move.color === 'w' ? 'white' : 'black'
    const clock = parseClock(comments.get(move.after) ?? '')
    const previous = left[side]
    left[side] = clock
    return {
      ply: index + 1,
      side,
      san: move.san,
      uci: move.lan,
      from: move.from,
      to: move.to,
      before: move.before,
      after: move.after,
      forced: onlyMove(move.before),
      clock,
      spent:
        control && clock !== null && previous !== null
          ? Math.max(0, Math.round((previous + control.inc - clock) * 10) / 10)
          : null,
    }
  })
  return {
    hash: hashText(pgn),
    ...origin(headers),
    white: player(headers.White, headers.WhiteElo, 'White'),
    black: player(headers.Black, headers.BlackElo, 'Black'),
    result: headers.Result ?? '*',
    date: known(headers.UTCDate ?? headers.Date)?.replaceAll('.', '-') ?? null,
    timeControl: known(headers.TimeControl),
    opening: openingName(headers),
    startFen: first.before,
    moves,
    end,
  }
}

import {
  type BackgroundTasks,
  defaultRateLimitPolicies,
  type OpenTurnQueue,
  type RateLimiter,
  requireCapability,
  TURN_TIMEOUT_MS,
} from '@pawnhabit/platform'
import { AppError } from '@pawnhabit/shared'
import type { WebRuntime } from '../../../server/runtime.ts'
import type { Platform } from '../game/pgn.ts'
import { CHESS_COM_MONTHS, REPORT_GAMES } from '../limits.ts'
import { type ImportedGame, type ImportResponse, isPlatform, PLATFORM_NAMES } from './games.ts'
import {
  CLEANUP_MS,
  type Hold,
  PlatformQueue,
  type QueueLimits,
  SourceRateLimited,
} from './queue.server.ts'

/** 一次给最近几盘：30 局体检要用满 */
export const GAME_LIMIT = REPORT_GAMES
const REQUEST_TIMEOUT_MS = 15_000
/** 正文上限：40 盘带棋钟的棋谱不到 1 MB，一个月的全部对局也远不到这个数 */
const MAX_BODY_BYTES = 20_000_000
const MIN_COOLDOWN_SECONDS = 60
/** 平台要求能认出来访程序；不写任何人的邮箱 */
const USER_AGENT = 'PawnHabit/1.0 (+https://pawnhabit.com; one request at a time)'

/**
 * 访客断开后，Workers 的 waitUntil 最多再跑这么久
 * （https://developers.cloudflare.com/workers/runtime-apis/context/#waituntil ，2026-12-31 核对）
 */
export const BACKGROUND_MS = 30_000
/** 计时器晚执行的余量：同步处理时计时器不会触发，到点的中止要等它结束 */
export const TIMER_SLACK_MS = 5_000
/** 各步都用满时，离后台上限还留多少 */
const SPARE_MS = 1_000
/**
 * 从取号算起，对外请求最晚到什么时候。访客一轮到就断开也要来得及做完，所以从后台上限里依次减去：
 * 中止晚触发、记冷却、收尾、让位（记冷却与让位各是一次排队调用），再留一点余量
 */
const WORK_MS =
  BACKGROUND_MS - TIMER_SLACK_MS - TURN_TIMEOUT_MS - CLEANUP_MS - TURN_TIMEOUT_MS - SPARE_MS

export const LIMITS: QueueLimits = {
  waitMs: 30_000,
  workMs: WORK_MS,
  // 429 最晚在 WORK_MS 时收到；停多久没能记下时全靠占用挡着，从那时起还要停满最短的冷却时间
  holdMs: WORK_MS + MIN_COOLDOWN_SECONDS * 1_000 + TIMER_SLACK_MS,
}

export const createQueues = (
  open: OpenTurnQueue,
  background?: BackgroundTasks,
  limits = LIMITS,
): Record<Platform, PlatformQueue> => ({
  'chess.com': new PlatformQueue(
    PLATFORM_NAMES['chess.com'],
    limits,
    open('chess.com'),
    background,
  ),
  lichess: new PlatformQueue(PLATFORM_NAMES.lichess, limits, open('lichess'), background),
})

export interface ImportDeps {
  readonly fetch: typeof fetch
  readonly queues: Record<Platform, PlatformQueue>
  readonly rateLimiter: RateLimiter
  /** 目标入口给出的可信来源 IP；缺失时共用一个限流桶 */
  readonly clientIp: string | null
}

export const importDeps = (
  runtime: Pick<WebRuntime, 'background' | 'importQueues' | 'rateLimiter' | 'requestMeta'>,
): ImportDeps => ({
  fetch: (input, init) => globalThis.fetch(input, init),
  queues: createQueues(
    requireCapability(runtime.importQueues ?? { available: false }, 'Import queue'),
    runtime.background,
  ),
  rateLimiter: runtime.rateLimiter,
  clientIp: runtime.requestMeta.clientIp,
})

const USERNAME: Record<Platform, RegExp> = {
  'chess.com': /^[A-Za-z0-9_-]{3,25}$/,
  lichess: /^[A-Za-z0-9_-]{2,30}$/,
}

/** Retry-After 是秒数或日期；至少停 60 秒 */
export function cooldownSeconds(header: string | null, now = Date.now()): number {
  const seconds = header === null ? 0 : Number(header)
  const wait = Number.isNaN(seconds) ? (Date.parse(header ?? '') - now) / 1000 : seconds
  return Math.max(MIN_COOLDOWN_SECONDS, Number.isFinite(wait) ? Math.ceil(wait) : 0)
}

/** 状态不对就抛出给用户看的错误；限流时队伍收到后让全站停一会儿 */
function refuse(response: Response, platform: Platform): void {
  const name = PLATFORM_NAMES[platform]
  if (response.status === 429)
    throw new SourceRateLimited(cooldownSeconds(response.headers.get('retry-after')), name)
  if (response.status === 404)
    throw new AppError(
      'PLAYER_NOT_FOUND',
      `We could not find this player on ${name}. Check the spelling, or paste a PGN.`,
      { status: 404 },
    )
  if (!response.ok)
    throw new AppError(
      'SOURCE_UNAVAILABLE',
      `${name} is not available. Try again, or paste a PGN.`,
      { status: 502, details: { upstreamStatus: response.status } },
    )
}

/** 边读边数，超过上限就停；Workers 的内存有限，不能把任意长的正文读进来 */
async function readBody(response: Response, hold: Hold): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    size += value.byteLength
    if (size > MAX_BODY_BYTES) {
      hold.beforeLeave(() => reader.cancel())
      throw new Error('Response body is too large')
    }
    text += decoder.decode(value, { stream: true })
  }
}

async function request(
  platform: Platform,
  url: string,
  accept: string,
  deps: ImportDeps,
  hold: Hold,
): Promise<string> {
  const name = PLATFORM_NAMES[platform]
  try {
    hold.signal.throwIfAborted()
    const response = await deps.fetch(url, {
      headers: { accept, 'user-agent': USER_AGENT },
      // 只访问写死的两个域名：对方要跳到别处时不跟过去
      redirect: 'manual',
      // 正文也算在时限内：Lichess 边查边发，可能连上后很久才发完
      signal: AbortSignal.any([hold.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
    })
    // 先看状态再读正文：限流要立刻记下，不能因为正文读不完而丢掉
    if (!response.ok) hold.beforeLeave(() => response.body?.cancel())
    refuse(response, platform)
    return await readBody(response, hold)
  } catch (cause) {
    if (cause instanceof AppError) throw cause
    const timedOut = cause instanceof Error && cause.name === 'TimeoutError'
    throw new AppError(
      timedOut ? 'SOURCE_TIMEOUT' : 'SOURCE_UNAVAILABLE',
      `${name} ${timedOut ? 'took too long to respond' : 'could not be reached'}. Try again, or paste a PGN.`,
      { status: timedOut ? 504 : 502, cause },
    )
  }
}

function parseJson<T>(text: string, platform: Platform): T {
  try {
    return JSON.parse(text) as T
  } catch (cause) {
    throw new AppError(
      'SOURCE_UNAVAILABLE',
      `${PLATFORM_NAMES[platform]} sent something we could not read. Try again, or paste a PGN.`,
      { status: 502, cause },
    )
  }
}

const STANDARD_START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq '

/**
 * 从标准局面开始的棋谱。Chess.com 的让子局、自定义局面也标 `rules: "chess"`，只能看棋谱的 FEN 头：
 * 两个平台都只在起始局面不标准时写它，并配 `SetUp "1"`（2027-01-01 对照 Chess.com 接口的 1005 盘真实对局，
 * 与 Lichess 源码 https://github.com/lichess-org/lila/blob/master/modules/game/src/main/PgnDump.scala ）
 */
function fromStandardStart(pgn: string): boolean {
  const fen = /^\[FEN "([^"]*)"\]/m.exec(pgn)?.[1]
  return fen === undefined || fen.startsWith(STANDARD_START)
}

interface LichessGame {
  id: string
  variant: string
  speed: string
  status: string
  lastMoveAt: number
  moves?: string
  pgn?: string
  winner?: 'white' | 'black'
  players: Record<'white' | 'black', { user?: { id: string; name: string }; aiLevel?: number }>
}

/** 还没下完，或没真正开始就取消的对局 */
const LICHESS_UNFINISHED = new Set(['created', 'started', 'aborted', 'noStart', 'unknownFinish'])

async function lichessGames(
  username: string,
  deps: ImportDeps,
  hold: Hold,
): Promise<ImportedGame[]> {
  const query = new URLSearchParams({
    // 变体和没下完的要剔掉，多要几局才凑得满
    max: String(GAME_LIMIT + 10),
    ongoing: 'false',
    finished: 'true',
    clocks: 'true',
    evals: 'false',
    opening: 'true',
    pgnInJson: 'true',
  })
  const body = await request(
    'lichess',
    `https://lichess.org/api/games/user/${encodeURIComponent(username)}?${query}`,
    'application/x-ndjson',
    deps,
    hold,
  )
  const id = username.toLowerCase()
  return body
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => parseJson<LichessGame>(line, 'lichess'))
    .filter(
      (game) =>
        game.variant === 'standard' &&
        !LICHESS_UNFINISHED.has(game.status) &&
        game.moves?.trim() &&
        game.pgn &&
        fromStandardStart(game.pgn) &&
        [game.players.white, game.players.black].some(({ user }) => user?.id === id),
    )
    .slice(0, GAME_LIMIT)
    .flatMap((game) => {
      if (!game.pgn) return []
      const side = game.players.black.user?.id === id ? 'black' : 'white'
      const opponent = game.players[side === 'white' ? 'black' : 'white']
      return {
        id: game.id,
        endedAt: game.lastMoveAt,
        side,
        opponent: opponent.user?.name ?? (opponent.aiLevel ? 'Computer' : 'Anonymous'),
        outcome: game.winner ? (game.winner === side ? 'win' : 'loss') : 'draw',
        speed: game.speed,
        pgn: game.pgn,
      } satisfies ImportedGame
    })
}

interface ChessComGame {
  url: string
  pgn?: string
  rules: string
  time_class: string
  end_time: number
  white: { username: string; result: string }
  black: { username: string; result: string }
}

async function chessComGames(
  username: string,
  deps: ImportDeps,
  hold: Hold,
): Promise<ImportedGame[]> {
  const base = `https://api.chess.com/pub/player/${encodeURIComponent(username.toLowerCase())}/games`
  const read = async <T>(path: string) =>
    parseJson<T>(
      await request('chess.com', `${base}/${path}`, 'application/json', deps, hold),
      'chess.com',
    )
  const { archives = [] } = await read<{ archives?: string[] }>('archives')
  // 只取月份，地址自己拼：不按对方给的地址发请求
  const months = archives
    .flatMap((url) => /\/games\/(\d{4}\/\d{2})$/.exec(url)?.[1] ?? [])
    .slice(-CHESS_COM_MONTHS)
    .reverse()
  const found: ImportedGame[] = []
  for (const month of months) {
    if (found.length >= GAME_LIMIT) break
    const { games = [] } = await read<{ games?: ChessComGame[] }>(month)
    for (const game of games.toReversed()) {
      if (found.length >= GAME_LIMIT) break
      // 这个接口只有已结束的对局；没有一步棋的棋谱里找不到「1.」
      if (game.rules !== 'chess' || !game.pgn || !/^1\. /m.test(game.pgn)) continue
      if (!fromStandardStart(game.pgn)) continue
      const mine = username.toLowerCase()
      const side =
        game.black.username.toLowerCase() === mine
          ? 'black'
          : game.white.username.toLowerCase() === mine
            ? 'white'
            : null
      if (!side) continue
      const other = side === 'white' ? 'black' : 'white'
      found.push({
        id: game.url,
        endedAt: game.end_time * 1000,
        side,
        opponent: game[other].username,
        outcome:
          game[side].result === 'win' ? 'win' : game[other].result === 'win' ? 'loss' : 'draw',
        speed: game.time_class,
        pgn: game.pgn,
      })
    }
  }
  return found
}

/** 窗口从第一次请求起算、被拒的不延长，所以等满一个窗口一定可以再用 */
const VISITOR_LIMITED = `Too many game requests from this internet connection. Try again in ${defaultRateLimitPolicies.chessImport.periodSeconds / 60} minutes, or paste a PGN now.`

/** 取一位玩家最近下完的标准对局 */
export async function importGames(
  platform: unknown,
  username: string,
  deps: ImportDeps,
): Promise<ImportResponse> {
  if (!isPlatform(platform))
    throw new AppError('INVALID_PLATFORM', 'Choose Chess.com or Lichess.', { status: 400 })
  const name = username.trim()
  if (!USERNAME[platform].test(name))
    throw new AppError(
      'INVALID_USERNAME',
      `This is not a valid ${PLATFORM_NAMES[platform]} username. Use ${platform === 'lichess' ? '2–30' : '3–25'} letters, numbers, - or _.`,
      { status: 400 },
    )
  // 先限次再排队：超限的请求不占队伍。计数不可用时抛出 503，不放行，与其他公开接口一致
  const { success } = await deps.rateLimiter.limit(
    'chessImport',
    `chess-import:ip:${deps.clientIp ?? 'unknown'}`,
  )
  if (!success) throw new AppError('RATE_LIMITED', VISITOR_LIMITED, { status: 429 })
  const load = platform === 'lichess' ? lichessGames : chessComGames
  const games = await deps.queues[platform].run((hold) => load(name, deps, hold))
  if (games.length === 0)
    throw new AppError(
      'NO_GAMES',
      `We found no recent finished standard games for ${name} on ${PLATFORM_NAMES[platform]}. Check the spelling, or paste a PGN.`,
      { status: 404 },
    )
  return { platform, username: name, games }
}

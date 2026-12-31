import {
  createMemoryTurnQueues,
  MAX_WAITING,
  TURN_TIMEOUT_MS,
  type TurnQueue,
} from '@pawnhabit/platform'
import { AppError } from '@pawnhabit/shared'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  BACKGROUND_MS,
  cooldownSeconds,
  createQueues,
  GAME_LIMIT,
  importGames,
  LIMITS,
  TIMER_SLACK_MS,
} from './import.server.ts'
import { CLEANUP_MS, PlatformQueue } from './queue.server.ts'

const lichessGame = (id: string, change: object = {}) => ({
  id,
  variant: 'standard',
  speed: 'rapid',
  status: 'mate',
  lastMoveAt: 1,
  moves: 'e4 e5',
  pgn: `[Site "https://lichess.org/${id}"]\n\n1. e4 e5 1-0`,
  winner: 'white',
  players: {
    white: { user: { id: 'someone', name: 'Someone' } },
    black: { user: { id: 'tester', name: 'Tester' } },
  },
  ...change,
})
/** 执黑的一方用地址里查询的那个人 */
const asked = (url: string) => {
  const name = new URL(url).pathname.split('/').at(-1) ?? ''
  return {
    players: {
      white: { user: { id: 'someone', name: 'Someone' } },
      black: { user: { id: name, name } },
    },
  }
}
const ndjson = (...games: object[]) => new Response(games.map((g) => JSON.stringify(g)).join('\n'))

type Handler = (url: string, init?: RequestInit) => Promise<Response> | Response
const deps = (handler: Handler) => {
  const calls: { url: string; init?: RequestInit | undefined }[] = []
  return {
    calls,
    queues: createQueues(createMemoryTurnQueues()),
    rateLimiter: { limit: vi.fn(async () => ({ success: true })) },
    clientIp: '203.0.113.9' as string | null,
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return handler(String(input), init)
    }) as typeof fetch,
  }
}

beforeEach(() => {
  vi.useFakeTimers({ now: 0 })
  return () => vi.useRealTimers()
})

it('同一平台先来先办、一次一个；另一个平台不受影响', async () => {
  const active = { lichess: 0, chess: 0 }
  let most = 0
  const order: string[] = []
  const api = deps(async (url) => {
    const key = url.includes('lichess') ? 'lichess' : 'chess'
    active[key] += 1
    most = Math.max(most, active[key])
    order.push(new URL(url).pathname.split('/').at(key === 'lichess' ? -1 : -2) ?? '')
    await new Promise((resolve) => setTimeout(resolve, 1_000))
    active[key] -= 1
    return key === 'lichess'
      ? ndjson(lichessGame('a', asked(url)))
      : Response.json({ archives: [] })
  })
  const jobs = Promise.allSettled([
    importGames('lichess', 'first', api),
    importGames('lichess', 'second', api),
    importGames('lichess', 'third', api),
    importGames('chess.com', 'other', api),
  ])
  await vi.advanceTimersByTimeAsync(500)
  expect(active).toEqual({ lichess: 1, chess: 1 })
  await vi.advanceTimersByTimeAsync(5_000)
  expect((await jobs).map(({ status }) => status)).toEqual([
    'fulfilled',
    'fulfilled',
    'fulfilled',
    'rejected',
  ])
  expect(most).toBe(1)
  expect(order.filter((name) => /first|second|third/.test(name))).toEqual([
    'first',
    'second',
    'third',
  ])
})

it('前一个请求断开后不会一直占着位置', async () => {
  let release = () => {}
  const queues = createQueues(createMemoryTurnQueues())
  // 被 workerd 丢弃的请求：任务永远不结束
  void queues.lichess.run(() => new Promise<void>((resolve) => (release = resolve)))
  const next = queues.lichess.run(async () => 'ok')
  const busy = expect(next).rejects.toMatchObject({ code: 'IMPORT_BUSY', status: 503 })
  await vi.advanceTimersByTimeAsync(31_000)
  await busy
  await vi.advanceTimersByTimeAsync(LIMITS.holdMs - 31_000)
  await expect(queues.lichess.run(async () => 'ok')).resolves.toBe('ok')
  release()
})

it('被当成断开、让出过位置的人回来时重新排队，不会插到别人前面', async () => {
  let now = 0
  const wake: (() => void)[] = []
  const queue = new PlatformQueue(
    'Lichess',
    { waitMs: 60_000, workMs: 10_000, holdMs: 10_000 },
    createMemoryTurnQueues(() => now)('lichess'),
    undefined,
    { now: () => now, sleep: () => new Promise((resolve) => wake.push(resolve)) },
  )
  const tick = async () => {
    for (const resume of wake.splice(0)) resume()
    for (let turn = 0; turn < 30; turn += 1) await Promise.resolve()
  }
  let active = 0
  let most = 0
  const finish: (() => void)[] = []
  const task = async () => {
    active += 1
    most = Math.max(most, active)
    await new Promise<void>((resolve) => finish.push(resolve))
    active -= 1
  }
  const first = queue.run(task)
  await tick()
  const paused = queue.run(task)
  // paused 停顿 6 秒没有续期；这时来了新人，把它的位置清掉，自己排在 first 之后
  now = 6_000
  finish.shift()?.()
  await first
  const newcomer = queue.run(task)
  await tick()
  expect(active).toBe(1)
  now = 6_200
  await tick()
  finish.shift()?.()
  await tick()
  finish.shift()?.()
  await tick()
  finish.shift()?.()
  await Promise.all([paused, newcomer])
  expect(most).toBe(1)
})

it('限流看到响应头就生效，不等正文；跳转不跟；正文太大就停', async () => {
  const never = new Response(new ReadableStream({ start() {} }), {
    status: 429,
    headers: { 'retry-after': '90' },
  })
  const limited = deps(() => never)
  await expect(importGames('lichess', 'tester', limited)).rejects.toMatchObject({
    publicDetails: { retryAfterSeconds: 90 },
  })
  await expect(importGames('lichess', 'tester', limited)).rejects.toMatchObject({
    code: 'RATE_LIMITED',
  })
  expect(limited.calls).toHaveLength(1)

  const moved = deps(
    () => new Response(null, { status: 302, headers: { location: 'https://x.example' } }),
  )
  await expect(importGames('lichess', 'tester', moved)).rejects.toMatchObject({
    code: 'SOURCE_UNAVAILABLE',
  })
  expect(moved.calls.map(({ init }) => init?.redirect)).toEqual(['manual'])

  let sent = 0
  const huge = deps(
    () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            sent += 1
            controller.enqueue(new Uint8Array(1_000_000))
          },
        }),
      ),
  )
  await expect(importGames('lichess', 'tester', huge)).rejects.toMatchObject({
    code: 'SOURCE_UNAVAILABLE',
  })
  expect(sent).toBeLessThan(25)
})

it('两方都不是查询的人、或没有棋谱的，不占 30 盘的名额', async () => {
  const api = deps(() =>
    ndjson(
      lichessGame('stranger', { players: { white: { user: { id: 'a', name: 'A' } }, black: {} } }),
      ...Array.from({ length: 5 }, (_, index) => lichessGame(`bare${index}`, { pgn: undefined })),
      ...Array.from({ length: GAME_LIMIT }, (_, index) => lichessGame(`good${index}`)),
    ),
  )
  const { games } = await importGames('lichess', 'tester', api)
  expect(games).toHaveLength(GAME_LIMIT)
  expect(games.every(({ id }) => id.startsWith('good'))).toBe(true)
})

it('Lichess 只留下完的标准对局', async () => {
  const api = deps(() =>
    ndjson(
      lichessGame('playing', { status: 'started' }),
      lichessGame('new', { status: 'created' }),
      lichessGame('aborted', { status: 'aborted' }),
      lichessGame('nostart', { status: 'noStart' }),
      lichessGame('variant', { variant: 'chess960' }),
      lichessGame('empty', { moves: '' }),
      lichessGame('good'),
      lichessGame('drawn', { status: 'draw', winner: undefined }),
    ),
  )
  const { games } = await importGames('lichess', ' Tester ', api)
  expect(games.map(({ id, side, outcome, opponent }) => [id, side, outcome, opponent])).toEqual([
    ['good', 'black', 'loss', 'Someone'],
    ['drawn', 'black', 'draw', 'Someone'],
  ])
  const query = new URL(api.calls[0]?.url ?? '').searchParams
  expect(Object.fromEntries(query)).toMatchObject({ ongoing: 'false', clocks: 'true' })
})

const CUSTOM = '[SetUp "1"]\n[FEN "qqqqkqqq/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1"]\n'
const STANDARD = '[FEN "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"]\n'

it.each([
  ['lichess', 1],
  ['chess.com', 3],
] as const)(
  '%s 的让子局与自定义局面不占名额，不多发请求；一盘都不剩时说明没有标准对局',
  async (platform, most) => {
    let mixed = true
    const api = deps((url) => {
      if (url.endsWith('/archives'))
        return Response.json({
          archives: ['2026/10', '2026/11', '2026/12'].map(
            (month) => `https://x.example/games/${month}`,
          ),
        })
      const starts = mixed
        ? [...Array<string>(5).fill(CUSTOM), STANDARD, ...Array<string>(GAME_LIMIT - 1).fill('')]
        : [CUSTOM]
      if (platform === 'lichess')
        return ndjson(
          ...starts.map((start, index) =>
            lichessGame(`g${index}`, { pgn: `${start}\n1. e4 e5 1-0` }),
          ),
        )
      // 本月只够一部分，其余的从上个月补
      const part = !mixed ? starts : url.endsWith('/12') ? starts.slice(0, 10) : starts.slice(10)
      return Response.json({
        games: part.map((start, index) => ({
          url: `https://www.chess.com/game/live/${index}`,
          pgn: `[Site "Chess.com"]\n${start}\n1. e4 e5 1-0`,
          rules: 'chess',
          time_class: 'rapid',
          end_time: 1,
          white: { username: 'Tester', result: 'win' },
          black: { username: 'Rival', result: 'resigned' },
        })),
      })
    })
    const { games } = await importGames(platform, 'tester', api)
    expect(games).toHaveLength(GAME_LIMIT)
    expect(games.some(({ pgn }) => pgn.includes(CUSTOM))).toBe(false)
    expect(games.filter(({ pgn }) => pgn.includes(STANDARD))).toHaveLength(1)
    expect(api.calls).toHaveLength(most)

    mixed = false
    await expect(importGames(platform, 'tester', api)).rejects.toMatchObject({ code: 'NO_GAMES' })
    expect(api.calls).toHaveLength(most * 2)
  },
)

it('Chess.com 从最近的月份往前取，带可识别的程序名且没有邮箱', async () => {
  const game = (id: number, rules = 'chess') => ({
    url: `https://www.chess.com/game/live/${id}`,
    pgn: '[Site "Chess.com"]\n\n1. e4 e5 1-0',
    rules,
    time_class: 'rapid',
    end_time: id,
    white: { username: 'Tester', result: 'win' },
    black: { username: 'Rival', result: 'resigned' },
  })
  const api = deps((url) => {
    if (url.endsWith('/archives'))
      return Response.json({
        archives: ['2026/10', '2026/11', '2026/12'].map(
          (month) => `https://x.example/games/${month}`,
        ),
      })
    return Response.json({
      games: url.endsWith('/12')
        ? [game(1), game(2, 'chess960'), game(3)]
        : Array.from({ length: 50 }, (_, index) => game(100 + index)),
    })
  })
  const { games } = await importGames('chess.com', 'Tester', api)
  expect(games).toHaveLength(GAME_LIMIT)
  expect(games.slice(0, 3).map(({ endedAt }) => endedAt)).toEqual([3_000, 1_000, 149_000])
  expect(games[0]).toMatchObject({ side: 'white', outcome: 'win', opponent: 'Rival' })
  expect(api.calls.map(({ url }) => new URL(url).pathname)).toEqual([
    '/pub/player/tester/games/archives',
    '/pub/player/tester/games/2026/12',
    '/pub/player/tester/games/2026/11',
  ])
  for (const { url, init } of api.calls) {
    expect(new URL(url).host).toBe('api.chess.com')
    const agent = new Headers(init?.headers).get('user-agent')
    expect(agent).toMatch(/^PawnHabit\//)
    expect(agent).not.toContain('@')
  }
})

it('429 后整个平台停至少 60 秒，期间不再发请求，也不连累另一个平台', async () => {
  let limited = true
  const api = deps((url) => {
    if (url.includes('chess.com')) return Response.json({ archives: [] })
    return limited
      ? new Response('', { status: 429, headers: { 'retry-after': '5' } })
      : ndjson(lichessGame('a', asked(url)))
  })
  const first = expect(importGames('lichess', 'one', api)).rejects.toMatchObject({
    code: 'RATE_LIMITED',
    status: 429,
    publicDetails: { retryAfterSeconds: 60 },
  })
  // 已经在排队的人轮到时也直接得到提示
  const queued = expect(importGames('lichess', 'two', api)).rejects.toMatchObject({
    code: 'RATE_LIMITED',
  })
  await vi.advanceTimersByTimeAsync(200)
  await Promise.all([first, queued])
  limited = false
  await vi.advanceTimersByTimeAsync(58_000)
  await expect(importGames('lichess', 'three', api)).rejects.toThrow('Try again in 2 seconds')
  expect(api.calls).toHaveLength(1)
  await expect(importGames('chess.com', 'three', api)).rejects.toMatchObject({ code: 'NO_GAMES' })
  await vi.advanceTimersByTimeAsync(2_000)
  await expect(importGames('lichess', 'four', api)).resolves.toMatchObject({ username: 'four' })
})

it('冷却时间取 60 秒与 Retry-After 中较长的，日期写法也认', () => {
  expect(cooldownSeconds(null)).toBe(60)
  expect(cooldownSeconds('300')).toBe(300)
  expect(cooldownSeconds('Thu, 01 Jan 1970 00:02:00 GMT', 0)).toBe(120)
  expect(cooldownSeconds('soon')).toBe(60)
})

it('Lichess 多要几局，剔掉变体后仍凑满', async () => {
  let asked = 0
  const api = deps((url) => {
    asked = Number(new URL(url).searchParams.get('max'))
    return new Response(
      Array.from({ length: asked }, (_, index) =>
        JSON.stringify(lichessGame(`g${index}`, index < 4 ? { variant: 'chess960' } : {})),
      ).join('\n'),
    )
  })
  const { games } = await importGames('lichess', 'Tester', api)
  expect(asked).toBeGreaterThan(GAME_LIMIT)
  expect(games).toHaveLength(GAME_LIMIT)
})

it('用户名不合法时不发请求', async () => {
  const api = deps(() => new Response())
  for (const name of ['', '../../etc', 'a b', 'x'.repeat(31), 'name?max=1'])
    await expect(importGames('lichess', name, api)).rejects.toMatchObject({
      code: 'INVALID_USERNAME',
      status: 400,
    })
  await expect(importGames('fide', 'tester', api)).rejects.toMatchObject({
    code: 'INVALID_PLATFORM',
  })
  expect(api.calls).toHaveLength(0)
})

it('没有对局、没有这个人、平台出错、读不懂与超时各有说法', async () => {
  const fails = (handler: Handler) =>
    expect(importGames('lichess', 'tester', deps(handler))).rejects
  await fails(() => ndjson()).toMatchObject({ code: 'NO_GAMES', status: 404 })
  await fails(() => new Response('', { status: 404 })).toMatchObject({ code: 'PLAYER_NOT_FOUND' })
  await fails(() => new Response('', { status: 500 })).toMatchObject({ code: 'SOURCE_UNAVAILABLE' })
  await fails(() => new Response('<html>')).toMatchObject({ code: 'SOURCE_UNAVAILABLE' })
  await fails(() => {
    throw new TypeError('network down')
  }).toMatchObject({ code: 'SOURCE_UNAVAILABLE', status: 502 })
  await fails(() => {
    throw new DOMException('timed out', 'TimeoutError')
  }).toMatchObject({ code: 'SOURCE_TIMEOUT', status: 504 })
})

it('每个来源限次：先核对输入，再计数，超限的不排队也不发请求', async () => {
  const api = deps((url) => ndjson(lichessGame('a', asked(url))))
  const run = vi.spyOn(api.queues.lichess, 'run')
  await expect(importGames('lichess', 'a b', api)).rejects.toMatchObject({ status: 400 })
  expect(api.rateLimiter.limit).not.toHaveBeenCalled()

  await importGames('lichess', 'tester', api)
  await importGames('lichess', 'tester', { ...api, clientIp: null })
  expect(api.rateLimiter.limit.mock.calls).toEqual([
    ['chessImport', 'chess-import:ip:203.0.113.9'],
    ['chessImport', 'chess-import:ip:unknown'],
  ])

  run.mockClear()
  api.rateLimiter.limit.mockResolvedValue({ success: false })
  await expect(importGames('lichess', 'tester', api)).rejects.toMatchObject({
    code: 'RATE_LIMITED',
    status: 429,
  })
  expect(run).not.toHaveBeenCalled()
  expect(api.calls).toHaveLength(2)
})

it('计数或队伍不可用时返回 503，不放行', async () => {
  const down = new AppError('CACHE_UNAVAILABLE', 'Cache is unavailable', { status: 503 })
  const uncounted = deps(() => ndjson(lichessGame('a')))
  uncounted.rateLimiter.limit.mockRejectedValue(down)
  await expect(importGames('lichess', 'tester', uncounted)).rejects.toBe(down)
  expect(uncounted.calls).toHaveLength(0)

  const line = { take: vi.fn(async () => Promise.reject(down)), leave: vi.fn(), coolDown: vi.fn() }
  const unqueued = { ...deps(() => ndjson(lichessGame('a'))), queues: createQueues(() => line) }
  await expect(importGames('lichess', 'tester', unqueued)).rejects.toBe(down)
  expect(unqueued.calls).toHaveLength(0)
  // 结果没送到的那次可能已经放行，要还回去
  expect(line.leave).toHaveBeenCalledOnce()
})

it('限流后先记下停多久再让位；没能记下就不让位，等占用到期', async () => {
  const steps: string[] = []
  const line = (coolDown: TurnQueue['coolDown']): TurnQueue => ({
    take: async () => ({ state: 'ready' }),
    leave: () => void steps.push('leave'),
    coolDown,
  })
  const limited = (queue: TurnQueue) => ({
    ...deps(() => new Response('', { status: 429, headers: { 'retry-after': '90' } })),
    queues: createQueues(() => queue),
  })
  const recorded = limited(line(async (ms) => void steps.push(`cool ${ms}`)))
  await expect(importGames('lichess', 'tester', recorded)).rejects.toMatchObject({
    publicDetails: { retryAfterSeconds: 90 },
  })
  expect(steps.splice(0)).toEqual(['cool 90000', 'leave'])

  const lost = limited(line(() => Promise.reject(new Error('down'))))
  await expect(importGames('lichess', 'tester', lost)).rejects.toMatchObject({
    code: 'RATE_LIMITED',
    publicDetails: { retryAfterSeconds: 90 },
  })
  expect(steps).toEqual([])
})

it('放行后停顿到超过期限才恢复：不再发请求，按超时结束并让位', async () => {
  const memory = createMemoryTurnQueues()('lichess')
  let resume = () => {}
  const line: TurnQueue = {
    ...memory,
    take: async (ticket, holdMs) => {
      const turn = await memory.take(ticket, holdMs)
      await new Promise<void>((resolve) => (resume = resolve))
      return turn
    },
  }
  const api = { ...deps((url) => ndjson(lichessGame('a', asked(url)))) }
  const paused = { ...api, queues: createQueues(() => line) }
  const late = expect(importGames('lichess', 'late', paused)).rejects.toMatchObject({
    code: 'SOURCE_TIMEOUT',
    status: 504,
  })
  await vi.advanceTimersByTimeAsync(LIMITS.workMs)
  resume()
  await late
  expect(api.calls).toHaveLength(0)
  await expect(
    importGames('lichess', 'next', { ...api, queues: createQueues(() => memory) }),
  ).resolves.toMatchObject({ username: 'next' })
})

/** 按给定耗时回答的假平台，请求被取消就中断 */
const slowly = (spend: number[], answer: Handler): Handler => {
  const left = [...spend]
  return (url, init) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve(answer(url, init)), left.shift() ?? 0)
      init?.signal?.addEventListener('abort', () => {
        clearTimeout(timer)
        reject(init.signal?.reason)
      })
    })
}
const chessComMonths: Handler = (url) =>
  Response.json(
    url.endsWith('/archives')
      ? { archives: ['2026/11', '2026/12'].map((month) => `https://x.example/games/${month}`) }
      : { games: [] },
  )
/** 主程序用自己的时钟，队伍用另一个 */
const withClock = (line: TurnQueue, now: () => number) => {
  const queue = new PlatformQueue('Chess.com', LIMITS, line, undefined, {
    now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  })
  return { 'chess.com': queue, lichess: queue }
}

it('访客一轮到就断开，中止晚触发、记冷却、收尾、让位都用满时限，也在后台上限之内', () => {
  expect(
    LIMITS.workMs + TIMER_SLACK_MS + TURN_TIMEOUT_MS + CLEANUP_MS + TURN_TIMEOUT_MS,
  ).toBeLessThan(BACKGROUND_MS)
})

it.each([
  ['对方一直不答', null, 'SOURCE_TIMEOUT'],
  ['最后一刻收到 429，记冷却也慢、正文关不掉', 429, 'RATE_LIMITED'],
])(
  '访客一轮到就断开，%s：计时器晚触发、让位送得慢，仍在后台上限内让位',
  async (_, status, code) => {
    const memory = createMemoryTurnQueues()('chess.com')
    // 调用要近 3 秒才送达；断开满 30 秒后还没送达的，平台会丢掉
    const deliver = async (send: () => unknown) => {
      await new Promise((resolve) => setTimeout(resolve, TURN_TIMEOUT_MS - 1))
      if (Date.now() > BACKGROUND_MS) return
      await send()
    }
    let cooledAt = 0
    let leftAt = 0
    const line: TurnQueue = {
      take: memory.take,
      coolDown: (ms) =>
        deliver(() => {
          cooledAt = Date.now()
          return memory.coolDown(ms)
        }),
      leave: (ticket) =>
        void deliver(() => {
          leftAt = Date.now()
          memory.leave(ticket)
        }),
    }
    const stuck = new ReadableStream({ cancel: () => new Promise(() => {}) })
    const api = {
      ...deps(
        slowly([11_000, status ? LIMITS.workMs - 11_001 : 60_000], (url, init) =>
          url.endsWith('/archives')
            ? chessComMonths(url, init)
            : new Response(stuck, { status: status ?? 200 }),
        ),
      ),
      queues: createQueues(() => line),
    }
    const failed = expect(importGames('chess.com', 'tester', api)).rejects.toMatchObject({ code })
    await vi.advanceTimersByTimeAsync(LIMITS.workMs - 2)
    // 同步处理近 5 秒：时间走了，计时器没触发
    vi.setSystemTime(Date.now() + TIMER_SLACK_MS - 1)
    await vi.advanceTimersByTimeAsync(2)
    expect(leftAt).toBe(0)
    await vi.advanceTimersByTimeAsync(2 * TURN_TIMEOUT_MS + CLEANUP_MS)
    await failed
    expect(leftAt).toBeGreaterThan(LIMITS.workMs + TIMER_SLACK_MS)
    expect(leftAt).toBeLessThan(BACKGROUND_MS)
    expect(cooledAt > 0).toBe(status === 429)
    // 不用等占用到期：没有冷却时下一位马上轮到
    expect((await memory.take('next', 1_000)).state).toBe(status ? 'cooling' : 'ready')
  },
)

it('请求都很慢：到总时限就中止并让位，不再发下一次；主程序的时钟不走也一样', async () => {
  const line = createMemoryTurnQueues()('chess.com')
  const api = {
    ...deps(slowly([11_000, 11_000, 11_000], chessComMonths)),
    queues: withClock(line, () => 0),
  }
  const slow = expect(importGames('chess.com', 'tester', api)).rejects.toMatchObject({
    code: 'SOURCE_TIMEOUT',
    status: 504,
  })
  await vi.advanceTimersByTimeAsync(LIMITS.workMs - 1)
  expect(api.calls.map(({ init }) => init?.signal?.aborted)).toEqual([false, false])
  expect((await line.take('next', 1_000)).state).toBe('waiting')
  await vi.advanceTimersByTimeAsync(1)
  await slow
  expect(api.calls).toHaveLength(2)
  expect(api.calls.at(-1)?.init?.signal?.aborted).toBe(true)
  expect(await line.take('next', 1_000)).toEqual({ state: 'ready' })
  expect(vi.getTimerCount()).toBe(0)
})

it('上一个请求结束时总时限已到，不再发下一个', async () => {
  const api = deps(async (url) => {
    await new Promise((resolve) => setTimeout(resolve, LIMITS.workMs))
    return chessComMonths(url)
  })
  const late = expect(importGames('chess.com', 'tester', api)).rejects.toMatchObject({
    code: 'SOURCE_TIMEOUT',
  })
  await vi.advanceTimersByTimeAsync(LIMITS.workMs)
  await late
  expect(api.calls).toHaveLength(1)
})

it('正常结束后不留计时', async () => {
  await importGames(
    'lichess',
    'tester',
    deps(() => ndjson(lichessGame('a'))),
  )
  expect(vi.getTimerCount()).toBe(0)
})

it('主程序的时钟落后、计时器也被同步处理拖晚：冷却没记下时，从收到 429 起仍挡满 60 秒', async () => {
  const memory = createMemoryTurnQueues()('chess.com')
  const line: TurnQueue = {
    ...memory,
    // 放行的结果过 2 秒才送到
    take: async (ticket, holdMs) => {
      const turn = await memory.take(ticket, holdMs)
      await new Promise((resolve) => setTimeout(resolve, 2_000))
      return turn
    },
    coolDown: () => Promise.reject(new Error('down')),
  }
  let lag = 0
  let limitedAt = 0
  const api = {
    ...deps(
      slowly([11_000, LIMITS.workMs - 13_001], (url, init) => {
        if (!url.endsWith('/archives')) {
          limitedAt = Date.now()
          return new Response('', { status: 429 })
        }
        // 同步处理 3 秒：真实时间走了，主程序的时钟和计时器都没走
        lag += 3_000
        vi.setSystemTime(Date.now() + 3_000)
        return chessComMonths(url, init)
      }),
    ),
    queues: withClock(line, () => Date.now() - lag),
  }
  const limited = expect(importGames('chess.com', 'tester', api)).rejects.toMatchObject({
    code: 'RATE_LIMITED',
  })
  await vi.advanceTimersByTimeAsync(LIMITS.workMs)
  await limited
  // 这个 429 比总时限还晚到，靠余量挡住
  expect(limitedAt).toBe(LIMITS.workMs + 2_999)
  vi.setSystemTime(limitedAt + 60_000)
  expect((await memory.take('next', 1_000)).state).toBe('waiting')
  vi.setSystemTime(LIMITS.holdMs)
  expect(await memory.take('next', 1_000)).toEqual({ state: 'ready' })
})

it('冷却没能记下时，从最晚收到 429 算起，占用仍挡满 60 秒', async () => {
  const memory = createMemoryTurnQueues()('lichess')
  const line: TurnQueue = { ...memory, coolDown: () => Promise.reject(new Error('down')) }
  let limited = true
  const api = {
    ...deps((url) => {
      if (!limited) return ndjson(lichessGame('a', asked(url)))
      vi.setSystemTime(Date.now() + LIMITS.workMs)
      return new Response('', { status: 429 })
    }),
    queues: createQueues(() => line),
  }
  await expect(importGames('lichess', 'one', api)).rejects.toMatchObject({ code: 'RATE_LIMITED' })
  limited = false
  const early = expect(importGames('lichess', 'two', api)).rejects.toMatchObject({
    code: 'IMPORT_BUSY',
  })
  await vi.advanceTimersByTimeAsync(30_000)
  await early
  await vi.advanceTimersByTimeAsync(20_000)
  const next = importGames('lichess', 'three', api)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(api.calls).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(LIMITS.holdMs - LIMITS.workMs - 59_000)
  await expect(next).resolves.toMatchObject({ username: 'three' })
})

it('等的人满了，新来的马上得到「太忙」，不发请求', async () => {
  const memory = createMemoryTurnQueues()
  const line = memory('lichess')
  for (let i = 0; i <= MAX_WAITING; i += 1) await line.take(`held${i}`, 60_000)
  const api = { ...deps(() => ndjson()), queues: createQueues(memory) }
  await expect(importGames('lichess', 'tester', api)).rejects.toMatchObject({
    code: 'IMPORT_BUSY',
    status: 503,
  })
  expect(api.calls).toHaveLength(0)
})

it('状态不对时先关掉对方的正文再让位，429 仍先记冷却；关不掉也照常返回', async () => {
  const run = async (status: number, cancel: () => Promise<void>) => {
    const steps: string[] = []
    const line: TurnQueue = {
      take: async () => ({ state: 'ready' }),
      leave: () => void steps.push('leave'),
      coolDown: async () => void steps.push('cool'),
    }
    const body = new ReadableStream({
      cancel: () => {
        steps.push('cancel')
        return cancel()
      },
    })
    const api = {
      ...deps(() => new Response(body, { status })),
      queues: createQueues(() => line),
    }
    const failed = expect(importGames('lichess', 'tester', api)).rejects.toBeInstanceOf(AppError)
    await vi.advanceTimersByTimeAsync(1_000)
    await failed
    return steps
  }
  const fine = async () => {}
  expect(await run(404, fine)).toEqual(['cancel', 'leave'])
  expect(await run(500, fine)).toEqual(['cancel', 'leave'])
  expect(await run(429, fine)).toEqual(['cool', 'cancel', 'leave'])
  expect(await run(404, () => Promise.reject(new Error('stuck')))).toEqual(['cancel', 'leave'])
  expect(await run(429, () => new Promise(() => {}))).toEqual(['cool', 'cancel', 'leave'])
})

it('轮到之后才交给后台办完：访客关掉页面也会让位，还在排队的不算', async () => {
  const kept: Promise<unknown>[] = []
  const queues = createQueues(createMemoryTurnQueues(), {
    waitUntil: (work) => void kept.push(work),
  })
  let fail = () => {}
  const first = expect(
    queues.lichess.run(() => new Promise((_, reject) => (fail = () => reject(new Error('gone'))))),
  ).rejects.toThrow('gone')
  const second = queues.lichess.run(async () => 'second')
  await vi.advanceTimersByTimeAsync(300)
  expect(kept).toHaveLength(1)
  fail()
  // 交给后台的那份不带错误，结束时已经让位
  await expect(kept[0]).resolves.toBeUndefined()
  await first
  await vi.advanceTimersByTimeAsync(100)
  await expect(second).resolves.toBe('second')
  expect(kept).toHaveLength(2)
})

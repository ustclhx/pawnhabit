// 导入棋局的全站排队与限次，在真实 workerd 上测：几个互不共享内存的主程序实例，加一个用仓库正式配置启动的计数 Worker。
// 对局平台是本机的假接口，不访问真实的 Chess.com 与 Lichess。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createMemoryTurnQueues } from '@pawnhabit/platform'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { unstable_startWorker } from 'wrangler'
import { createQueues, importGames } from '../src/features/chess/import/import.server.ts'

const path = (file: string) => fileURLToPath(new URL(file, import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'import-queue-'))
type Instance = Awaited<ReturnType<typeof unstable_startWorker>>

/** 假平台：记下谁来过、同时来了几个；`answer` 决定怎么回 */
const platform = {
  names: [] as string[],
  /** 已经排上队的人，由主程序拿到取号结果后来报 */
  queued: new Set<string>(),
  active: 0,
  most: 0,
  answer: (_name: string, response: ServerResponse): void | Promise<void> => void response.end(),
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const games = (name: string) =>
  JSON.stringify({
    id: name,
    variant: 'standard',
    speed: 'rapid',
    status: 'mate',
    lastMoveAt: 1,
    moves: 'e4 e5',
    pgn: '1. e4 e5 1-0',
    winner: 'white',
    players: { white: { user: { id: name, name } }, black: {} },
  })
const server = createServer(async (request, response) => {
  const name = decodeURIComponent(request.url ?? '')
    .split('?')[0]
    ?.split('/')
    .at(-1) as string
  if (request.url?.startsWith('/queued/')) {
    platform.queued.add(name)
    return void response.end()
  }
  platform.names.push(name)
  platform.active += 1
  platform.most = Math.max(platform.most, platform.active)
  response.once('close', () => {
    platform.active -= 1
  })
  await platform.answer(name, response)
})

/**
 * 数据目录按程序分开：同时启动的几个共用一个目录，会抢同一个 SQLite 文件，抢输的启动即崩（SQLITE_BUSY），
 * 而发给它的请求会一直没有回应。计数 Worker 重启时用回自己的目录，冷却才留得住。
 */
const start = (config: string, name: string) =>
  unstable_startWorker({
    config,
    dev: {
      server: { hostname: '127.0.0.1', port: 0 },
      inspector: false,
      // 启动失败只写日志、不抛给调用方，不能关掉
      logLevel: 'error',
      watch: false,
      remote: false,
      persist: join(root, 'state', name),
      registry: join(root, 'registry'),
    },
  })
const startLimiter = async () => {
  const worker = await start(path('../wrangler.limiter.jsonc'), 'limiter')
  await worker.ready
  return worker
}
const startMain = async (index: number) => {
  const config = join(root, `main-${index}.json`)
  writeFileSync(
    config,
    JSON.stringify({
      name: `import-main-${index}`,
      main: 'main.ts',
      compatibility_date: '2026-10-01',
      compatibility_flags: ['nodejs_compat'],
      vars: { PLATFORM: `http://127.0.0.1:${(server.address() as AddressInfo).port}` },
      durable_objects: {
        bindings: [
          ['RATE_LIMITER', 'RateLimitCounter'],
          ['IMPORT_QUEUE', 'ImportQueue'],
        ].map(([name, class_name]) => ({ name, class_name, script_name: 'pawnhabit-web-limiter' })),
      },
    }),
  )
  const worker = await start(config, `main-${index}`)
  await worker.ready
  return worker
}

let limiter: Instance
let mains: Instance[] = []
let visitor = 0
/** 每个用例用自己的一组队伍，冷却不带到下一个 */
let line = 0

/** 经第 index 个主程序导入；默认每次换一个访客，不碰限次 */
async function load(
  index: number,
  username: string,
  {
    ip = `198.51.100.${++visitor}`,
    source = 'lichess',
    holdMs = 20_000,
    workMs = holdMs,
  }: { ip?: string; source?: string; holdMs?: number; workMs?: number } = {},
) {
  const query = new URLSearchParams({
    platform: source,
    username,
    holdMs: String(holdMs),
    workMs: String(workMs),
    line: String(line),
  })
  const response = await (mains[index] as Instance).fetch(`http://localhost/?${query}`, {
    headers: { 'x-visitor': ip },
  })
  const body = (await response.json()) as {
    username?: string
    error?: { code: string; message: string; details?: { retryAfterSeconds?: number } }
  }
  return { status: response.status, ...body }
}

/**
 * 等导入走到某一步。计数程序的计数与取号都要先落盘才答复，CI 磁盘忙时走到假平台要一两秒，
 * `expect.poll` 默认只等 1 秒，不够。
 */
const arrived = <T>(read: () => T) => expect.poll(read, { timeout: 10_000 })

/** 等这个主程序连得上计数 Worker：刚启动或计数 Worker 刚重启时，本机要过一会儿才接上，期间都是 503 */
const connected = (index: number) =>
  vi.waitFor(
    async () => expect((await load(index, 'warm', { source: 'chess.com' })).status).not.toBe(503),
    { timeout: 15_000, interval: 100 },
  )

beforeAll(async () => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  writeFileSync(
    join(root, 'main.ts'),
    `import { createCloudflareBackgroundTasks, createCloudflareRateLimiter, createCloudflareTurnQueues } from ${JSON.stringify(path('../../../packages/platform/src/cloudflare/index.ts'))}
import { toErrorResponse } from ${JSON.stringify(path('../../../packages/shared/src/index.ts'))}
import { createQueues, importDeps, importGames } from ${JSON.stringify(path('../src/features/chess/import/import.server.ts'))}
export default {
  async fetch(request, env, ctx) {
    const query = new URL(request.url).searchParams
    try {
      const background = createCloudflareBackgroundTasks(ctx)
      const open = createCloudflareTurnQueues(env.IMPORT_QUEUE, background)
      const holdMs = Number(query.get('holdMs'))
      const workMs = Number(query.get('workMs'))
      const deps = importDeps({
        background,
        importQueues: { available: true, value: open },
        rateLimiter: createCloudflareRateLimiter(env.RATE_LIMITER),
        requestMeta: { clientIp: request.headers.get('x-visitor'), requestId: 'test' },
      })
      return Response.json(await importGames(query.get('platform'), query.get('username'), {
        ...deps,
        queues: createQueues((name) => {
          const line = open(query.get('line') + name)
          return {
            ...line,
            take: async (ticket, hold) => {
              const turn = await line.take(ticket, hold)
              await (await fetch(env.PLATFORM + '/queued/' + query.get('username'))).text()
              return turn
            },
          }
        }, background, { waitMs: 30_000, workMs, holdMs }),
        fetch: (url, init) => fetch(env.PLATFORM + new URL(url).pathname, init),
      }))
    } catch (error) {
      const { status, body } = toErrorResponse(error)
      return Response.json(body, { status })
    }
  },
}`,
  )
  ;[limiter, ...mains] = await Promise.all([startLimiter(), ...[0, 1, 2].map(startMain)])
  platform.answer = (_, response) => void response.end('{"archives":[]}')
  await Promise.all([0, 1, 2].map(connected))
}, 90_000)

beforeEach(() => {
  line += 1
  Object.assign(platform, { names: [], most: 0, queued: new Set() })
  platform.answer = async (name, response) => {
    await sleep(150)
    response.end(games(name))
  }
})

afterAll(async () => {
  await Promise.allSettled([limiter, ...mains].map((worker) => worker?.dispose()))
  server.closeAllConnections()
  server.close()
  rmSync(root, { recursive: true, force: true })
})

it('多个主程序实例同时导入，对外同一时间只有一个请求，先来先办；另一个平台不用等', async () => {
  const jobs: ReturnType<typeof load>[] = []
  let finish = () => {}
  // 第一个等其余的都按次序排上才办完
  platform.answer = async (name, response) => {
    if (name === 'player0') await new Promise<void>((resolve) => (finish = resolve))
    else await sleep(100)
    response.end(games(name))
  }
  const names = Array.from({ length: 6 }, (_, index) => `player${index}`)
  for (const [index, name] of names.entries()) {
    jobs.push(load(index % 3, name))
    // 确认排上了再来下一个：各主程序到计数 Worker 的快慢不一，不能靠间隔时间保证先后
    await arrived(() => platform.queued.has(name)).toBe(true)
  }
  await arrived(() => platform.active).toBe(1)
  finish()
  const results = await Promise.all(jobs)
  expect(results.map(({ status, username }) => [status, username])).toEqual(
    names.map((name) => [200, name]),
  )
  expect(platform.most).toBe(1)
  expect(platform.names).toEqual(names)

  platform.answer = (name, response) => {
    if (name !== 'slow') return void response.end('{"archives":[]}')
    finish = () => void response.end(games(name))
  }
  const slow = load(0, 'slow')
  await arrived(() => platform.active).toBe(1)
  expect(await load(1, 'other', { source: 'chess.com' })).toMatchObject({
    error: { code: 'NO_GAMES' },
  })
  finish()
  expect(await slow).toMatchObject({ status: 200 })
}, 30_000)

it('一个实例收到 429，全站一起停，计数 Worker 重启后仍然停着；已在排队的人也得到提示', async () => {
  platform.answer = async (_, response) => {
    await sleep(300)
    response.writeHead(429, { 'retry-after': '90' }).end()
  }
  const first = load(0, 'first')
  await arrived(() => platform.active).toBe(1)
  const queued = load(1, 'queued')
  const limited = { status: 429, error: { code: 'RATE_LIMITED' } }
  expect(await first).toMatchObject({
    ...limited,
    error: { details: { retryAfterSeconds: 90 } },
  })
  expect(await queued).toMatchObject(limited)

  await limiter.dispose()
  // 计数 Worker 不在时：不放行，也不对外请求
  expect(await load(2, 'offline')).toMatchObject({
    status: 503,
    error: { code: 'CACHE_UNAVAILABLE' },
  })
  limiter = await startLimiter()
  // 连上之前是 503；连上后仍在冷却，两种都不对外请求
  await expect.poll(async () => (await load(2, 'waking')).status, { timeout: 15_000 }).toBe(429)
  const later = await load(2, 'later')
  expect(later).toMatchObject(limited)
  expect(later.error?.message).toMatch(/^Lichess asked us to slow down\. Try again in \d+ seconds/)
  expect(later.error?.details?.retryAfterSeconds).toBeGreaterThan(50)
  expect(platform.names).toEqual(['first'])
}, 60_000)

it('正在导入的实例整个消失：到期之前不放行别人，到期后让位', async () => {
  const holdMs = 3_000
  const doomed = await startMain(3)
  mains.push(doomed)
  await Promise.all([0, 3].map(connected))
  let left = 0
  platform.answer = (name, response) => {
    if (name !== 'gone') response.end(games(name))
  }
  const gone = load(3, 'gone', { holdMs }).catch(() => null)
  await arrived(() => platform.active).toBe(1)
  const started = Date.now()
  await doomed.dispose()
  await gone
  const next = load(0, 'next', { holdMs }).then((result) => {
    left = Date.now() - started
    return result
  })
  expect(await next).toMatchObject({ status: 200, username: 'next' })
  // 计时起点略晚于放行的时刻，留 300 毫秒
  expect(left).toBeGreaterThan(holdMs - 300)
  expect(left).toBeLessThan(holdMs + 5_000)
}, 30_000)

it('对方报错却一直不发完正文：先断开再放下一个（自托管走的 Node 连接）', async () => {
  platform.answer = (name, response) => {
    if (name !== 'missing') return void response.end(games(name))
    response.writeHead(404)
    response.write('partial')
  }
  const deps = {
    queues: createQueues(createMemoryTurnQueues()),
    rateLimiter: { limit: async () => ({ success: true }) },
    clientIp: null,
    fetch: ((url: string, init?: RequestInit) =>
      fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}${new URL(url).pathname}`,
        init,
      )) as typeof fetch,
  }
  const missing = expect(importGames('lichess', 'missing', deps)).rejects.toMatchObject({
    code: 'PLAYER_NOT_FOUND',
  })
  const next = importGames('lichess', 'next', deps)
  await missing
  expect(await next).toMatchObject({ username: 'next' })
  expect(platform.names).toEqual(['missing', 'next'])
  expect(platform.most).toBe(1)
})

it('对方一直不回答：到总时限就中止并按超时结束，马上放下一个', async () => {
  platform.answer = (name, response) => {
    if (name !== 'stuck') response.end(games(name))
  }
  // 占用远比中止晚到期：下一位只能是等到让位才轮到，不会和还没断干净的连接撞在一起
  const holdMs = 20_000
  const started = Date.now()
  const stuck = load(0, 'stuck', { workMs: 1_000, holdMs })
  await arrived(() => platform.names).toEqual(['stuck'])
  const next = load(1, 'next')
  expect(await stuck).toMatchObject({ status: 504, error: { code: 'SOURCE_TIMEOUT' } })
  expect(await next).toMatchObject({ status: 200 })
  expect(Date.now() - started).toBeLessThan(holdMs / 2)
  expect(platform.most).toBe(1)
}, 30_000)

it('同一来源 10 分钟 10 次，几个实例合起来算；超限的不对外请求，别的访客照常', async () => {
  platform.answer = (name, response) => void response.end(games(name))
  await Promise.all([0, 1, 2].map(connected))
  platform.names = []
  const ip = '203.0.113.9'
  const results = await Promise.all(
    Array.from({ length: 13 }, (_, index) => load(index % 3, `visit${index}`, { ip })),
  )
  const denied = results.filter(({ status }) => status !== 200)
  expect(denied).toHaveLength(3)
  for (const result of denied)
    expect(result).toEqual({
      status: 429,
      // 等多久取自真实窗口
      error: { code: 'RATE_LIMITED', message: expect.stringMatching(/10 minutes.*PGN/) },
    })
  expect(platform.names).toHaveLength(10)
  expect(platform.most).toBe(1)
  expect(await load(0, 'someone')).toMatchObject({ status: 200 })
}, 30_000)

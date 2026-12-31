import { env, evictDurableObject, runInDurableObject } from 'cloudflare:test'
import { AppError } from '@pawnhabit/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ImportQueue } from '../src/cloudflare/import-queue.ts'
import { createCloudflareTurnQueues } from '../src/cloudflare/index.ts'
import { MAX_WAITING, type TurnLineState } from '../src/index.ts'

const HOLD_MS = 60_000
let run = 0
/** 每个用例用自己的队伍 */
const nextLine = () => {
  const id = env.IMPORT_QUEUE.idFromName(`queue-${run++}`)
  const line = env.IMPORT_QUEUE.get(id)
  return {
    line,
    stored: () =>
      runInDurableObject(line, (_, state) => state.storage.kv.get<TurnLineState>('line')),
    /** 改掉存储并让对象重启，不靠等待 */
    rewrite: async (change: (state: TurnLineState) => TurnLineState) => {
      await runInDurableObject(line, (_, state) => {
        const saved = state.storage.kv.get<TurnLineState>('line')
        if (saved) state.storage.kv.put('line', change(saved))
      })
      await evictDurableObject(line)
    },
  }
}

afterEach(() => vi.restoreAllMocks())

describe('导入队伍的对象', () => {
  it('先来先办，一次一个，办完轮到下一个', async () => {
    const { line } = nextLine()
    expect(await line.take('a', HOLD_MS)).toEqual({ state: 'ready' })
    expect(await line.take('b', HOLD_MS)).toEqual({ state: 'waiting', ahead: 1 })
    expect(await line.take('c', HOLD_MS)).toEqual({ state: 'waiting', ahead: 2 })
    // 放行的结果没送到、又问了一次，仍然是它
    expect(await line.take('a', HOLD_MS)).toEqual({ state: 'ready' })
    await line.leave('a')
    expect(await line.take('c', HOLD_MS)).toEqual({ state: 'waiting', ahead: 1 })
    expect(await line.take('b', HOLD_MS)).toEqual({ state: 'ready' })
  })

  it('重启后冷却照旧，次序和正在办的人都还在', async () => {
    const { line } = nextLine()
    await line.take('a', HOLD_MS)
    await line.take('b', HOLD_MS)
    await line.take('c', HOLD_MS)
    await evictDurableObject(line)
    // 重启后 c 先来问，也不会插到 b 前面，更不会和 a 同时放行
    expect(await line.take('c', HOLD_MS)).toEqual({ state: 'waiting', ahead: 2 })
    await line.coolDown(90_000)
    await line.leave('a')
    await evictDurableObject(line)
    const turn = await line.take('b', HOLD_MS)
    expect(turn.state).toBe('cooling')
    if (turn.state === 'cooling') expect(turn.leftMs).toBeGreaterThan(80_000)
    // 较短的冷却不会把已定的结束时间提前
    await line.coolDown(1)
    expect((await line.take('c', HOLD_MS)).state).toBe('cooling')
  })

  it('冷却一记下就保存：还没让位时重启，冷却仍在', async () => {
    const { line } = nextLine()
    await line.take('a', HOLD_MS)
    await line.coolDown(90_000)
    await evictDurableObject(line)
    expect((await line.take('b', HOLD_MS)).state).toBe('cooling')
  })

  it('等的人满了就不再接，也不写存储；已在队里的次序不变，空出位置后再接', async () => {
    const { line, stored } = nextLine()
    await line.take('a', HOLD_MS)
    const queued = Array.from({ length: MAX_WAITING }, (_, index) => `w${index}`)
    for (const ticket of queued) await line.take(ticket, HOLD_MS)
    await runInDurableObject(line, (queue, state) => {
      const put = vi.spyOn(state.storage.kv, 'put')
      expect(queue.take('extra', HOLD_MS)).toEqual({ state: 'full' })
      expect(put).not.toHaveBeenCalled()
      put.mockRestore()
    })
    expect((await stored())?.waiting).toEqual(queued)
    expect(await line.take(`w${MAX_WAITING - 1}`, HOLD_MS)).toEqual({
      state: 'waiting',
      ahead: MAX_WAITING,
    })
    await line.leave('a')
    expect(await line.take('w0', HOLD_MS)).toEqual({ state: 'ready' })
    expect(await line.take('extra', HOLD_MS)).toEqual({ state: 'waiting', ahead: MAX_WAITING })
  })

  it('冷却结束后恢复放行', async () => {
    const { line, rewrite } = nextLine()
    await line.take('a', HOLD_MS)
    await line.coolDown(90_000)
    await line.leave('a')
    await rewrite((state) => ({ ...state, coolUntil: Date.now() - 1 }))
    expect(await line.take('b', HOLD_MS)).toEqual({ state: 'ready' })
  })

  it('正在办的人消失后到期让位，重启也不会重新计时', async () => {
    const { line, stored, rewrite } = nextLine()
    await line.take('gone', HOLD_MS)
    const until = (await stored())?.holder?.until
    await evictDurableObject(line)
    expect((await stored())?.holder?.until).toBe(until)
    expect((await line.take('next', HOLD_MS)).state).toBe('waiting')
    await rewrite((state) => ({ ...state, holder: { ticket: 'gone', until: Date.now() - 1 } }))
    expect(await line.take('next', HOLD_MS)).toEqual({ state: 'ready' })
    // 迟到的让位只认自己的号码
    await line.leave('gone')
    expect((await line.take('later', HOLD_MS)).state).toBe('waiting')
  })

  it('重启前就走掉的排队者到期清掉，后面的人不会一直等', async () => {
    const { line } = nextLine()
    await line.take('a', HOLD_MS)
    await line.take('gone', HOLD_MS)
    await line.take('b', HOLD_MS)
    await evictDurableObject(line)
    await line.leave('a')
    expect(await line.take('b', HOLD_MS)).toEqual({ state: 'waiting', ahead: 1 })
    await runInDurableObject(line, async (queue) => {
      const now = Date.now()
      vi.spyOn(Date, 'now').mockImplementation(() => now + 6_000)
      expect(queue.take('b', HOLD_MS)).toEqual({ state: 'ready' })
      vi.restoreAllMocks()
    })
  })

  it('等待中的重复询问不写存储，也不存访客信息', async () => {
    const { line, stored } = nextLine()
    await line.take('a', HOLD_MS)
    await line.take('b', HOLD_MS)
    await runInDurableObject(line, (queue, state) => {
      const put = vi.spyOn(state.storage.kv, 'put')
      for (let i = 0; i < 5; i++) queue.take('b', HOLD_MS)
      expect(put).not.toHaveBeenCalled()
    })
    expect(await stored()).toEqual({
      coolUntil: 0,
      holder: { ticket: 'a', until: expect.any(Number) },
      waiting: ['b'],
    })
  })

  it('保存失败时不放行，恢复后照常', async () => {
    const { line } = nextLine()
    await runInDurableObject(line, (queue, state) => {
      const put = vi.spyOn(state.storage.kv, 'put').mockImplementation(() => {
        throw new Error('disk')
      })
      expect(() => queue.take('a', HOLD_MS)).toThrow('disk')
      put.mockRestore()
    })
    expect(await line.take('b', HOLD_MS)).toEqual({ state: 'ready' })
  })
})

describe('主 Worker 这一侧', () => {
  const background = () => {
    const pending: Promise<unknown>[] = []
    return { pending, waitUntil: (promise: Promise<unknown>) => void pending.push(promise) }
  }
  const replaced = (methods: object) =>
    ({
      idFromName: (name: string) => env.IMPORT_QUEUE.idFromName(name),
      get: () => methods,
    }) as unknown as DurableObjectNamespace<ImportQueue>

  it('不同的名称是不同的队；让位与冷却交给后台延续', async () => {
    const tasks = background()
    const open = createCloudflareTurnQueues(env.IMPORT_QUEUE, tasks)
    expect(await open('chess.com').take('a', HOLD_MS)).toEqual({ state: 'ready' })
    expect(await open('lichess').take('b', HOLD_MS)).toEqual({ state: 'ready' })
    open('chess.com').leave('a')
    await open('lichess').coolDown(60_000)
    expect(tasks.pending).toHaveLength(2)
    await Promise.all(tasks.pending)
    expect(await open('chess.com').take('c', HOLD_MS)).toEqual({ state: 'ready' })
    expect((await open('lichess').take('d', HOLD_MS)).state).toBe('cooling')
  })

  it.each([
    ['抛错', () => Promise.reject(new Error('internal ticket-1'))],
    ['一直没有结果', () => new Promise<never>(() => {})],
  ])('%s：503，日志不含号码与异常正文；让位失败不影响调用方', async (_, fail) => {
    const lines: unknown[] = []
    vi.spyOn(console, 'warn').mockImplementation((...args) => void lines.push(args))
    const tasks = background()
    const queue = createCloudflareTurnQueues(
      replaced({ take: fail, leave: fail, coolDown: fail }),
      tasks,
      { timeoutMs: 20 },
    )('lichess')
    for (const call of [queue.take('ticket-1', HOLD_MS), queue.coolDown(1)]) {
      const error = await call.then(
        () => null,
        (reason: unknown) => reason,
      )
      expect(error).toBeInstanceOf(AppError)
      expect(error).toMatchObject({ code: 'CACHE_UNAVAILABLE', status: 503 })
    }
    queue.leave('ticket-1')
    await Promise.all(tasks.pending)
    expect(lines).toHaveLength(3)
    expect(JSON.stringify(lines)).toContain('import_queue.unavailable')
    expect(JSON.stringify(lines)).not.toContain('ticket-1')
  })

  it('没有绑定：503', () => {
    expect(() => createCloudflareTurnQueues(undefined, background())('lichess')).toThrow(
      expect.objectContaining({ code: 'CAPABILITY_UNAVAILABLE', status: 503 }),
    )
  })
})

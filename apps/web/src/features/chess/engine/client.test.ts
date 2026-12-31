import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EngineClient, type EngineWorker, IDLE_RELEASE_MS } from './client.ts'

const FEN = '8/5pk1/1r1b2pp/4R3/P3P3/3P3P/5PP1/6K1 w - - 1 31'

/** 按脚本应答的引擎线程；`go` 默认不出结果，由用例决定何时回 */
class FakeWorker implements EngineWorker {
  onmessage: EngineWorker['onmessage'] = null
  onerror: EngineWorker['onerror'] = null
  readonly sent: string[] = []
  terminated = false
  answersStop = true
  postMessage(message: string) {
    this.sent.push(message)
    if (message === 'uci') this.say('id name Stockfish 19 Lite', 'uciok')
    if (message === 'isready') this.say('readyok')
    if (message === 'stop' && this.answersStop) this.say('bestmove e5b5')
  }
  terminate() {
    this.terminated = true
  }
  say(...lines: string[]) {
    for (const data of lines)
      queueMicrotask(() => this.onmessage?.({ data } as unknown as MessageEvent))
  }
  get searches() {
    return this.sent.filter((line) => line.startsWith('go')).length
  }
}

let workers: FakeWorker[]
let engine: EngineClient
const worker = (index = 0) => {
  const found = workers[index]
  if (!found) throw new Error(`worker ${index} was not created`)
  return found
}
const settle = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => {
  vi.useFakeTimers()
  workers = []
  engine = new EngineClient(() => {
    const created = new FakeWorker()
    workers.push(created)
    return created
  })
})
afterEach(() => vi.useRealTimers())

it('同一个线程逐个计算，备选取同一深度里最后算齐的一轮', async () => {
  const first = engine.evaluate({ fen: FEN, nodes: 8000, moveTimeMs: 250, choices: 2 })
  const second = engine.evaluate({ fen: FEN, nodes: 100 })
  await settle()
  expect(worker().searches).toBe(1)
  expect(worker().sent).toContain('go nodes 8000 movetime 250')
  worker().say(
    'info depth 9 multipv 1 score cp -120 nodes 4000 pv e5b5 b6b5',
    'info depth 9 multipv 2 score mate -1 nodes 4000 pv e5d5 b6b1',
    'info depth 10 multipv 1 score cp -131 nodes 7900 pv e5b5',
    'info depth 11 multipv 1 score cp -90 upperbound nodes 8000 pv e5b5',
    'bestmove e5b5 ponder b6b5',
  )
  const result = await first
  expect(result.bestMove).toBe('e5b5')
  expect(result.lines.map(({ rank, depth, score }) => ({ rank, depth, score }))).toEqual([
    { rank: 1, depth: 9, score: { kind: 'cp', value: -120 } },
    { rank: 2, depth: 9, score: { kind: 'mate', value: -1 } },
  ])
  await settle()
  expect(worker().searches).toBe(2)
  worker().say('bestmove (none)')
  expect((await second).bestMove).toBeNull()
  expect(workers).toHaveLength(1)
})

it('取消时马上回复，引擎停稳后才算下一个；排队中的取消不会开始计算', async () => {
  const running = new AbortController()
  const queued = new AbortController()
  const first = engine.evaluate({ fen: FEN, nodes: 1, signal: running.signal })
  const second = engine.evaluate({ fen: FEN, nodes: 2, signal: queued.signal })
  const third = engine.evaluate({ fen: FEN, nodes: 3 })
  const rejected = [
    expect(first).rejects.toMatchObject({ name: 'AbortError' }),
    expect(second).rejects.toMatchObject({ name: 'AbortError' }),
  ]
  await settle()
  queued.abort()
  running.abort()
  await Promise.all(rejected)
  await settle()
  expect(worker().sent.filter((line) => line.startsWith('go'))).toEqual([
    'go nodes 1',
    'go nodes 3',
  ])
  worker().say('bestmove e5b5')
  expect((await third).bestMove).toBe('e5b5')
  expect(workers).toHaveLength(1)
})

it('单步超时先停下用已有结果；停不下来就关掉，下次重新加载', async () => {
  const slow = engine.evaluate({ fen: FEN, nodes: 1, timeoutMs: 500 })
  await vi.advanceTimersByTimeAsync(500)
  expect(await slow).toMatchObject({ bestMove: 'e5b5', timedOut: true })

  worker().answersStop = false
  const stuck = expect(engine.evaluate({ fen: FEN, nodes: 1, timeoutMs: 500 })).rejects.toThrow(
    'stopped responding',
  )
  await vi.advanceTimersByTimeAsync(1_500)
  await stuck
  expect(worker().terminated).toBe(true)

  const next = engine.evaluate({ fen: FEN, nodes: 1 })
  await settle()
  worker(1).say('bestmove e5b5')
  expect((await next).bestMove).toBe('e5b5')
})

it('空闲三分钟释放，期间再用重新计时', async () => {
  const info = await engine.start()
  expect(info.name).toBe('Stockfish 19 Lite')
  await vi.advanceTimersByTimeAsync(IDLE_RELEASE_MS - 1)
  await engine.start()
  await vi.advanceTimersByTimeAsync(IDLE_RELEASE_MS - 1)
  expect(worker().terminated).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(worker().terminated).toBe(true)
})

it('线程加载失败时报错，之后可以重试', async () => {
  const failing = expect(engine.start()).rejects.toThrow('boom')
  await Promise.resolve()
  worker().onerror?.({ message: 'boom' } as ErrorEvent)
  await failing
  await expect(engine.start()).resolves.toMatchObject({ name: 'Stockfish 19 Lite' })
  expect(workers).toHaveLength(2)
})

it('局面文字里带换行（可夹带指令）时拒绝', async () => {
  await expect(engine.evaluate({ fen: `${FEN}\nquit`, nodes: 1 })).rejects.toThrow('FEN')
  expect(workers).toHaveLength(0)
})

it('首着重复的一轮不算；算齐的一轮不被结束时的重报改掉', async () => {
  const search = engine.evaluate({ fen: FEN, nodes: 1, choices: 2 })
  await settle()
  worker().say(
    'info depth 8 multipv 1 score cp 30 nodes 1 pv e5b5',
    'info depth 8 multipv 2 score cp 10 nodes 1 pv e5d5',
    'info depth 8 multipv 2 score cp 99 nodes 1 pv e5a5',
    'info depth 9 multipv 1 score cp 50 nodes 1 pv e5a5',
    'info depth 9 multipv 2 score cp 40 nodes 1 pv e5a5',
    'bestmove e5a5',
  )
  const { lines } = await search
  expect(lines.map(({ depth, moves, score }) => [depth, moves[0], score.value])).toEqual([
    [8, 'e5b5', 30],
    [8, 'e5d5', 10],
  ])
})

it('只比较指定的几步，并先清空引擎记住的局面', async () => {
  const search = engine.evaluate({
    fen: FEN,
    nodes: 5,
    choices: 4,
    only: ['e5b5', 'e5d5'],
    fresh: true,
  })
  await settle()
  const { sent } = worker()
  expect(sent).toContain('setoption name MultiPV value 2')
  expect(sent.indexOf('ucinewgame')).toBeLessThan(sent.indexOf(`position fen ${FEN}`))
  expect(sent).toContain('go nodes 5 searchmoves e5b5 e5d5')
  worker().say('bestmove e5b5')
  await search
})

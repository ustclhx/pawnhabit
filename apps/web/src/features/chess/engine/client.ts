import { ENGINE_RELEASE } from './release.ts'
import { type EngineLine, parseBestMove, parseInfo } from './uci.ts'

/** 引擎所在的后台线程：只用文字指令通信，不从业务代码导入引擎（GPLv3 与站点代码分开） */
export interface EngineWorker {
  postMessage(message: string): void
  terminate(): void
  onmessage: ((event: MessageEvent) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
}

export interface EvaluateRequest {
  /** 合法局面；由调用方先用 chess.js 校验 */
  readonly fen: string
  /** 算力上限（搜索的局面数）。按节点数限制，复杂局面不会比简单局面慢很多 */
  readonly nodes: number
  /** 时间上限（毫秒），与 nodes 先到先停 */
  readonly moveTimeMs?: number
  /** 要几个备选走法，默认 1 */
  readonly choices?: number
  /** 只在这几步里比较（引擎写法），省略时看全部走法 */
  readonly only?: readonly string[]
  /** 先清空引擎记住的局面：结果只由局面和算力决定，与之前算过什么无关 */
  readonly fresh?: boolean
  /** 单步超时（毫秒）：到点让引擎停下，用已有结果；仍不响应就关掉引擎并报错 */
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
}

export interface Evaluation {
  /** 没有合法走法时为 null */
  readonly bestMove: string | null
  /** 按第几选择排序，全部取自同一轮算完的深度，首着互不相同 */
  readonly lines: readonly EngineLine[]
  readonly elapsedMs: number
  /** 到单步超时才停下的结果，算力没用满 */
  readonly timedOut: boolean
}

export interface EngineInfo {
  /** 引擎自报的名称与版本 */
  readonly name: string
  /** 从创建线程到可以接收局面的时间（含下载） */
  readonly loadMs: number
}

/**
 * 备选要放在一起比，就得是同一深度的：取最深的一轮「每个名次都算完」的结果。
 * 引擎到上限时会把上一轮的名次重报一遍，已经齐了的一轮不再改动。
 */
export class Rounds {
  readonly #rounds = new Map<number, Map<number, EngineLine>>()
  readonly choices: number
  constructor(choices: number) {
    this.choices = choices
  }

  add(line: EngineLine): void {
    const round = this.#rounds.get(line.depth) ?? new Map<number, EngineLine>()
    this.#rounds.set(line.depth, round)
    if (this.choices === 1 || round.size < this.choices) round.set(line.rank, line)
  }

  /** 合法走法比要的少时，取名次最全的一轮 */
  best(): EngineLine[] {
    const rounds = [...this.#rounds]
      .sort(([a], [b]) => b - a)
      .map(([, round]) => [...round.values()].sort((a, b) => a.rank - b.rank))
      .filter((lines) => new Set(lines.map(({ moves }) => moves[0])).size === lines.length)
    const full = Math.max(0, ...rounds.map((lines) => lines.length))
    return rounds.find((lines) => lines.length === full) ?? []
  }
}

export class EngineError extends Error {
  override readonly name = 'EngineError'
}

const LOAD_TIMEOUT_MS = 60_000
const DEFAULT_TIMEOUT_MS = 10_000
/** 发出停止后等引擎交回结果的时间，超过就关掉重建 */
const STOP_GRACE_MS = 1_000
/** 空闲这么久就关掉引擎，释放手机内存 */
export const IDLE_RELEASE_MS = 3 * 60_000
const HASH_MB = 16

interface Session {
  readonly worker: EngineWorker
  readonly ready: Promise<EngineInfo>
  /** 当前接收引擎输出的一方；同一时间只有一个 */
  listen: ((line: string) => void) | null
  /** 线程出错或被关掉时通知正在等待的一方 */
  fail: ((error: Error) => void) | null
  choices: number
}

const createWorker = (): EngineWorker => new Worker(ENGINE_RELEASE.script.url)

/**
 * 引擎客户端：整页共用一个引擎线程，逐个计算、可取消、空闲自动释放、出错后下次使用时重建。
 */
export class EngineClient {
  #create: () => EngineWorker
  #session: Session | null = null
  /** 前一个任务结束的时刻；排队靠它串起来 */
  #tail: Promise<unknown> = Promise.resolve()
  #pending = 0
  #idle: ReturnType<typeof setTimeout> | undefined

  constructor(create: () => EngineWorker = createWorker) {
    this.#create = create
  }

  /** 加载引擎（已加载时直接返回）；evaluate 会自动调用 */
  start(): Promise<EngineInfo> {
    return this.#enqueue(() => this.#open().ready)
  }

  evaluate(request: EvaluateRequest): Promise<Evaluation> {
    if (/[\r\n]/.test(request.fen))
      return Promise.reject(new EngineError('FEN must be a single line'))
    const { signal } = request
    if (signal?.aborted) return Promise.reject(signal.reason)
    // 取消后立即回复调用方；引擎停稳之前，队列里的下一个任务仍在等
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(signal?.reason)
      signal?.addEventListener('abort', onAbort, { once: true })
      this.#enqueue(() => this.#run(request))
        .then(resolve, reject)
        .finally(() => signal?.removeEventListener('abort', onAbort))
    })
  }

  /** 立即关掉引擎；正在算的任务报错，之后再用会重新加载 */
  release(): void {
    clearTimeout(this.#idle)
    this.#close(new EngineError('The engine was closed'))
  }

  #enqueue<T>(task: () => Promise<T>): Promise<T> {
    clearTimeout(this.#idle)
    this.#pending += 1
    const result = this.#tail.then(task)
    this.#tail = result
      .catch(() => undefined)
      .then(() => {
        this.#pending -= 1
        if (this.#pending === 0 && this.#session)
          this.#idle = setTimeout(() => this.release(), IDLE_RELEASE_MS)
      })
    return result
  }

  #close(error: Error): void {
    const session = this.#session
    if (!session) return
    this.#session = null
    session.worker.onmessage = null
    session.worker.onerror = null
    session.worker.terminate()
    session.fail?.(error)
  }

  #open(): Session {
    if (this.#session) return this.#session
    const started = performance.now()
    const worker = this.#create()
    let resolveReady: (info: EngineInfo) => void = () => {}
    let rejectReady: (error: Error) => void = () => {}
    const ready = new Promise<EngineInfo>((resolve, reject) => {
      resolveReady = resolve
      rejectReady = reject
    })
    const session: Session = { worker, ready, listen: null, fail: rejectReady, choices: 1 }
    this.#session = session
    worker.onmessage = ({ data }) => session.listen?.(String(data))
    worker.onerror = (event) =>
      this.#close(new EngineError(event.message || 'The engine failed to load'))
    const timer = setTimeout(
      () => this.#close(new EngineError('The engine took too long to load')),
      LOAD_TIMEOUT_MS,
    )
    let name: string = ENGINE_RELEASE.name
    session.listen = (line) => {
      if (line.startsWith('id name ')) name = line.slice('id name '.length).trim()
      else if (line === 'uciok') {
        worker.postMessage(`setoption name Hash value ${HASH_MB}`)
        worker.postMessage('isready')
      } else if (line === 'readyok') {
        session.listen = null
        session.fail = null
        resolveReady({ name, loadMs: performance.now() - started })
      }
    }
    worker.postMessage('uci')
    ready.catch(() => undefined).finally(() => clearTimeout(timer))
    return session
  }

  async #run(request: EvaluateRequest): Promise<Evaluation> {
    const { fen, nodes, moveTimeMs, only, fresh, signal } = request
    const { timeoutMs = DEFAULT_TIMEOUT_MS } = request
    const choices = Math.min(request.choices ?? 1, only?.length ?? Number.POSITIVE_INFINITY)
    signal?.throwIfAborted()
    const session = this.#open()
    await session.ready
    signal?.throwIfAborted()
    const { worker } = session
    const started = performance.now()
    const rounds = new Rounds(choices)
    let timedOut = false
    let grace: ReturnType<typeof setTimeout> | undefined
    const stop = () => {
      worker.postMessage('stop')
      grace ??= setTimeout(
        () => this.#close(new EngineError('The engine stopped responding')),
        STOP_GRACE_MS,
      )
    }
    const watchdog = setTimeout(() => {
      timedOut = true
      stop()
    }, timeoutMs)
    signal?.addEventListener('abort', stop, { once: true })
    try {
      const bestMove = await new Promise<string | null>((resolve, reject) => {
        session.fail = reject
        session.listen = (line) => {
          const info = parseInfo(line)
          if (info) rounds.add(info)
          else if (line === 'readyok') search()
          const move = parseBestMove(line)
          if (move !== undefined) resolve(move)
        }
        if (session.choices !== choices) {
          worker.postMessage(`setoption name MultiPV value ${choices}`)
          session.choices = choices
        }
        const search = () => {
          worker.postMessage(`position fen ${fen}`)
          const time = moveTimeMs === undefined ? '' : ` movetime ${moveTimeMs}`
          worker.postMessage(
            `go nodes ${nodes}${time}${only ? ` searchmoves ${only.join(' ')}` : ''}`,
          )
        }
        if (!fresh) return search()
        worker.postMessage('ucinewgame')
        worker.postMessage('isready')
      })
      signal?.throwIfAborted()
      return {
        bestMove,
        lines: rounds.best(),
        elapsedMs: performance.now() - started,
        timedOut,
      }
    } finally {
      clearTimeout(watchdog)
      clearTimeout(grace)
      signal?.removeEventListener('abort', stop)
      session.listen = null
      session.fail = null
    }
  }
}

let shared: EngineClient | undefined

/** 整页共用的引擎 */
export function getEngine(): EngineClient {
  shared ??= new EngineClient()
  return shared
}

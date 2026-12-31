import type { BackgroundTasks, TurnQueue } from '@pawnhabit/platform'
import { AppError } from '@pawnhabit/shared'

/** 前面每多一个人就晚 100 毫秒来问，最慢 1 秒一次：人多时不把队伍问垮，快轮到的人仍然及时 */
const POLL_MS = 100
const MAX_POLL_MS = 1_000
/** 让位前的收尾最多等多久：对方的连接关不掉也不能拖住访客 */
export const CLEANUP_MS = 1_000

export interface Clock {
  now(): number
  sleep(ms: number): Promise<void>
}

const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

/** 平台要求停一会儿：由 429 引出，或正在冷却 */
export class SourceRateLimited extends AppError {
  constructor(
    readonly seconds: number,
    name: string,
  ) {
    super(
      'RATE_LIMITED',
      `${name} asked us to slow down. Try again in ${seconds} seconds, or paste a PGN now.`,
      { status: 429, publicDetails: { retryAfterSeconds: seconds } },
    )
  }
}

export interface QueueLimits {
  /** 最多排多久 */
  readonly waitMs: number
  /** 从取号算起，对外请求总共能用多久，到点全部中止 */
  readonly workMs: number
  /** 没有让位时，位置多久后到期由后面的人接手；比 `workMs` 长出限流后最少要停的时间 */
  readonly holdMs: number
}

/** 轮到之后的这段占用 */
export interface Hold {
  /** 总时限到了就取消：每次对外请求都要带上它，已取消就不能再发 */
  readonly signal: AbortSignal
  /** 让位之前要做完的收尾，例如关掉对方没发完的正文；失败或迟迟不结束都不影响结果 */
  beforeLeave(cleanup: () => Promise<unknown> | undefined): void
}

const busy = () =>
  new AppError(
    'IMPORT_BUSY',
    'Too many people are importing. Try again shortly, or paste a PGN now.',
    { status: 503 },
  )

/**
 * 一个平台的请求队列：先来先办，全站同一时间只有一个请求在外面；收到限流后全站停一段时间。
 * 队伍本身在 `line` 里：Cloudflare 上是全站一份的 Durable Object，自托管是进程内的一份。
 */
export class PlatformQueue {
  constructor(
    private readonly name: string,
    private readonly limits: QueueLimits,
    private readonly line: TurnQueue,
    private readonly background?: BackgroundTasks,
    private readonly clock: Clock = systemClock,
  ) {}

  async run<T>(task: (hold: Hold) => Promise<T>): Promise<T> {
    const ticket = crypto.randomUUID()
    let until: number
    try {
      until = await this.#turn(ticket, this.clock.now() + this.limits.waitMs)
    } catch (error) {
      this.line.leave(ticket)
      throw error
    }
    const work = this.#work(ticket, until, task)
    // 轮到之后访客关掉页面，也把这次办完：否则没人记下限流、没人让位，全站要一直等到占用到期
    this.background?.waitUntil(work.catch(() => undefined))
    return work
  }

  async #work<T>(ticket: string, until: number, task: (hold: Hold) => Promise<T>): Promise<T> {
    const cleanups: (() => Promise<unknown> | undefined)[] = []
    let release = true
    // 刚收到放行结果，这时的时钟是准的，只读这一次，之后全靠计时器：Workers 的时钟在同步执行中不走，再读可能偏早
    // （https://developers.cloudflare.com/workers/reference/security-model/ ，2026-12-31 核对）
    const expiry = new AbortController()
    const expire = () => expiry.abort(new DOMException('Import ran out of time', 'TimeoutError'))
    const left = until - this.clock.now()
    const timer = left > 0 ? setTimeout(expire, left) : expire()
    try {
      return await task({
        signal: expiry.signal,
        beforeLeave: (cleanup) => void cleanups.push(cleanup),
      })
    } catch (error) {
      // 停多久没能记下时不让位：占用到期之前，全站仍然没有人再去请求
      if (error instanceof SourceRateLimited)
        release = await this.line.coolDown(error.seconds * 1_000).then(
          () => true,
          () => false,
        )
      throw error
    } finally {
      if (timer) clearTimeout(timer)
      if (cleanups.length > 0)
        await Promise.race([
          Promise.allSettled(cleanups.map(async (cleanup) => cleanup())),
          this.clock.sleep(CLEANUP_MS),
        ])
      if (release) this.line.leave(ticket)
    }
  }

  /** 等到轮到为止，返回对外请求的绝对期限 */
  async #turn(ticket: string, deadline: number): Promise<number> {
    for (;;) {
      // 从取号之前算起：放行的结果送得再晚、程序停顿再久，期限都不会晚于队伍那边的到期时间
      const asked = this.clock.now()
      const turn = await this.line.take(ticket, this.limits.holdMs)
      if (turn.state === 'ready') return asked + this.limits.workMs
      if (turn.state === 'cooling')
        throw new SourceRateLimited(Math.ceil(turn.leftMs / 1_000), this.name)
      if (turn.state === 'full') throw busy()
      const left = deadline - this.clock.now()
      if (left <= 0) throw busy()
      await this.clock.sleep(Math.min(POLL_MS * turn.ahead, MAX_POLL_MS, left))
    }
  }
}

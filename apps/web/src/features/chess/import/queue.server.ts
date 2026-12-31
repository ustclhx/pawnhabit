import type { TurnQueue } from '@pawnhabit/platform'
import { AppError } from '@pawnhabit/shared'

/** 前面每多一个人就晚 100 毫秒来问，最慢 1 秒一次：人多时不把队伍问垮，快轮到的人仍然及时 */
const POLL_MS = 100
const MAX_POLL_MS = 1_000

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

/**
 * 一个平台的请求队列：先来先办，全站同一时间只有一个请求在外面；收到限流后全站停一段时间。
 * 队伍本身在 `line` 里：Cloudflare 上是全站一份的 Durable Object，自托管是进程内的一份。
 */
export class PlatformQueue {
  constructor(
    private readonly name: string,
    private readonly limits: { readonly waitMs: number; readonly holdMs: number },
    private readonly line: TurnQueue,
    private readonly clock: Clock = systemClock,
  ) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    const ticket = crypto.randomUUID()
    const deadline = this.clock.now() + this.limits.waitMs
    let release = true
    try {
      await this.#turn(ticket, deadline)
      try {
        return await task()
      } catch (error) {
        // 停多久没能记下时不让位：占用到期之前，全站仍然没有人再去请求
        if (error instanceof SourceRateLimited)
          release = await this.line.coolDown(error.seconds * 1_000).then(
            () => true,
            () => false,
          )
        throw error
      }
    } finally {
      if (release) this.line.leave(ticket)
    }
  }

  async #turn(ticket: string, deadline: number): Promise<void> {
    for (;;) {
      const turn = await this.line.take(ticket, this.limits.holdMs)
      if (turn.state === 'ready') return
      if (turn.state === 'cooling')
        throw new SourceRateLimited(Math.ceil(turn.leftMs / 1_000), this.name)
      const left = deadline - this.clock.now()
      if (left <= 0)
        throw new AppError(
          'IMPORT_BUSY',
          'Too many people are importing. Try again shortly, or paste a PGN now.',
          { status: 503 },
        )
      await this.clock.sleep(Math.min(POLL_MS * turn.ahead, MAX_POLL_MS, left))
    }
  }
}

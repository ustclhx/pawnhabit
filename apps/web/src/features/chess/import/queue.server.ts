import { AppError } from '@pawnhabit/shared'

const POLL_MS = 100
/** 排队的人每次轮询续一次；这么久没续说明请求已经断开，让出位置 */
const WAITING_TTL_MS = 5_000

export interface Clock {
  now(): number
  sleep(ms: number): Promise<void>
}

const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

export const rateLimited = (seconds: number, name: string) =>
  new AppError(
    'RATE_LIMITED',
    `${name} asked us to slow down. Try again in ${seconds} seconds, or paste a PGN now.`,
    { status: 429, publicDetails: { retryAfterSeconds: seconds } },
  )

/**
 * 一个平台的请求队列：先来先办，同一时间只有一个请求在外面；收到限流后全体停一段时间。
 *
 * 状态是带有效期的号码牌，靠各请求自己轮询，不让一个请求去等另一个请求的 Promise：
 * 访客关掉页面时 workerd 会丢弃那次请求，它的 Promise 永远不完成，后面的人就全卡住了。
 * 只在单进程内有效；上线到多个实例时要换成全局的一份（Durable Object）。
 */
export class PlatformQueue {
  readonly #tickets: { expires: number }[] = []
  #coolUntil = 0

  constructor(
    private readonly name: string,
    private readonly limits: { readonly waitMs: number; readonly holdMs: number },
    private readonly clock: Clock = systemClock,
  ) {}

  /** 从现在起停 ms 毫秒，期间的请求直接返回限流提示 */
  coolDown(ms: number): void {
    this.#coolUntil = Math.max(this.#coolUntil, this.clock.now() + ms)
  }

  #checkCooling(): void {
    const left = this.#coolUntil - this.clock.now()
    if (left > 0) throw rateLimited(Math.ceil(left / 1000), this.name)
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    this.#checkCooling()
    const ticket = { expires: this.clock.now() + WAITING_TTL_MS }
    this.#tickets.push(ticket)
    const deadline = this.clock.now() + this.limits.waitMs
    try {
      while (!this.#isFirst(ticket)) {
        if (this.clock.now() >= deadline)
          throw new AppError(
            'IMPORT_BUSY',
            'Too many people are importing. Try again shortly, or paste a PGN now.',
            {
              status: 503,
            },
          )
        await this.clock.sleep(POLL_MS)
        ticket.expires = this.clock.now() + WAITING_TTL_MS
      }
      // 排队期间前面的人可能刚碰到限流
      this.#checkCooling()
      ticket.expires = this.clock.now() + this.limits.holdMs
      return await task()
    } finally {
      const at = this.#tickets.indexOf(ticket)
      if (at >= 0) this.#tickets.splice(at, 1)
    }
  }

  #isFirst(ticket: { expires: number }): boolean {
    const now = this.clock.now()
    // 停顿太久被当成断开、让出了位置的人回来时，要重新排到队尾，不能当成轮到自己
    if (!this.#tickets.includes(ticket)) {
      ticket.expires = now + WAITING_TTL_MS
      this.#tickets.push(ticket)
    }
    for (let first = this.#tickets[0]; first && first !== ticket; first = this.#tickets[0]) {
      if (first.expires > now) return false
      this.#tickets.shift()
    }
    return true
  }
}

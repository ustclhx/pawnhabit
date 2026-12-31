/** 排队的人每次轮询续一次；这么久没续说明请求已经断开，让出位置 */
const WAITING_TTL_MS = 5_000

/** 一条队最多多少人在等：一次导入通常要一两秒，排在更后面的人等到超时也轮不到，不如马上告诉他 */
export const MAX_WAITING = 50

/** 一次排队调用最多等多久，超时按不可用处理；占用时限要把它算进去，见 `TurnQueue.take` */
export const TURN_TIMEOUT_MS = 3_000

export type Turn =
  | { readonly state: 'ready' }
  /** 前面还有几个，含正在办的那个 */
  | { readonly state: 'waiting'; readonly ahead: number }
  | { readonly state: 'cooling'; readonly leftMs: number }
  /** 等的人已满，没有排进去 */
  | { readonly state: 'full' }

/**
 * 一条队：先来先办，同一时间只有一个在办；冷却期间谁都不办。
 * 靠各请求拿着号码自己来问，不让一个请求去等另一个：访客关掉页面时 workerd 会丢弃那次请求，等它的人就全卡住了。
 */
export interface TurnQueue {
  /**
   * 排队，或再问一次轮到没有。轮到后最多占 `holdMs`，过期由后面的人接手；
   * 时限从队伍放行时算起，调用方收到结果可能晚 `TURN_TIMEOUT_MS`，所以调用方要从发出这次调用之前算自己的期限。
   */
  take(ticket: string, holdMs: number): Promise<Turn>
  /** 办完或不等了，让出位置。失败不影响调用方：位置到期自动让出 */
  leave(ticket: string): void
  /** 从现在起停 ms 毫秒；已经在停的取较晚的结束时间 */
  coolDown(ms: number): Promise<void>
}

/** 按名称取一条队，同名的是同一条 */
export type OpenTurnQueue = (name: string) => TurnQueue

export interface TurnLineState {
  readonly coolUntil: number
  readonly holder?: { readonly ticket: string; readonly until: number } | undefined
  readonly waiting: readonly string[]
}

/**
 * 队伍的规则，两种目标共用：Cloudflare 上由 Durable Object 保存状态，自托管与本地演示放在进程内存里。
 * 冷却时间、正在办的人与先后次序每次变动都先保存再生效；排队的人多久没来问只记在内存里，
 * 重启后各给一次完整的期限，还在的人会接着来问，走了的到期清掉，队伍不会卡住。
 */
export class TurnLine {
  #state: TurnLineState
  readonly #seen = new Map<string, number>()
  readonly #save: (state: TurnLineState) => void
  readonly #now: () => number

  constructor(
    saved?: TurnLineState,
    save: (state: TurnLineState) => void = () => {},
    now: () => number = () => Date.now(),
  ) {
    this.#save = save
    this.#now = now
    this.#state = saved ?? { coolUntil: 0, waiting: [] }
    for (const ticket of this.#state.waiting) this.#seen.set(ticket, now() + WAITING_TTL_MS)
  }

  #commit(next: TurnLineState): void {
    this.#save(next)
    this.#state = next
    for (const ticket of this.#seen.keys())
      if (!next.waiting.includes(ticket)) this.#seen.delete(ticket)
  }

  take(ticket: string, holdMs: number): Turn {
    const now = this.#now()
    const { coolUntil, waiting: line } = this.#state
    if (coolUntil > now) {
      this.leave(ticket)
      return { state: 'cooling', leftMs: coolUntil - now }
    }
    const holder =
      this.#state.holder && this.#state.holder.until > now ? this.#state.holder : undefined
    // 上次放行的结果没送到，又问了一次
    if (holder?.ticket === ticket) return { state: 'ready' }

    // 停顿太久、位置已被清掉的人回来时排到队尾，不会插到别人前面
    const waiting = line.filter((one) => one === ticket || (this.#seen.get(one) ?? 0) > now)
    const dropped = waiting.length < line.length
    const joined = !waiting.includes(ticket)
    if (joined && waiting.length >= MAX_WAITING) return { state: 'full' }
    if (joined) waiting.push(ticket)
    const ahead = waiting.indexOf(ticket) + (holder ? 1 : 0)
    if (ahead === 0) {
      this.#commit({
        coolUntil,
        holder: { ticket, until: now + holdMs },
        waiting: waiting.slice(1),
      })
      return { state: 'ready' }
    }
    if (joined || dropped) this.#commit({ coolUntil, holder, waiting })
    this.#seen.set(ticket, now + WAITING_TTL_MS)
    return { state: 'waiting', ahead }
  }

  leave(ticket: string): void {
    const { coolUntil, holder, waiting } = this.#state
    if (holder?.ticket !== ticket && !waiting.includes(ticket)) return
    this.#commit({
      coolUntil,
      holder: holder?.ticket === ticket ? undefined : holder,
      waiting: waiting.filter((one) => one !== ticket),
    })
  }

  coolDown(ms: number): void {
    const coolUntil = this.#now() + ms
    if (coolUntil > this.#state.coolUntil) this.#commit({ ...this.#state, coolUntil })
  }
}

/** 进程内的队伍：只在单个进程内有效，重启即清空。自托管（单进程）、本地演示与测试用 */
export function createMemoryTurnQueues(now?: () => number): OpenTurnQueue {
  const queues = new Map<string, TurnQueue>()
  return (name) => {
    let queue = queues.get(name)
    if (!queue) {
      const line = new TurnLine(undefined, undefined, now)
      queue = {
        take: async (ticket, holdMs) => line.take(ticket, holdMs),
        leave: (ticket) => line.leave(ticket),
        coolDown: async (ms) => line.coolDown(ms),
      }
      queues.set(name, queue)
    }
    return queue
  }
}

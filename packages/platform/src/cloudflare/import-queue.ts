import { DurableObject } from 'cloudflare:workers'
import { type Turn, TurnLine, type TurnLineState } from '../turn-queue.ts'

/**
 * 导入棋局的全站队伍：每个对局平台一个实例，规则在 ../turn-queue.ts。
 * 与限流计数一样由独立的计数 Worker（apps/web/wrangler.limiter.jsonc）导出，主 Worker 经绑定调用。
 *
 * 状态写进存储再答复：实例闲置就休眠并清空内存，发布与平台维护也会重启它；写入没有落盘时运行时不会把结果发给调用方
 * （https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/ ，2026-12-28 核对）。
 * 存的只有冷却结束时间与随机号码，每个实例一行，不含访客和棋手的信息；到期在下次有人来问时判断，不需要定时清理。
 */
export class ImportQueue extends DurableObject {
  readonly #line = new TurnLine(this.ctx.storage.kv.get<TurnLineState>('line'), (state) =>
    this.ctx.storage.kv.put('line', state),
  )

  take(ticket: string, holdMs: number): Turn {
    return this.#line.take(ticket, holdMs)
  }

  leave(ticket: string): void {
    this.#line.leave(ticket)
  }

  coolDown(ms: number): void {
    this.#line.coolDown(ms)
  }
}

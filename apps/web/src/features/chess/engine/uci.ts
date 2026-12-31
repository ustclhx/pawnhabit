/** 引擎文字协议（UCI）的解析：纯函数，不依赖浏览器。 */

/** 行棋方视角：cp 为百分之一兵；mate 为剩余步数，正数是行棋方将死对方，0 是行棋方已被将死 */
export type EngineScore =
  | { readonly kind: 'cp'; readonly value: number }
  | { readonly kind: 'mate'; readonly value: number }

export interface EngineLine {
  /** 第几选择，从 1 起 */
  readonly rank: number
  readonly depth: number
  readonly score: EngineScore
  /** 主线，如 `e2e4` */
  readonly moves: readonly string[]
  readonly nodes: number
}

/** 解析一行 `info`；只取带完整分数和主线的行，上下界分数（尚未算完）不要 */
export function parseInfo(text: string): EngineLine | null {
  const words = text.trim().split(/\s+/)
  if (words[0] !== 'info' || words.includes('lowerbound') || words.includes('upperbound'))
    return null
  const after = (name: string) => {
    const at = words.indexOf(name)
    return at < 0 ? undefined : words[at + 1]
  }
  const number = (name: string) => {
    const value = Number(after(name) ?? Number.NaN)
    return Number.isInteger(value) ? value : null
  }
  const pv = words.indexOf('pv')
  const depth = number('depth')
  const kind = after('score')
  if (pv < 0 || depth === null || (kind !== 'cp' && kind !== 'mate')) return null
  const value = number(kind)
  if (value === null) return null
  return {
    rank: number('multipv') ?? 1,
    depth,
    score: { kind, value },
    moves: words.slice(pv + 1),
    nodes: number('nodes') ?? 0,
  }
}

/** 解析 `bestmove`；不是该行返回 undefined，没有合法走法（将死或逼和）返回 null */
export function parseBestMove(text: string): string | null | undefined {
  const [head, move] = text.trim().split(/\s+/)
  if (head !== 'bestmove') return undefined
  return !move || move === '(none)' ? null : move
}

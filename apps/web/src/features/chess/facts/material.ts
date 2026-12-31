import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js'
import { balance, type Ply, settle, type Taken, worthOf } from './exchange.ts'

/** 经棋规库验证的一步 */
export interface Step {
  readonly san: string
  readonly uci: string
  readonly color: Color
  readonly piece: PieceSymbol
  readonly from: Square
  readonly to: Square
  readonly capture: Taken | null
  readonly promotion: PieceSymbol | null
  readonly check: boolean
  readonly mate: boolean
  readonly before: string
  readonly after: string
}

export const other = (color: Color): Color => (color === 'w' ? 'b' : 'w')

/** 从 fen 起逐手走一遍；遇到不合法的走法就截断，返回的每一步都经棋规库验证 */
export function replay(fen: string, moves: readonly string[]): Step[] {
  const chess = new Chess(fen)
  const steps: Step[] = []
  for (const text of moves) {
    try {
      const move = chess.move({
        from: text.slice(0, 2),
        to: text.slice(2, 4),
        ...(text[4] && { promotion: text[4] }),
      })
      const square = (move.isEnPassant() ? `${move.to[0]}${move.from[1]}` : move.to) as Square
      steps.push({
        san: move.san,
        uci: move.lan,
        color: move.color,
        piece: move.piece,
        from: move.from,
        to: move.to,
        capture: move.captured ? { by: move.color, piece: move.captured, square } : null,
        promotion: move.promotion ?? null,
        check: chess.isCheck(),
        mate: chess.isCheckmate(),
        before: move.before,
        after: move.after,
      })
    } catch {
      break
    }
  }
  return steps
}

type Shift = Pick<Ply, 'from' | 'to'>

/** 这一步挪动了哪些子：易位时王和车一起动 */
function shifts({ san, from, to }: Step): readonly Shift[] {
  if (!san.startsWith('O-O')) return [{ from, to }]
  const rank = from[1]
  const [corner, landing] = san.startsWith('O-O-O') ? ['a', 'd'] : ['h', 'f']
  return [
    { from, to },
    { from: `${corner}${rank}` as Square, to: `${landing}${rank}` as Square },
  ]
}

/** 走完这几步后站在 square 的子，最开始在哪一格：同一个子换了格子也认得出来 */
function originIn(moves: readonly (readonly Shift[])[], square: Square): Square {
  return moves.reduceRight<Square>(
    (now, moved) => moved.find(({ to }) => to === now)?.from ?? now,
    square,
  )
}
export const originOf = (line: readonly Step[], square: Square): Square =>
  originIn(line.map(shifts), square)

/** 起点在 origin 的子，走完这条线后在哪一格；中途被吃掉返回 null */
export function whereAfter(line: readonly Step[], origin: Square): Square | null {
  let now = origin
  for (const step of line) {
    const moved = shifts(step).find(({ from }) => from === now)
    if (moved) now = moved.to
    else if (step.capture?.square === now) return null
  }
  return now
}

/** 某一步的吃子或升变；index 是在线里的位置，交换推演里才吃到的排在线之后 */
export interface Capture extends Taken {
  readonly index: number
  /** 被吃（或升变）的子在起点局面里站的格子：两条线里是不是同一个子看它，不看被吃的格子 */
  readonly origin: Square
}

/** 走到某一步、再把交换走到平静后，双方各丢了什么 */
export interface Exchange {
  /** color 一方相对起点净得的子力，丢子为负 */
  readonly net: number
  /** color 一方丢的、得的；同价值的已互相抵掉，按价值从高到低 */
  readonly lost: readonly Capture[]
  readonly won: readonly Capture[]
  /** 交换没推演完，净得不能当结论 */
  readonly cut: boolean
  /** 走到平静为止又走了哪几步，接在给定的线后面 */
  readonly rest: readonly string[]
}

/** 逐步核算：第 i 项是走完前 i + 1 步、再走到平静的结果 */
export const ledger = (fen: string, line: readonly Step[], color: Color): Exchange[] =>
  line.map((_, index) => settled(fen, line.slice(0, index + 1), color))

/** 走完这条线、再把交换走到平静后，双方各丢了什么 */
function settled(fen: string, line: readonly Step[], color: Color): Exchange {
  const start = balance(fen, color)
  const step = line.at(-1)
  if (!step) return { net: 0, lost: [], won: [], cut: false, rest: [] }
  const { value, path, cut } = settle(step.after)
  const plies = [
    ...line.map((played) => ({
      moved: shifts(played),
      taken: [
        ...(played.capture ? [played.capture] : []),
        ...(played.promotion
          ? [
              {
                kind: 'promotion' as const,
                by: played.color,
                piece: played.promotion,
                square: played.to,
              },
            ]
          : []),
      ],
    })),
    ...path.map(({ from, to, taken }) => ({ moved: [{ from, to }], taken })),
  ]
  const all = plies.flatMap(({ moved, taken }, at): Capture[] =>
    taken.map((item) => ({
      ...item,
      index: at,
      origin: originIn(
        plies.slice(0, at).map((ply) => ply.moved),
        item.kind === 'promotion' ? (moved[0]?.from ?? item.square) : item.square,
      ),
    })),
  )
  const byValue = (a: Capture, b: Capture) => worthOf(b) - worthOf(a) || a.index - b.index
  const lost = all.filter(({ by }) => by !== color).sort(byValue)
  const won = all.filter(({ by }) => by === color).sort(byValue)
  // 等价的互相抵掉：先抵同一格上的互吃，再抵隔得最近的，剩下的才是真正白丢（白得）的那个
  const cancel = (match: (mine: Capture, theirs: Capture) => boolean) => {
    for (const mine of [...lost]) {
      const [pair] = won
        .filter((theirs) => worthOf(theirs) === worthOf(mine) && match(mine, theirs))
        .sort((a, b) => Math.abs(a.index - mine.index) - Math.abs(b.index - mine.index))
      if (!pair) continue
      won.splice(won.indexOf(pair), 1)
      lost.splice(lost.indexOf(mine), 1)
    }
  }
  cancel(
    (mine, theirs) => mine.square === theirs.square && Math.abs(mine.index - theirs.index) === 1,
  )
  cancel(() => true)
  const net = (other(step.color) === color ? value : -value) - start
  const rest = path.map(({ from, to, taken }) => {
    const promoted = taken.find(({ kind }) => kind === 'promotion')
    return `${from}${to}${promoted?.piece ?? ''}`
  })
  return { net, lost, won, cut, rest }
}

export interface Forced {
  /** 应得最好时，被攻击的一方净丢多少、丢了什么、换到什么 */
  readonly loss: Exchange
  /** 证据线：从同时攻击的那一步起，到换完为止，loss 里的每一笔都在这条线里真的走到 */
  readonly line: readonly Step[]
  /** 每一种合法应法之后，都真的会丢掉一个被攻击的子。为假时只证明了会丢这么多，不能说一定丢其中一个 */
  readonly certain: boolean
}

/**
 * 同时攻击几个目标的那一步（line 的最后一步）之后，被攻击的一方把每一种合法应法都试过。
 * 引擎的线里对手常常先去吃别的，只看线里吃了什么会漏算。这里分别回答两个问题：
 * 最好也要丢多少（loss）；是不是每一种应法都保不住列出的目标（certain，按棋子的身份逐个应法核对）。
 * 应得好就不会多丢子，或交换没推演完，返回 null。preferred 是引擎的应法，一样好时用它作证据线。
 */
export function unavoidable(
  fen: string,
  line: readonly Step[],
  targets: readonly Square[],
  preferred?: string,
): Forced | null {
  const last = line.at(-1)
  if (!last) return null
  const victim = other(last.color)
  const now = settled(fen, line, victim)
  if (now.cut) return null
  const tried: { reply: Step; result: Exchange; proof: Step[]; hit: boolean }[] = []
  for (const { lan } of new Chess(last.after).moves({ verbose: true })) {
    const [reply] = replay(last.after, [lan])
    // 应着直接将死对方，就谈不上丢子
    if (!reply || reply.mate) return null
    const result = settled(fen, [...line, reply], victim)
    if (result.cut) return null
    const proof = replay(last.after, [lan, ...result.rest])
    // 看的是那个子本身：它走开后在别处被吃也算丢，别的子补到原格被吃不算
    const hit = targets.some((square) => whereAfter(proof, square) === null)
    tried.push({ reply, result, proof, hit })
  }
  const most = Math.max(...tried.map(({ result }) => result.net))
  // 比「对手吃完这一步就收手」至少再多丢一个子
  if (tried.length === 0 || now.net - most < 2) return null
  const best = tried.filter(({ result, hit }) => hit && result.net === most)
  const shown = best.find(({ reply }) => reply.uci === preferred) ?? best[0]
  if (!shown) return null
  const certain = tried.every(
    ({ reply, hit }) =>
      hit ||
      // 对手这时更想吃别的：只要马上去吃目标也至少赚这么多，目标同样保不住
      new Chess(reply.after).moves({ verbose: true }).some(({ lan }) => {
        const [take] = replay(reply.after, [lan])
        if (!take || !targets.some((square) => whereAfter([reply, take], square) === null))
          return false
        const after = settled(fen, [...line, reply, take], victim)
        return !after.cut && after.net <= most
      }),
  )
  return { loss: shown.result, line: [last, ...shown.proof], certain }
}

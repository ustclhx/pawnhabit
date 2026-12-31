import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js'
import { passFen, type RefinedMove } from '../analysis/analyze.ts'
import { ENGINE_RELEASE } from '../engine/release.ts'
import { type GameMove, type ParsedGame, parseTimeControl } from '../game/pgn.ts'
import { VALUE, worthOf } from './exchange.ts'
import {
  type Capture,
  type Exchange,
  ledger,
  originOf,
  other,
  replay,
  type Step,
  unavoidable,
  whereAfter,
} from './material.ts'

/** 判定规则改了就加一：讲解由保存的引擎结果现算，不需要重跑引擎 */
export const RULES_VERSION = 5

/** 全站统一的六类毛病；证据不足时不硬归类 */
export type Habit = 'REPLY' | 'THREAT' | 'LOOSE' | 'CHANCE' | 'KING' | 'CONVERT'

export interface PieceAt {
  readonly piece: PieceSymbol
  readonly square: Square
  readonly owner: 'you' | 'opponent'
}

export type ClaimType =
  /** 对手能强制将死 */
  | 'ALLOWED_MATE'
  /** 走完这步直接逼和 */
  | 'STALEMATE'
  /** 交换走到平静后净丢子 */
  | 'LOST_MATERIAL'
  /** 丢的子没有任何合法的回吃 */
  | 'NO_RECAPTURE'
  /** 有子看着那一格，却因被牵制或正被将军吃不回来 */
  | 'GUARD_CANNOT_TAKE'
  /** 走开的子原本保护着丢掉的子 */
  | 'REMOVED_GUARD'
  /** 走开的子原本挡着对手的线 */
  | 'OPENED_LINE'
  /** 走到了会被吃的格子 */
  | 'MOVED_INTO_CAPTURE'
  | 'FORK'
  | 'DISCOVERED'
  | 'SKEWER'
  | 'PIN'
  /** 对手这一步新攻击到的子，最值钱的在前，最多两个 */
  | 'ATTACK'
  /** 王前的兵走开了，惩罚线里的将军正是因此才走得成（把兵放回去就不成立） */
  | 'KING_OPENED'
  /** 对手马上用车或后将军，换成更好的走法就没有这一将 */
  | 'HEAVY_CHECK'
  /** 对手这一步将军或攻击，换成更好的走法就做不到 */
  | 'AVOIDABLE'
  /** 空着测试：不管怎么走，对手本来就能这样走 */
  | 'ALREADY_THREATENED'
  | 'MISSED_MATE'
  | 'MISSED_MATERIAL'
  | 'LOST_ADVANTAGE'
  /** 以下说明更好的走法为什么好，只取它这一步本身做到的事 */
  /** 会丢的那个子在更好的线里一直没有被吃掉 */
  | 'BEST_KEEPS'
  | 'BEST_SAVES'
  | 'BEST_GUARDS'
  | 'BEST_TAKES_ATTACKER'
  | 'BEST_STOPS'
  | 'BEST_CHECKS'
  | 'BEST_CASTLES'
  | 'BEST_FORK'
  /** 实战让王所在的线失去己方的兵，更好的走法没有 */
  | 'BEST_KEEPS_PAWN'

export interface Claim {
  readonly type: ClaimType
  /** 证据在哪条线、第几步（从 0 起） */
  readonly line: 'played' | 'refutation' | 'best' | 'threat'
  readonly step: number
  readonly pieces: readonly PieceAt[]
  readonly net?: number
}

export interface Material {
  readonly net: number
  /** 不是丢（得）子，而是对手（自己）的兵升变；target 是升成的子 */
  readonly promotion?: true
  /** 主要丢（得）的子与吃掉它的那一步在线里的位置 */
  readonly step: number
  readonly target: PieceAt
  /** 这个子在失误前的局面里站的格子 */
  readonly origin: Square
  readonly lost: readonly PieceSymbol[]
  readonly won: readonly PieceSymbol[]
  /** 双方丢的子是否都核对清楚：在引擎的线里真的吃到，或试遍应法证明躲不掉；否则只说主要的子，不报交换细目 */
  readonly exact: boolean
  /** 上面的细目到线里第几步才全部走到；演示至少要演到这里 */
  readonly through: number
  /** 细目不在引擎的线里，而在另一种合法应法里：从这一步起、每一笔都真的走到的证据线，演示用它 */
  readonly line?: readonly Step[]
  /** 只证明了至少丢 net 这么多，丢哪个子要看怎么应：不说一定丢什么，只说同时攻击了什么 */
  readonly open?: true
}

export type Context = 'opening' | 'time'

/** 一步失误的全部已验证事实。讲解文字只能引用这里的走法、棋子与格子 */
export interface MistakeFactsV1 {
  readonly schema: 1
  readonly id: string
  readonly rulesVersion: number
  readonly engine: string
  readonly side: Color
  readonly fenBefore: string
  readonly winBefore: number
  readonly winAfter: number
  readonly played: Step
  readonly best: Step
  /** 对手的惩罚线：从实战这一步之后开始，对手先走 */
  readonly refutation: readonly Step[]
  /** 更好的走法与后续 */
  readonly bestLine: readonly Step[]
  readonly habit: Habit | 'UNCLEAR'
  readonly contexts: readonly Context[]
  readonly clock: { readonly left: number; readonly spent: number } | null
  /** 对手几步将死（只在整条线走到将死时给出） */
  readonly mateIn: number | null
  readonly missedMateIn: number | null
  readonly harm: Material | null
  readonly gain: Material | null
  readonly claims: readonly Claim[]
}

/** 丢（得）这么多子力才算「丢子」；一个兵单独作为较轻的一档 */
const PIECE = 2
const PAWN = 1
const BIG_LEAD = 75
const LEAD_LOST = 10

const at = (piece: PieceSymbol, square: Square, owner: PieceAt['owner']): PieceAt => ({
  piece,
  square,
  owner,
})

const attackersOf = (chess: Chess, square: Square, color: Color) => chess.attackers(square, color)

const piecesOf = (chess: Chess, color: Color) =>
  chess
    .board()
    .flat()
    .filter((piece) => piece?.color === color)
    .map((piece) => piece as { square: Square; type: PieceSymbol; color: Color })

/** 同一个子在两条线里都会丢（得到）：不是这一步造成的差别 */
const same = (a: Capture, b: Capture) =>
  a.kind === b.kind && a.piece === b.piece && a.by === b.by && a.origin === b.origin
const total = (captures: readonly Capture[]) =>
  captures.reduce((sum, item) => sum + worthOf(item), 0)

/**
 * 从逐步核算里挑一个站得住的结论。交换没推演完的那几步不作数；要同时满足：
 * - 之后一直没有变好（丢子）或变差（得子），避免把会被吃回去的子说成白丢；
 * - 另一条线里不会同样发生（按棋子的身份比，不按被吃的格子）；
 * - 引擎的线里真的吃到了，而且在 near 认可的步数内，不拿几步之后的吃子当原因。
 */
function settledResult(
  ledgers: readonly Exchange[],
  sign: 1 | -1,
  least: number,
  you: Color,
  baseline: Exchange | undefined,
  near: (capture: Capture) => boolean,
): Material | null {
  const found = ledgers.flatMap((entry, index) => {
    const rest = ledgers
      .slice(index)
      .filter(({ cut }) => !cut)
      .map(({ net }) => net * sign)
    if (entry.cut || entry.net * sign < least || Math.min(...rest) < entry.net * sign) return []
    // 另一条线总账上也丢（得）了，才扣掉两边相同的子；那边是等价换掉的，不算同样发生
    const shared = baseline !== undefined && (baseline.cut || baseline.net * sign > 0)
    const only = (mine: readonly Capture[], theirs: readonly Capture[] = []) =>
      shared ? mine.filter((one) => !theirs.some((item) => same(item, one))) : mine
    let lost = only(entry.lost, baseline?.lost)
    let won = only(entry.won, baseline?.won)
    let net = total(won) - total(lost)
    // 两条线丢（得）的是同一个子，但这一边换到的更少（更多）：差的那部分才是这一步造成的
    const worse = entry.net - (baseline?.net ?? 0)
    if (shared && !baseline.cut && net * sign < least && worse * sign >= least)
      [lost, won, net] = [entry.lost, entry.won, worse]
    const [main] = sign < 0 ? lost : won
    if (!main || net * sign < least || main.index > index || !near(main)) return []
    return [
      {
        net,
        step: main.index,
        ...(main.kind === 'promotion' && { promotion: true as const }),
        // 升变的子属于升变的一方，被吃的子属于另一方
        target: at(
          main.piece,
          main.square,
          (main.by === you) === (main.kind === 'promotion') ? 'you' : 'opponent',
        ),
        origin: main.origin,
        lost: lost.map(({ piece }) => piece),
        won: won.map(({ piece }) => piece),
        // 隔几步才换完的，已经掺进别的事：不报细目
        exact:
          index <= main.index + 3 &&
          [...lost, ...won].every((item) => item.kind === undefined && item.index <= index),
        through: Math.min(index, Math.max(...[...lost, ...won].map((item) => item.index))),
      },
    ]
  })
  // 最先吃到的最能说明原因；同一次吃子取最早已经算清的结果，不把后面无关的吃子并进来
  return found.sort((a, b) => a.step - b.step || Number(b.exact) - Number(a.exact))[0] ?? null
}

/** 走到将死的那一步是谁走的 */
const mates = (line: readonly Step[], color: Color) => {
  const last = line.at(-1)
  return last?.mate === true && last.color === color ? Math.ceil(line.length / 2) : null
}

/** 落子后这个子攻击到的要紧目标：王、更值钱的子，或没有保护的子。两个以上就是捉双 */
function threatened(step: Step): { piece: PieceSymbol; square: Square }[] {
  const chess = new Chess(step.after)
  const enemy = other(step.color)
  const mover = step.promotion ?? step.piece
  return piecesOf(chess, enemy)
    .filter(({ square, type }) => {
      if (!attackersOf(chess, square, step.color).includes(step.to)) return false
      if (type === 'k' || VALUE[type] > VALUE[mover]) return true
      return VALUE[type] >= 3 && attackersOf(chess, square, enemy).length === 0
    })
    .map(({ square, type }) => ({ piece: type, square }))
    .sort(
      (a, b) =>
        Number(b.piece === 'k') - Number(a.piece === 'k') || VALUE[b.piece] - VALUE[a.piece],
    )
}

/** 这一步让开线路后，另一个远程子新攻击到的目标 */
function uncovered(
  step: Step,
): { from: Square; piece: PieceSymbol; target: Square; hit: PieceSymbol }[] {
  const before = new Chess(step.before)
  const after = new Chess(step.after)
  return piecesOf(after, other(step.color))
    .filter(({ type }) => type === 'k' || VALUE[type] >= 3)
    .flatMap(({ square, type }) => {
      const old = attackersOf(before, square, step.color)
      return attackersOf(after, square, step.color)
        .filter((from) => from !== step.to && !old.includes(from))
        .flatMap((from) => {
          const piece = after.get(from)?.type
          return piece && 'bqr'.includes(piece) ? [{ from, piece, target: square, hit: type }] : []
        })
    })
}

/** 拿掉这个子，王就被将军：它动不了 */
function pinned(fen: string, square: Square, color: Color): boolean {
  const chess = new Chess(fen)
  if (chess.isCheck() || chess.get(square)?.type === 'k') return false
  const king = chess.findPiece({ type: 'k', color })[0]
  chess.remove(square)
  return king !== undefined && chess.isAttacked(king, other(color))
}

/** 在 fen 里照样走这一步、照样将军（或照样攻击到 target）。用来证明一件事是不是这一步造成的 */
function stillWorks(fen: string, step: Step, target: PieceAt | null): boolean {
  const chess = new Chess(fen)
  const [again] = replay(fen, [step.uci])
  if (!again || again.piece !== step.piece || chess.turn() !== step.color) return false
  if (!target) return again.check
  const after = new Chess(again.after)
  return (
    after.get(target.square)?.type === target.piece &&
    after.get(target.square)?.color === other(step.color) &&
    attackersOf(after, target.square, step.color).includes(step.to)
  )
}

/** 丢子是怎么发生的：只看惩罚线里真的吃到的那一步 */
function harmClaims(before: string, played: Step, line: readonly Step[], harm: Material): Claim[] {
  const claims: Claim[] = []
  const you = played.color
  const { square } = harm.target
  const add = (type: ClaimType, step: number, pieces: PieceAt[]) =>
    claims.push({ type, line: 'refutation', step, pieces })
  add('LOST_MATERIAL', harm.step, [harm.target])
  claims[0] = { ...(claims[0] as Claim), net: harm.net }
  if (harm.promotion) return claims
  const first = line[0] as Step
  const take = line[harm.step]
  if (!take) return claims

  // 吃掉之后还能不能合法地吃回来
  const taken = new Chess(take.after)
  const back = taken.moves({ verbose: true }).filter(({ to }) => to === take.to)
  const guards = attackersOf(taken, take.to, you).filter((from) => taken.get(from)?.type !== 'k')
  if (back.length === 0) {
    if (guards.length === 0) add('NO_RECAPTURE', harm.step, [harm.target])
    else
      add(
        'GUARD_CANNOT_TAKE',
        harm.step,
        guards.slice(0, 1).map((from) => at(taken.get(from)?.type ?? 'p', from, 'you')),
      )
  }

  const old = new Chess(before)
  const now = new Chess(played.after)
  if (harm.step === 0) {
    if (square === played.to) add('MOVED_INTO_CAPTURE', 0, [harm.target])
    else {
      const guarded = (chess: Chess, from: Square) => attackersOf(chess, square, you).includes(from)
      if (guarded(old, played.from) && !guarded(now, played.to))
        add('REMOVED_GUARD', 0, [at(played.piece, played.from, 'you'), harm.target])
      if (
        !attackersOf(old, square, first.color).includes(first.from) &&
        attackersOf(now, square, first.color).includes(first.from)
      )
        add('OPENED_LINE', 0, [at(first.piece, first.from, 'opponent'), harm.target])
    }
    return claims
  }

  const opened = uncovered(first)
  const slider =
    opened.find(({ hit }) => hit === 'k') ?? opened.find(({ from }) => from === take.from)
  if (slider && (slider.hit === 'k' || slider.target === square))
    add('DISCOVERED', 0, [
      at(slider.piece, slider.from, 'opponent'),
      at(slider.hit, slider.target, 'you'),
    ])
  const reply = new Chess(first.after)
  const hits = (target: Square) => attackersOf(reply, target, first.color).includes(first.to)
  if (hits(square) && pinned(first.after, square, you)) add('PIN', 0, [harm.target])
  const moved = line[1]
  if (
    moved &&
    take.from === first.to &&
    'bqr'.includes(first.promotion ?? first.piece) &&
    hits(moved.from) &&
    moved.from !== square &&
    between(first.to, moved.from, square)
  )
    add('SKEWER', 0, [at(moved.piece, moved.from, 'you'), harm.target])
  return claims
}

/** middle 在 from 到 to 的直线或斜线上 */
function between(from: Square, middle: Square, to: Square): boolean {
  const point = (square: Square) => [square.charCodeAt(0), Number(square[1])] as const
  const [ax, ay] = point(from)
  const [bx, by] = point(middle)
  const [cx, cy] = point(to)
  return (
    (bx - ax) * (cy - ay) === (by - ay) * (cx - ax) &&
    Math.min(ax, cx) <= bx &&
    bx <= Math.max(ax, cx) &&
    Math.min(ay, cy) <= by &&
    by <= Math.max(ay, cy)
  )
}

/** 这一步同时攻击两个目标，而且之后真的用同一个子吃到了其中之一 */
function fork(line: readonly Step[]): PieceAt[] | null {
  const [first] = line
  if (!first) return null
  const targets = threatened(first)
  if (targets.length < 2) return null
  let hit: { piece: PieceSymbol; square: Square } | undefined
  for (const [index, step] of line.entries()) {
    if (index === 0) continue
    if (step.from === first.to) {
      // 被捉的那个子得还在原地：它走开后别的子补到同一格，不算捉到了它
      hit = targets.find(
        ({ square }) =>
          square === step.capture?.square && whereAfter(line.slice(1, index), square) === square,
      )
      break
    }
    // 捉双的子先被吃掉了
    if (step.capture?.square === first.to) return null
  }
  const partner = targets.find((target) => target !== hit)
  return hit && partner
    ? [at(partner.piece, partner.square, 'you'), at(hit.piece, hit.square, 'you')]
    : null
}

/**
 * 吃着子捉双：引擎的线里随后未必去吃被捉的子，只数线里最先吃到的会少算。
 * 试遍应法证明躲不掉，就按躲不掉的结果算；line 从失误前的局面起，turn 是捉双那一步的位置。
 */
function forkedCapture(
  fen: string,
  line: readonly Step[],
  turn: number,
  known: Material | null,
  ledgers: readonly Exchange[],
  baseline: Exchange | undefined,
): { result: Material; targets: PieceAt[] | null } | null {
  const step = line[turn]
  const you = line[0]?.color
  if (!step?.capture || !you) return null
  const targets = threatened(step)
  if (targets.length < 2) return null
  const forced = unavoidable(
    fen,
    line.slice(0, turn + 1),
    targets.map(({ square }) => square),
    line[turn + 1]?.uci,
  )
  const loss = forced?.loss
  // 记账按被捉的一方来，换算到「你」这一方
  const sign = step.color === you ? -1 : 1
  const net = loss ? loss.net * sign : 0
  const end = ledgers.at(-1)
  if (
    !forced ||
    !loss ||
    !end ||
    // 已经找到的结论更重，就不用这个
    (known !== null && Math.abs(known.net) >= Math.abs(net)) ||
    // 引擎的线走到最后得一样重，另一条线里也没有同样的事
    end.net * -sign < Math.abs(net) ||
    (baseline !== undefined && (baseline.cut || baseline.net * -sign > 0))
  )
    return null
  const pieces = (list: readonly Capture[]) => list.map(({ piece }) => piece)
  const { piece, square } = step.capture
  const owner = sign > 0 ? 'you' : 'opponent'
  const taken = targets.find(({ square: from }) => whereAfter(forced.line.slice(1), from) === null)
  const partner = targets.find((target) => target !== taken)
  if (!taken || !partner) return null
  const base = {
    net,
    step: turn,
    target: at(piece, square, owner),
    origin: originOf(line.slice(0, turn), square),
  }
  const both = [partner, taken].map((target) => at(target.piece, target.square, owner))
  // 有应法能保住这两个子（代价是丢别的）：不说一定丢哪个，也不当作捉双得子
  if (!forced.certain)
    return sign < 0
      ? null
      : {
          result: { ...base, lost: [piece], won: [], exact: false, through: turn, open: true },
          targets: null,
        }
  return {
    result: {
      ...base,
      lost: pieces(sign > 0 ? loss.lost : loss.won),
      won: pieces(sign > 0 ? loss.won : loss.lost),
      exact: [...loss.lost, ...loss.won].every(({ kind }) => kind === undefined),
      through: turn + forced.line.length - 1,
      line: forced.line,
    },
    targets: both,
  }
}

/** 王前的兵走开了：兵原来在王前两格之内、同线或邻线 */
function opensKing(played: Step): PieceAt | null {
  if (played.piece !== 'p') return null
  const king = new Chess(played.before).findPiece({ type: 'k', color: played.color })[0]
  if (!king) return null
  const ahead = (Number(played.from[1]) - Number(king[1])) * (played.color === 'w' ? 1 : -1)
  const home = played.color === 'w' ? '12' : '78'
  return home.includes(king[1] as string) &&
    Math.abs(played.from.charCodeAt(0) - king.charCodeAt(0)) <= 1 &&
    ahead >= 1 &&
    ahead <= 2
    ? at('k', king, 'you')
    : null
}

/**
 * 这次将军是不是因为王前的兵走开才成立：把兵放回原位，王就不在这条线上，
 * 或者将军的子会被这个兵吃掉、根本走不过去。
 */
export function openedBy(played: Step, check: Step): boolean {
  const chess = new Chess(check.after)
  if (chess.get(played.from)) return false
  const moved = chess.get(played.to)
  if (moved?.type === 'p' && moved.color === played.color) chess.remove(played.to)
  chess.put({ type: 'p', color: played.color }, played.from)
  const king = chess.findPiece({ type: 'k', color: played.color })[0]
  return (
    king !== undefined &&
    (attackersOf(chess, king, check.color).length === 0 ||
      attackersOf(chess, check.to, played.color).includes(played.from) ||
      ('qrb'.includes(check.piece) && between(check.from, played.from, check.to)))
  )
}

/** 更好的走法这一步本身做到了什么 */
function bestClaims(facts: {
  played: Step
  best: Step
  refutation: readonly Step[]
  bestLine: readonly Step[]
  harm: Material | null
  forked: readonly PieceAt[] | null
}): Claim[] {
  const { played, best, refutation, bestLine, harm, forked } = facts
  const claims: Claim[] = []
  const add = (type: ClaimType, pieces: PieceAt[]) =>
    claims.push({ type, line: 'best', step: 0, pieces })
  const you = best.color
  const after = new Chess(best.after)
  const first = refutation[0]
  if (harm && !harm.promotion && first) {
    const { origin, target } = harm
    const { square } = target
    const attacker = refutation[harm.step]
    // 说「保住了」要整条线里真的没再被吃掉
    const piece = new Chess(best.before).get(origin)?.type
    const kept = piece === target.piece && whereAfter(bestLine, origin) !== null
    // 更好的走法走完后，会丢的那个子自己站在哪
    const now = whereAfter([best], origin)
    if (kept) add('BEST_KEEPS', [at(piece, origin, 'you')])
    if (kept && now !== origin) add('BEST_SAVES', [at(piece, origin, 'you')])
    else if (
      harm.step === 0 &&
      // 它得还在原格，才谈得上「护住」：走开的正是它自己（或易位挪走了它）就不算
      origin === square &&
      now === square &&
      attackersOf(after, square, you).includes(best.to) &&
      !attackersOf(new Chess(best.before), square, you).includes(best.from)
    )
      add('BEST_GUARDS', [harm.target])
    if (attacker && best.capture && best.capture.square === first.from)
      add('BEST_TAKES_ATTACKER', [at(best.capture.piece, best.capture.square, 'opponent')])
  }
  if (first && !best.check) {
    const possible = (chess: Chess) =>
      chess.moves({ verbose: true }).some(({ from, to }) => from === first.from && to === first.to)
    // 只有走之前就存在的走法才谈得上「拦住」；实战自己送上去的不算
    const passed = passFen(best.before)
    if (passed && possible(new Chess(passed)) && !possible(after))
      add('BEST_STOPS', [at(first.piece, first.from, 'opponent')])
  }
  if (best.check) add('BEST_CHECKS', [])
  const pawns = (fen: string) =>
    piecesOf(new Chess(fen), you).filter(
      ({ type, square }) => type === 'p' && square[0] === played.from[0],
    ).length
  if (played.piece === 'p' && pawns(played.after) === 0 && pawns(best.after) > 0)
    add('BEST_KEEPS_PAWN', [at('p', played.from, 'you')])
  if (/^O-O/.test(best.san)) add('BEST_CASTLES', [])
  if (forked)
    add(
      'BEST_FORK',
      forked.map((target) => ({ ...target, owner: 'opponent' as const })),
    )
  return claims
}

/** 剩余时间不多，又走得很快；棋谱没有棋钟时一律不算 */
export function isRushed(game: ParsedGame, { clock, spent }: GameMove): boolean {
  const base = parseTimeControl(game.timeControl ?? undefined)?.base
  return (
    base !== undefined &&
    clock !== null &&
    spent !== null &&
    clock <= Math.max(30, base * 0.1) &&
    spent <= 5
  )
}

/** 场景附注：前 10 回合；棋谱有棋钟，且剩余不多又走得很快 */
function contextsOf(game: ParsedGame, move: GameMove): Context[] {
  const contexts: Context[] = []
  if (move.ply <= 20) contexts.push('opening')
  if (isRushed(game, move)) contexts.push('time')
  return contexts
}

/** 把引擎结果变成一组可核对的事实，并归到一类毛病。没有证据就是 UNCLEAR */
export function mistakeFacts(game: ParsedGame, refined: RefinedMove): MistakeFactsV1 | null {
  const move = game.moves[refined.ply - 1]
  if (!move) return null
  const you: Color = move.side === 'white' ? 'w' : 'b'
  const them = other(you)
  const playedLine = replay(move.before, refined.played.uci)
  const bestLine = replay(move.before, refined.best.uci)
  const [played, ...rest] = playedLine
  const [best] = bestLine
  if (!played || !best || played.uci === best.uci) return null
  const refutation = replay(
    played.after,
    rest.map(({ uci }) => uci),
  )

  const playedLedger = ledger(move.before, playedLine, you)
  const bestLedger = ledger(move.before, bestLine, you)
  const playedEnd = playedLedger.at(-1)
  const bestEnd = bestLedger.at(-1)
  const missedMateIn = mates(bestLine, you)
  const mateIn = mates(refutation, them)

  let doubled = fork(refutation)
  let missedFork = fork(bestLine)
  const onTarget = (targets: readonly PieceAt[] | null, square: Square) =>
    targets?.some((target) => target.square === square) === true
  const findHarm = (least: number): Material | null => {
    // 线里第 0 步是实战这一步。兵只算对手前两次出手内吃掉的，子多给一次
    const found = settledResult(
      playedLedger,
      -1,
      least,
      you,
      bestEnd,
      ({ index, piece, square }) =>
        index > 0 && (index <= (piece === 'p' ? 3 : 5) || onTarget(doubled, square)),
    )
    return found && { ...found, step: found.step - 1, through: found.through - 1 }
  }
  // 兵要第一步就吃到；先将军或先吃子的，对手得先应付，下一手吃到的也算
  const forcing = best.check || best.capture !== null
  const findGain = (least: number): Material | null =>
    settledResult(
      bestLedger,
      1,
      least,
      you,
      playedEnd,
      ({ index, piece, square }) =>
        index <= (piece === 'p' && !forcing ? 0 : 2) || onTarget(missedFork, square),
    )
  const bigHarm = findHarm(PIECE)
  const bigGain = findGain(PIECE)
  let harm = bigHarm ?? findHarm(PAWN)
  let gain = bigGain ?? findGain(PAWN)
  const forked = forkedCapture(move.before, playedLine, 1, harm, playedLedger, bestEnd)
  if (forked) {
    harm = { ...forked.result, step: 0, through: forked.result.through - 1 }
    doubled = forked.targets
  }
  const winning = forkedCapture(move.before, bestLine, 0, gain, bestLedger, playedEnd)
  if (winning) {
    gain = winning.result
    missedFork = winning.targets
  }

  const claims: Claim[] = []
  const [first] = refutation
  if (harm) claims.push(...harmClaims(move.before, played, refutation, harm))
  if (doubled) claims.push({ type: 'FORK', line: 'refutation', step: 0, pieces: doubled })
  if (mateIn !== null)
    claims.push({
      type: 'ALLOWED_MATE',
      line: 'refutation',
      step: refutation.length - 1,
      pieces: [],
    })
  if (new Chess(played.after).isStalemate())
    claims.push({ type: 'STALEMATE', line: 'played', step: 0, pieces: [] })
  if (missedMateIn !== null)
    claims.push({ type: 'MISSED_MATE', line: 'best', step: bestLine.length - 1, pieces: [] })
  if (gain)
    claims.push({
      type: 'MISSED_MATERIAL',
      line: 'best',
      step: gain.step,
      pieces: [gain.target],
      net: gain.net,
    })

  // 空着测试：走之前假设轮到对手，同一个子会不会被吃、会不会被将死
  const pass = passFen(move.before)
  // 对手这一步新攻击到的要紧目标
  const old = first && new Chess(first.before)
  const hits = first
    ? threatened(first)
        .filter(
          ({ piece, square }) =>
            piece !== 'k' && old && !attackersOf(old, square, them).includes(first.from),
        )
        .slice(0, 2)
        .map(({ piece, square }) => at(piece, square, 'you'))
    : []
  const attacked = hits[0] ?? null
  // 对手的将军或攻击，只有换成更好的走法就不成立时，才算得上这一步失误的原因
  const pressing = first !== undefined && (first.check || attacked !== null)
  const avoidable = pressing && !stillWorks(best.after, first, first.check ? null : attacked)
  const before = pressing && pass !== null && stillWorks(pass, first, first.check ? null : attacked)
  const threat = pass && refined.threat ? replay(pass, refined.threat.uci) : []
  if (pass && threat[0] && first) {
    const lost = settledResult(
      ledger(pass, threat, you),
      -1,
      PAWN,
      you,
      undefined,
      ({ index }) => index <= 2,
    )
    const samePiece =
      harm !== null &&
      lost !== null &&
      lost.net <= Math.min(-PAWN, harm.net / 2) &&
      lost.target.square === harm.target.square &&
      lost.target.piece === harm.target.piece &&
      lost.origin === harm.origin &&
      harm.target.square !== played.to
    const samePromotion =
      harm?.promotion && lost?.promotion && lost.target.square === harm.target.square
    const sameMate = mateIn !== null && mates(threat, them) !== null
    if (samePiece || samePromotion || sameMate)
      claims.push({
        type: 'ALREADY_THREATENED',
        line: 'threat',
        step: 0,
        pieces: [at(threat[0].piece, threat[0].from, 'opponent')],
      })
  }
  if (first && !harm && mateIn === null && before && avoidable)
    claims.push({
      type: 'ALREADY_THREATENED',
      line: 'refutation',
      step: 0,
      pieces: [at(first.piece, first.from, 'opponent')],
    })

  const checks = refutation.flatMap((step, index) =>
    step.color === them && index <= 4 && step.check ? [{ step, index }] : [],
  )
  const king = opensKing(played)
  const opened = king && checks.find(({ step }) => openedBy(played, step))
  if (king && opened)
    claims.push({ type: 'KING_OPENED', line: 'refutation', step: opened.index, pieces: [king] })
  if (first?.check && avoidable && 'qr'.includes(first.promotion ?? first.piece))
    claims.push({ type: 'HEAVY_CHECK', line: 'refutation', step: 0, pieces: [] })
  if (attacked) claims.push({ type: 'ATTACK', line: 'refutation', step: 0, pieces: hits })
  if (avoidable) claims.push({ type: 'AVOIDABLE', line: 'refutation', step: 0, pieces: [] })
  const winBefore = refined.best.win
  const winAfter = refined.played.win
  if (winBefore >= BIG_LEAD && winBefore - winAfter >= LEAD_LOST)
    claims.push({ type: 'LOST_ADVANTAGE', line: 'played', step: 0, pieces: [] })
  claims.push(...bestClaims({ played, best, refutation, bestLine, harm, forked: missedFork }))

  return {
    schema: 1,
    id: `${game.hash}:${refined.ply}`,
    rulesVersion: RULES_VERSION,
    engine: `${ENGINE_RELEASE.name}, ${ENGINE_RELEASE.build}`,
    side: you,
    fenBefore: move.before,
    winBefore,
    winAfter,
    played,
    best,
    refutation,
    bestLine,
    habit: habitOf(claims, refutation, harm, gain),
    contexts: contextsOf(game, move),
    clock:
      move.clock !== null && move.spent !== null ? { left: move.clock, spent: move.spent } : null,
    mateIn,
    missedMateIn,
    harm,
    gain,
    claims,
  }
}

/** 一步只归一类，按代价与证据的确定程度依次判定，命中即停 */
function habitOf(
  claims: readonly Claim[],
  refutation: readonly Step[],
  harm: Material | null,
  gain: Material | null,
): Habit | 'UNCLEAR' {
  const has = (type: ClaimType) => claims.some((claim) => claim.type === type)
  const threatened = has('ALREADY_THREATENED')
  const byLoss = (): Habit =>
    threatened ? 'THREAT' : harm?.step === 0 && !harm.promotion ? 'LOOSE' : 'REPLY'
  if (has('ALLOWED_MATE')) {
    if (threatened) return 'THREAT'
    const last = refutation.at(-1)
    return last && 'qr'.includes(last.promotion ?? last.piece) ? 'KING' : 'REPLY'
  }
  // 走开的兵原本护着的子马上被吃：直接原因是丢了保护，不是王前打开
  if (harm?.step === 0 && harm.net <= -PIECE && has('REMOVED_GUARD')) return byLoss()
  if (has('KING_OPENED')) return 'KING'
  if (harm && harm.net <= -PIECE) return byLoss()
  if (has('MISSED_MATE') || (gain && gain.net >= PIECE)) return 'CHANCE'
  if (has('STALEMATE') || has('LOST_ADVANTAGE')) return 'CONVERT'
  if (harm) return byLoss()
  if (gain) return 'CHANCE'
  if (threatened) return 'THREAT'
  if (has('AVOIDABLE')) return has('HEAVY_CHECK') && !has('ATTACK') ? 'KING' : 'REPLY'
  return 'UNCLEAR'
}

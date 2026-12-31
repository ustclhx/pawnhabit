import type { Color, PieceSymbol, Square } from 'chess.js'

/**
 * 只为「把吃子交换走到平静」准备的小棋盘。棋规库每生成一次走法都要写出记谱，推演几百个局面
 * 会卡住手机页面。这里的结果只用来数子力，不产生任何展示给用户的走法；exchange.test.ts 拿
 * 公开对局的全部局面与棋规库逐一对照合法着法。
 */

/** 子力价值；王不参与交换 */
export const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }

/** 交换最多往下看几个半回合、几个局面；到上限还没吃完就标成「未定」，不拿当时的子力当结论 */
const MAX_DEPTH = 12
const MAX_NODES = 4_000

/** 空格为空串；大写白、小写黑，与 FEN 相同。a8 是 0，h1 是 63 */
interface Board {
  readonly cells: string[]
  white: boolean
  /** 可以吃过路兵的落点，没有时为 -1 */
  passant: number
}

interface Move {
  readonly from: number
  readonly to: number
  readonly promotion: string
  /** 被吃的子所在格；不吃子时为 -1 */
  readonly taken: number
}

const LINES = [
  [0, 1],
  [0, -1],
  [1, 0],
  [-1, 0],
] as const
const DIAGONALS = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const
const ALL = [...LINES, ...DIAGONALS]
const JUMPS = [
  [1, 2],
  [2, 1],
  [-1, 2],
  [-2, 1],
  [1, -2],
  [2, -1],
  [-1, -2],
  [-2, -1],
] as const

const isWhite = (piece: string) => piece < 'a'
const worth = (piece: string) => VALUE[piece.toLowerCase() as PieceSymbol]
const indexOf = (square: string) => (8 - Number(square[1])) * 8 + square.charCodeAt(0) - 97
const squareOf = (index: number) => `${'abcdefgh'[index % 8]}${8 - (index >> 3)}` as Square
/** 从一格走一步；走出棋盘返回 -1 */
const shift = (index: number, row: number, column: number) => {
  const r = (index >> 3) + row
  const c = (index % 8) + column
  return r < 0 || r > 7 || c < 0 || c > 7 ? -1 : r * 8 + c
}

function read(fen: string): Board {
  const [rows = '', turn, , passant = '-'] = fen.split(' ')
  const cells = [...rows.replaceAll('/', '')].flatMap((mark) =>
    /\d/.test(mark) ? Array<string>(Number(mark)).fill('') : [mark],
  )
  return { cells, white: turn === 'w', passant: passant === '-' ? -1 : indexOf(passant) }
}

const slides = (kind: string) => (kind === 'b' ? DIAGONALS : kind === 'r' ? LINES : ALL)

function attacked(cells: readonly string[], target: number, byWhite: boolean): boolean {
  const own = (kind: string) => (byWhite ? kind.toUpperCase() : kind)
  for (const column of [-1, 1]) {
    const from = shift(target, byWhite ? 1 : -1, column)
    if (from >= 0 && cells[from] === own('p')) return true
  }
  for (const [row, column] of JUMPS) {
    const from = shift(target, row, column)
    if (from >= 0 && cells[from] === own('n')) return true
  }
  for (const [row, column] of ALL) {
    const straight = row === 0 || column === 0 ? own('r') : own('b')
    let from = shift(target, row, column)
    if (from >= 0 && cells[from] === own('k')) return true
    while (from >= 0) {
      const piece = cells[from]
      if (piece) {
        if (piece === straight || piece === own('q')) return true
        break
      }
      from = shift(from, row, column)
    }
  }
  return false
}

const inCheck = (board: Board, white: boolean) =>
  attacked(board.cells, board.cells.indexOf(white ? 'K' : 'k'), !white)

/** 未检查王是否被将军的走法；不含易位（它既不吃子也不能应将） */
function candidates({ cells, white, passant }: Board, quiet: boolean): Move[] {
  const moves: Move[] = []
  const add = (from: number, to: number) => {
    const hit = cells[to]
    if (hit ? isWhite(hit) !== white : quiet)
      moves.push({ from, to, promotion: '', taken: hit ? to : -1 })
    return !hit
  }
  for (let from = 0; from < 64; from += 1) {
    const piece = cells[from]
    if (!piece || isWhite(piece) !== white) continue
    const kind = piece.toLowerCase()
    if (kind === 'p') {
      const ahead = white ? -1 : 1
      const pawn = (to: number, taken: number) => {
        const last = to < 8 || to > 55
        for (const promotion of last ? ['q', 'r', 'b', 'n'] : [''])
          moves.push({ from, to, promotion, taken })
      }
      const one = shift(from, ahead, 0)
      if (one >= 0 && !cells[one]) {
        if (quiet || one < 8 || one > 55) pawn(one, -1)
        const two = shift(from, ahead * 2, 0)
        if (quiet && from >> 3 === (white ? 6 : 1) && !cells[two]) pawn(two, -1)
      }
      for (const column of [-1, 1]) {
        const to = shift(from, ahead, column)
        if (to < 0) continue
        const hit = cells[to]
        if (hit && isWhite(hit) !== white) pawn(to, to)
        else if (to === passant && !hit) pawn(to, shift(from, 0, column))
      }
    } else if (kind === 'n' || kind === 'k')
      for (const [row, column] of kind === 'n' ? JUMPS : ALL) {
        const to = shift(from, row, column)
        if (to >= 0) add(from, to)
      }
    else
      for (const [row, column] of slides(kind)) {
        let to = shift(from, row, column)
        while (to >= 0 && add(from, to)) to = shift(to, row, column)
      }
  }
  return moves
}

function play(board: Board, move: Move): Board {
  const cells = [...board.cells]
  const piece = cells[move.from] ?? ''
  if (move.taken >= 0) cells[move.taken] = ''
  cells[move.from] = ''
  cells[move.to] = move.promotion
    ? board.white
      ? move.promotion.toUpperCase()
      : move.promotion
    : piece
  const double = piece.toLowerCase() === 'p' && Math.abs(move.to - move.from) === 16
  return { cells, white: !board.white, passant: double ? (move.to + move.from) / 2 : -1 }
}

/** 合法的吃子与升变；quiet 为真时连不吃子的走法也给（不含易位） */
function legal(board: Board, quiet: boolean): { move: Move; next: Board }[] {
  return candidates(board, quiet).flatMap((move) => {
    const next = play(board, move)
    return inCheck(next, board.white) ? [] : [{ move, next }]
  })
}

/** 数走法用；与棋规库的对照见 exchange.test.ts */
export const legalMoves = (fen: string, quiet: boolean): string[] =>
  legal(read(fen), quiet).map(
    ({ move }) => `${squareOf(move.from)}${squareOf(move.to)}${move.promotion}`,
  )

const count = ({ cells, white }: Board) =>
  cells.reduce(
    (sum, piece) => (piece ? sum + (isWhite(piece) === white ? worth(piece) : -worth(piece)) : sum),
    0,
  )

/** color 一方比对方多多少子力 */
export function balance(fen: string, color: Color): number {
  const board = read(fen)
  return count({ ...board, white: color === 'w' })
}

/** 交换账本里的一笔：吃掉一个子；兵升变时 piece 是升成的子 */
export interface Taken {
  /** 省略时是吃子 */
  readonly kind?: 'promotion'
  readonly by: Color
  readonly piece: PieceSymbol
  /** 被吃的子所在格（吃过路兵时不是落点）；升变时是落点 */
  readonly square: Square
}

/** 这一笔让赢的一方多多少子力 */
export const worthOf = ({ kind, piece }: Taken) =>
  kind === 'promotion' ? VALUE[piece] - VALUE.p : VALUE[piece]

/** 推演里的一步：从哪到哪，以及这一步吃到、升成了什么 */
export interface Ply {
  readonly from: Square
  readonly to: Square
  readonly taken: readonly Taken[]
}

export interface Settled {
  /** 行棋方最终多多少子力 */
  readonly value: number
  /** 推演走过的每一步，含为应将走的不吃子的步；用来认出被吃的是哪一个子 */
  readonly path: readonly Ply[]
  /** 到了推演上限仍没换完：数字不能当结论 */
  readonly cut: boolean
}

/**
 * 从这个局面起，双方只做划算的吃子，走到没有可吃为止；返回最终的子力差与沿途的每一步。
 * 被牵制的子不能离开牵制线，所以不会被算成回吃；正被将军时必须先应将，不能当作「不吃了」。
 */
export function settle(fen: string): Settled {
  let nodes = 0
  const search = (board: Board, alpha: number, beta: number, depth: number): Settled => {
    nodes += 1
    const value = count(board)
    const check = inCheck(board, board.white)
    const moves = legal(board, check)
    // 没有走法：将死另由棋规库判定，这里只数子力
    if (moves.length === 0) return { value, path: [], cut: false }
    if (depth === 0 || nodes > MAX_NODES) return { value, path: [], cut: true }
    let best: Settled = {
      value: check ? Number.NEGATIVE_INFINITY : value,
      path: [],
      cut: false,
    }
    let cut = false
    if (best.value >= beta) return best
    let floor = Math.max(alpha, best.value)
    // 先看用小子吃大子的，剪枝更快；一样划算时留下先看的那步，所以王排最后：别的子能吃回就不演王出来吃
    const gain = ({ from, taken }: Move) => {
      const mover = board.cells[from] ?? ''
      return (
        (taken < 0 ? -10 : worth(board.cells[taken] ?? '') * 10) -
        (mover.toLowerCase() === 'k' ? 10 : worth(mover))
      )
    }
    for (const { move, next } of moves.sort((a, b) => gain(b.move) - gain(a.move))) {
      const reply = search(next, -beta, -floor, depth - 1)
      cut ||= reply.cut
      if (-reply.value > best.value) {
        const piece = move.taken < 0 ? '' : (board.cells[move.taken] ?? '')
        const by: Color = board.white ? 'w' : 'b'
        const mine: Taken[] = []
        if (piece)
          mine.push({
            by,
            piece: piece.toLowerCase() as PieceSymbol,
            square: squareOf(move.taken),
          })
        if (move.promotion)
          mine.push({
            kind: 'promotion',
            by,
            piece: move.promotion as PieceSymbol,
            square: squareOf(move.to),
          })
        const step = { from: squareOf(move.from), to: squareOf(move.to), taken: mine }
        best = { value: -reply.value, path: [step, ...reply.path], cut: reply.cut }
      }
      floor = Math.max(floor, best.value)
      if (floor >= beta) break
    }
    return { ...best, cut }
  }
  return search(read(fen), Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, MAX_DEPTH)
}

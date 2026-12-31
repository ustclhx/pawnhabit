import { Button } from '@pawnhabit/ui'
import { Chess, type PieceSymbol, type Square } from 'chess.js'
import { useState } from 'react'
import { Chessboard, type PieceRenderObject } from 'react-chessboard'
import { PIECE_IMAGES } from './pieces.ts'
import { BoardFiles } from './static-board.tsx'

const pieces: PieceRenderObject = Object.fromEntries(
  Object.entries(PIECE_IMAGES).map(([name, src]) => [
    name,
    () => <img src={src} alt="" draggable={false} className="size-full" />,
  ]),
)

export interface InteractiveBoardProps {
  fen: string
  /** 走一步；兵升变时带上选的棋子。不合法时返回 false，棋子回到原位 */
  onMove: (from: string, to: string, promotion?: PieceSymbol) => boolean
  highlight?: readonly string[]
  /** 画一支箭头：对手的惩罚从哪走到哪 */
  arrow?: readonly [string, string] | null
  /** 哪一方在下 */
  side?: 'white' | 'black'
}

const PROMOTIONS = [
  { piece: 'q', name: 'Queen' },
  { piece: 'r', name: 'Rook' },
  { piece: 'b', name: 'Bishop' },
  { piece: 'n', name: 'Knight' },
] as const

/** 这一步是不是合法的升变 */
const promotes = (fen: string, from: string, to: string) =>
  new Chess(fen)
    .moves({ square: from as Square, verbose: true })
    .some((move) => move.to === to && move.promotion !== undefined)

/** 可走子的棋盘：拖动，或先点棋子再点目标格（手机上更稳）。只能按需加载，不进首页脚本 */
export default function InteractiveBoard({
  fen,
  onMove,
  highlight = [],
  arrow = null,
  side = 'white',
}: InteractiveBoardProps) {
  const [picked, setPicked] = useState<string | null>(null)
  /** 兵到底线了，等用户选升成什么 */
  const [promoting, setPromoting] = useState<{ fen: string; from: string; to: string } | null>(null)
  const move = (from: string, to: string) => {
    setPicked(null)
    if (!promotes(fen, from, to)) return onMove(from, to)
    setPromoting({ fen, from, to })
    return false
  }
  const marked = picked ? [...highlight, picked] : highlight
  return (
    <div data-board={side} className="relative">
      {/* 棋盘按容器高度撑满：给它自己的正方形容器，下面那行列字母才不会把横排拉开 */}
      <div className="aspect-square">
        <Chessboard
          options={{
            id: 'review',
            position: fen,
            boardOrientation: side,
            pieces,
            boardStyle: { borderRadius: 'var(--radius-md)', overflow: 'hidden' },
            lightSquareStyle: { backgroundColor: 'var(--board-light)' },
            darkSquareStyle: { backgroundColor: 'var(--board-dark)' },
            lightSquareNotationStyle: { color: 'var(--board-label)' },
            darkSquareNotationStyle: { color: 'var(--board-label)' },
            // 列字母另起一行放在棋盘下方，不压棋子
            alphaNotationStyle: { display: 'none' },
            dropSquareStyle: { boxShadow: 'inset 0 0 0 4px var(--board-target)' },
            squareStyles: Object.fromEntries(
              marked.map((square) => [square, { backgroundColor: 'var(--board-highlight)' }]),
            ),
            allowDrawingArrows: false,
            arrows: arrow
              ? [{ startSquare: arrow[0], endSquare: arrow[1], color: 'var(--move-mistake)' }]
              : [],
            onPieceDrop: ({ sourceSquare, targetSquare }) =>
              targetSquare !== null && move(sourceSquare, targetSquare),
            onSquareClick: ({ piece, square }) => {
              if (picked === square) setPicked(null)
              else if (picked && move(picked, square)) return
              else setPicked(piece ? square : null)
            },
          }}
        />
      </div>
      <BoardFiles side={side} />
      {promoting?.fen === fen && (
        <fieldset
          data-testid="promotion"
          className="absolute inset-x-0 top-1/2 z-(--z-popover) mx-auto grid w-fit -translate-y-1/2 gap-2 rounded-lg border bg-popover p-3 text-popover-foreground shadow-lg"
        >
          <legend className="sr-only">Choose a piece for your pawn</legend>
          <div className="flex gap-2">
            {PROMOTIONS.map(({ piece, name }) => (
              <Button
                key={piece}
                variant="outline"
                size="icon"
                aria-label={name}
                onClick={() => {
                  setPromoting(null)
                  onMove(promoting.from, promoting.to, piece)
                }}
              >
                <img
                  src={PIECE_IMAGES[`${fen.split(' ')[1]}${piece.toUpperCase()}`]}
                  alt=""
                  draggable={false}
                  className="size-8"
                />
              </Button>
            ))}
          </div>
          <Button variant="ghost" onClick={() => setPromoting(null)}>
            Cancel
          </Button>
        </fieldset>
      )}
    </div>
  )
}

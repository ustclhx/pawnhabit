import { cn } from '@pawnhabit/ui'
import { PIECE_IMAGES } from './pieces.ts'

const FILES = 'abcdefgh'

/** 列字母：放在棋盘下方单独一行，不压棋子；每个字母对准自己那一列 */
export function BoardFiles({ side = 'white' }: { side?: 'white' | 'black' }) {
  const files = side === 'white' ? [...FILES] : [...FILES].reverse()
  return (
    <div
      aria-hidden
      data-testid="board-files"
      className="grid grid-cols-8 pt-1 text-center text-caption text-muted-foreground"
    >
      {files.map((file) => (
        <span key={file}>{file}</span>
      ))}
    </div>
  )
}

/** 局面文字（FEN）的棋子部分 → 从 a8 到 h1 的 64 格，空格为 null */
export function boardSquares(fen: string): { square: string; piece: string | null }[] {
  const rows = (fen.split(' ')[0] ?? '').split('/')
  return rows.flatMap((row, index) => {
    const cells = [...row].flatMap((char) =>
      /\d/.test(char)
        ? Array<null>(Number(char)).fill(null)
        : [`${char === char.toUpperCase() ? 'w' : 'b'}${char.toUpperCase()}`],
    )
    return cells.map((piece, file) => ({ square: `${FILES[file]}${8 - index}`, piece }))
  })
}

/** 不需要脚本的棋盘图：随页面 HTML 输出，也作为可操作棋盘加载前的占位 */
export function StaticBoard({
  fen,
  label,
  highlight = [],
  side = 'white',
  className,
}: {
  fen: string
  /** 给读屏软件和搜索引擎的局面说明 */
  label: string
  highlight?: readonly string[]
  /** 哪一方在下 */
  side?: 'white' | 'black'
  className?: string
}) {
  const squares = boardSquares(fen)
  if (side === 'black') squares.reverse()
  return (
    <div
      role="img"
      aria-label={label}
      className={cn('grid aspect-square w-full grid-cols-8 overflow-hidden rounded-md', className)}
    >
      {squares.map(({ square, piece }, index) => (
        <span
          key={square}
          className={cn(
            'relative aspect-square',
            (index + Math.floor(index / 8)) % 2 === 0 ? 'bg-(--board-light)' : 'bg-(--board-dark)',
          )}
        >
          {highlight.includes(square) && (
            <span className="absolute inset-0 bg-(--board-highlight)" />
          )}
          {piece && (
            <img
              src={PIECE_IMAGES[piece]}
              alt=""
              width={64}
              height={64}
              className="relative size-full"
            />
          )}
        </span>
      ))}
    </div>
  )
}

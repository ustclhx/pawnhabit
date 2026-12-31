// 棋子图案：livius，Martin Sedlák 原创并声明放弃版权（public/licenses/livius-public-domain.txt）。
// 不用 react-chessboard 自带的棋子（CC BY-SA 3.0），构建时也会从包里去掉（scripts/strip-default-pieces.ts）。
import bB from './livius/bb.svg?no-inline'
import bK from './livius/bk.svg?no-inline'
import bN from './livius/bn.svg?no-inline'
import bP from './livius/bp.svg?no-inline'
import bQ from './livius/bq.svg?no-inline'
import bR from './livius/br.svg?no-inline'
import wB from './livius/wb.svg?no-inline'
import wK from './livius/wk.svg?no-inline'
import wN from './livius/wn.svg?no-inline'
import wP from './livius/wp.svg?no-inline'
import wQ from './livius/wq.svg?no-inline'
import wR from './livius/wr.svg?no-inline'

/** 键为「颜色 + 大写棋子字母」，与 react-chessboard 相同 */
export const PIECE_IMAGES: Readonly<Record<string, string>> = {
  bB,
  bK,
  bN,
  bP,
  bQ,
  bR,
  wB,
  wK,
  wN,
  wP,
  wQ,
  wR,
}

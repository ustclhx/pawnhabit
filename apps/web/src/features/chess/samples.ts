/** 示例局面：Lichess 公开对局 GxQML3EI 第 31 回合，白方走 Rd5 后被一步将死 */
export const ROOK_SAMPLE = {
  gameUrl: 'https://lichess.org/GxQML3EI#60',
  fen: '8/5pk1/1r1b2pp/4R3/P3P3/3P3P/5PP1/6K1 w - - 1 31',
  /** 实战：白方走错，黑方将死 */
  played: ['Rd5', 'Rb1#'],
  better: 'Rb5',
  label:
    'Chess position, White to move. White: king g1, rook e5, pawns a4, d3, e4, f2, g2, h3. Black: king g7, rook b6, bishop d6, pawns f7, g6, h6.',
} as const

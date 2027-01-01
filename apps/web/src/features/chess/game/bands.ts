/** 讲解分三档。直接用对局平台给出的分数，不在 Chess.com 与 Lichess 之间换算 */
export const BANDS = ['800–1100', '1100–1400', '1400–1600'] as const

/** 本站面向的分数范围 */
export const LOWEST = BANDS[0].split('–')[0]
export const HIGHEST = BANDS[2].split('–')[1]

export type Band = (typeof BANDS)[number]

/** 超出范围的归到最近一档；没有分数时用中间一档 */
export function bandFor(rating: number | null): Band {
  if (rating === null) return '1100–1400'
  if (rating < 1100) return '800–1100'
  return rating < 1400 ? '1100–1400' : '1400–1600'
}

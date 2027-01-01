import type { SeoPage } from '../seo/metadata.ts'
import { LESSONS, PUZZLES, REPORT_GAMES } from './limits.ts'

type ChessPage = Omit<SeoPage, 'locale'> & { readonly h1: string }

/** 本项目的公开页面：页面标题、站点地图与 llms.txt 都从这里取 */
export const CHESS_PAGES = {
  review: {
    path: '/chess-review',
    h1: 'Game Analysis',
    title: 'Free Chess Game Analysis',
    titleMain: 'Game analysis',
    description: `Paste a PGN or enter a Chess.com or Lichess username. See your win chances move by move and plain-English cards for up to ${LESSONS} key mistakes.`,
    parent: '/',
  },
  weakness: {
    path: '/chess-weakness-report',
    h1: '30-Game Report',
    title: 'Chess Weakness Report From Your Last 30 Games',
    titleMain: '30-game report',
    description: `Find the one habit that costs you the most across up to ${REPORT_GAMES} of your games, with the games that show it.`,
    parent: '/',
  },
  puzzles: {
    path: '/blunder-puzzles',
    h1: 'Practice Puzzles',
    title: 'Blunder Puzzles From Your Own Games',
    titleMain: 'Practice puzzles',
    description: `Replay up to ${PUZZLES} positions from your own games and find the move you missed.`,
    parent: '/',
  },
  licenses: {
    path: '/licenses',
    h1: 'Licenses and Source Code',
    title: 'Licenses and Source Code',
    titleMain: 'Licenses and source code',
    description:
      'The exact Stockfish version used here, the full GPLv3 text, its complete source code, and the licenses of every other component.',
    parent: '/',
  },
} as const satisfies Record<string, ChessPage>

export type ChessPageKey = keyof typeof CHESS_PAGES

export function chessPage(key: ChessPageKey, locale: string): SeoPage {
  const { h1: _h1, ...page } = CHESS_PAGES[key]
  return { ...page, locale }
}

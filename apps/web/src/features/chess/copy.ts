import { LESSONS, MIN_GAMES, PUZZLES, REPORT_GAMES } from './limits.ts'

// 页面与 /llms-full.txt 共用的正文：两处都从这里取，不各写一份。

export const HOME_INTRO =
  'Analyze finished Chess.com and Lichess games in your browser with Stockfish 19 and get plain-English mistake cards for players rated 800–1600, free and with no signup.'

export const HABITS_TITLE = 'Six questions before you move'

export const HOW_IT_WORKS_TITLE = 'How the analysis works'

export const HOW_IT_WORKS = [
  'Stockfish 19 runs inside your browser, so your game is not uploaded for analysis.',
  'Each move is checked against the rules of chess before it is shown.',
  'Analysis is for finished games only. Using an engine during a game breaks the rules of Chess.com and Lichess.',
] as const

export const REVIEW_INTRO = `Paste a PGN or enter a Chess.com or Lichess username to run Stockfish 19 in your browser. See win chances move by move and plain-English cards for up to ${LESSONS} key mistakes, made for players rated 800–1600. It is free, needs no signup, and does not upload your game for analysis.`

export const WEAKNESS_INTRO = `This report checks up to ${REPORT_GAMES} of your finished games to find the one habit that costs you the most, with the games that show it and up to ${PUZZLES} positions to practice. The analysis runs on your device, is free, and needs no signup.`

export const WEAKNESS_RULE = `Only your own moves count, and only the worst case of each habit in each game. We name a habit only when it shows up in at least ${MIN_GAMES} different games.`

export const PUZZLES_INTRO = `Replay up to ${PUZZLES} positions where you went wrong, all from the habit that costs you the most. Any move that keeps the same winning chances counts. If you miss, you see your opponent’s reply and try again.`

export const LICENSES_INTRO =
  'The chess engine on this site is Stockfish 19, free software under the GNU General Public License, version 3 (GPLv3). You can download its complete source code below, free of charge. The chess pieces are in the public domain.'

export const DISCLAIMER =
  'Independent tool. Not affiliated with or endorsed by Chess.com, Lichess, FIDE, or Stockfish.'

import { describe, expect, it } from 'vitest'
import { MISTAKE_LOSS } from './analysis/analyze.ts'
import { ENGINE_RELEASE } from './engine/release.ts'
import { MAX_LESSONS } from './facts/coach.ts'
import { BANDS } from './game/bands.ts'
import { HABITS } from './habits.ts'
import { homeGuideMarkdown } from './home-guide.ts'
import { GAME_LIMIT } from './import/import.server.ts'
import { CHESS_PAGES } from './pages.ts'
import { REPORT_GAMES } from './report/games.ts'
import { PUZZLE_GAP, PUZZLES } from './report/puzzles.ts'
import { FIRST_LOOK } from './report/report.ts'
import { MIN_WIN } from './report/scan.ts'
import { MIN_GAMES } from './report/verdict.ts'
import { ROOK_SAMPLE } from './samples.ts'

// 首页正文里的数字写在句子里，改了分析代码的常量而没改文字时在这里失败
describe('首页正文的数字与代码一致', () => {
  const text = homeGuideMarkdown()
  it.each([
    ['一盘最多几张讲解', `up to ${MAX_LESSONS} key mistakes`],
    ['算失误的门槛', `more than ${MISTAKE_LOSS} points below`],
    ['重走算对的门槛', `within ${MISTAKE_LOSS} points`],
    ['按用户名取几盘', `up to ${GAME_LIMIT} recent games`],
    ['报告看几盘', `last ${REPORT_GAMES} games`],
    ['初判的盘数', `once ${FIRST_LOOK} games are checked`],
    ['下结论要几盘', `at least ${MIN_GAMES} different games`],
    ['已经输定的不计', `below ${MIN_WIN}%`],
    ['最多几题', `up to ${PUZZLES} positions`],
    ['能当题的差距', `at least ${PUZZLE_GAP} win-chance points`],
    ['引擎下载大小', `${(ENGINE_RELEASE.wasm.bytes / 1e6).toFixed(1)} MB`],
    ['示例局的应着与更好的走法', `${ROOK_SAMPLE.played[1].replace('#', '')}, checkmate`],
    ['示例局更好的走法', `(${ROOK_SAMPLE.better})`],
  ])('%s', (_, phrase) => expect(text).toContain(phrase))

  it('分档、毛病数与站内链接', () => {
    for (const band of BANDS) expect(text).toContain(band)
    expect(Object.keys(HABITS)).toHaveLength(6)
    const paths: string[] = Object.values(CHESS_PAGES).map(({ path }) => path)
    for (const [, path] of text.matchAll(/\]\((\/[^)]*)\)/g)) expect(paths).toContain(path)
  })
})

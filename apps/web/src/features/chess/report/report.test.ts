import { Chess, type Move } from 'chess.js'
import { describe, expect, it } from 'vitest'
import {
  ANALYSIS_VERSION,
  type AnalysisEngine,
  type RefinedLine,
  type RefinedMove,
} from '../analysis/analyze.ts'
import { PREPARED_REPORT } from '../data/prepared-report.ts'
import { samplePack } from '../data/sample-text.ts'
import { SAMPLE_GAMES } from '../data/samples.ts'
import { settle } from '../facts/exchange.ts'
import type { Habit } from '../facts/facts.ts'
import { splitGames } from '../game/pgn.ts'
import {
  gameOf,
  pastedGames,
  type ReportGame,
  readGames,
  reportGame,
  sideOf,
  summarize,
  uniqueGames,
} from './games.ts'
import { byDifficulty, type Confirmed, isPuzzle, PUZZLE_GAP, puzzlesOf } from './puzzles.ts'
import { conclusion, freshReport, REPORT_VERSION, runReport, type SavedReport } from './report.ts'
import { type GameScan, MIN_WIN, type ScannedMistake } from './scan.ts'
import { verdict } from './verdict.ts'

const EMPTY_SCAN: GameScan = {
  mistakes: [],
  clarified: { asked: 0, unclear: 0, explained: 0, dropped: 0 },
  ms: 0,
}
const line = (win: number, san = 'e4'): RefinedLine => ({
  san: [san],
  uci: ['e2e4'],
  win,
  score: { kind: 'cp', value: 0 },
})
const mistake = (
  habit: Habit | 'UNCLEAR',
  loss: number,
  { ply = 21, before = 60 }: { ply?: number; before?: number } = {},
): ScannedMistake => ({
  habit,
  contexts: [],
  refined: {
    ply,
    best: line(before),
    second: null,
    played: line(before - loss),
    threat: null,
    loss,
  },
})
const games = (...list: ScannedMistake[][]) =>
  list.map((mistakes, index) => ({ hash: `game-${index}`, mistakes }))

describe('头号毛病', () => {
  it('同一盘同一毛病只取最重一次，再把胜率损失加起来', () => {
    const { ranking, top } = verdict(
      games(
        // 一盘乱局里连丢五次子，只算一次
        [40, 39, 38, 37, 36].map((loss, index) => mistake('LOOSE', loss, { ply: 21 + index * 2 })),
        [mistake('REPLY', 20)],
        [mistake('REPLY', 20)],
        [mistake('REPLY', 20)],
        [mistake('REPLY', 20)],
      ),
    )
    expect(ranking.map(({ habit, cost }) => [habit, cost])).toEqual([
      ['REPLY', 80],
      ['LOOSE', 40],
    ])
    expect(top?.habit).toBe('REPLY')
    expect(ranking[1]?.worst).toHaveLength(1)
  })

  it('代价最大的毛病不到 4 盘就不下结论，给出最贵的三步，也不拿第二名顶替', () => {
    const result = verdict(
      games(
        [mistake('LOOSE', 60)],
        [mistake('LOOSE', 60)],
        [mistake('LOOSE', 60), mistake('UNCLEAR', 70)],
        ...Array.from({ length: 5 }, () => [mistake('REPLY', 10)]),
      ),
    )
    expect(result.top).toBeNull()
    expect(result.runnerUp).toBeNull()
    expect(result.costliest.map(({ refined }) => refined.loss)).toEqual([70, 60, 60])
    const four = verdict(games(...Array.from({ length: 4 }, () => [mistake('LOOSE', 60)])))
    expect(four.top?.habit).toBe('LOOSE')
  })

  it('前两名相差不到 15% 时说明接近', () => {
    const close = (loss: number) =>
      verdict(
        games(...Array.from({ length: 4 }, () => [mistake('LOOSE', 20), mistake('REPLY', loss)])),
      ).runnerUp?.habit
    expect(close(17.2)).toBe('REPLY')
    expect(close(17)).toBeUndefined()
  })

  it('走之前胜率不到 15% 的不算；说不清原因的计数但不进排名', () => {
    const result = verdict(
      games([
        mistake('LOOSE', 10, { before: MIN_WIN - 1 }),
        mistake('REPLY', 10, { before: MIN_WIN }),
        mistake('UNCLEAR', 50),
      ]),
    )
    expect(result.ranking.map(({ habit }) => habit)).toEqual(['REPLY'])
    expect(result).toMatchObject({ mistakes: 2, unclear: 1 })
  })
})

describe('选题', () => {
  const confirmed = (hash: string, gap: number, san = 'e4', loss = 20): Confirmed => {
    const refined: RefinedMove = {
      ply: 21,
      best: line(80, san),
      second: line(80 - gap),
      played: line(80 - loss),
      threat: null,
      loss,
    }
    return { hash, refined }
  }

  it('最好的走法至少比第二好的强 15 个百分点；每盘最多一题，最多 5 题', () => {
    expect(isPuzzle(confirmed('a', PUZZLE_GAP).refined)).toBe(true)
    expect(isPuzzle(confirmed('a', PUZZLE_GAP - 0.1).refined)).toBe(false)
    expect(isPuzzle({ ...confirmed('a', 50).refined, second: null })).toBe(false)
    const list = ['a', 'a', 'b', 'c', 'd', 'e', 'f'].map((hash) => confirmed(hash, 30))
    expect(puzzlesOf(list).map(({ hash }) => hash)).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('由易到难：先吃子和将军，再看答案有多突出', () => {
    const order = [
      confirmed('quiet-close', 16),
      confirmed('capture-close', 16, 'Nxe5'),
      confirmed('quiet-clear', 60),
      confirmed('check-clear', 60, 'Qh7+'),
    ].sort(byDifficulty)
    expect(order.map(({ hash }) => hash)).toEqual([
      'check-clear',
      'capture-close',
      'quiet-clear',
      'quiet-close',
    ])
  })
})

const pgn = (
  white: string,
  black: string,
  extra = '',
  moves = '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5',
) =>
  `[Event "Test"]\n[White "${white}"]\n[Black "${black}"]\n[Result "1-0"]\n${extra}\n${moves} 1-0`

describe('读对局', () => {
  it('一段文字里的多盘按 Event 切开；每盘都在的人就是玩家，有两个就都给出来', () => {
    const one = pastedGames([pgn('Me', 'A'), pgn('B', 'me'), pgn('Me', 'C')].join('\n\n'))
    expect(one.pgns).toHaveLength(3)
    expect(one.players).toEqual(['Me'])
    expect(pastedGames(pgn('Me', 'A')).players).toEqual(['Me', 'A'])
    expect(pastedGames([pgn('Me', 'A'), pgn('B', 'C')].join('\n')).players).toEqual([])
    expect(pastedGames(pgn('Me', 'A')).named).toBe(true)
    expect(pastedGames('hello').named).toBe(false)
    expect(sideOf(pgn('B', 'me'), 'ME')).toBe('black')
    expect(sideOf(pgn('B', 'C'), 'me')).toBeNull()
  })

  it('不用引擎的统计：按颜色分胜负，开局只到大类，不满 5 回合的不算', () => {
    const list = [
      reportGame(pgn('Me', 'A', '[Opening "Ruy Lopez: Closed"]\n'), 'white'),
      reportGame(pgn('B', 'Me', '[Opening "Ruy Lopez: Open"]\n'), 'black'),
      reportGame(
        pgn('Me', 'C', '[ECOUrl "https://www.chess.com/openings/Italian-Game-Two-Knights-4.d3"]\n'),
        'white',
      ),
    ].filter((game): game is ReportGame => game !== null)
    const { all, white, black, openings, clock } = summarize(list)
    expect(all).toEqual({ games: 3, win: 2, loss: 1, draw: 0 })
    expect([white.win, black.loss]).toEqual([2, 1])
    expect(openings.map(({ name, games }) => [name, games])).toEqual([
      ['Ruy Lopez', 2],
      ['Italian Game', 1],
    ])
    expect(clock).toBeNull()
    expect(reportGame(pgn('Me', 'A', '', '1. e4 e5 2. Nf3'), 'white')).toBeNull()
  })

  it('一盘都没读成：有引擎不能算的局面就说第一个，否则原因都一样才说', async () => {
    const custom = (fen: string) => pgn('Me', 'A', `[SetUp "1"]\n[FEN "${fen}"]\n`, '1. e4')
    const white = custom('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/NNNNKNNN w - - 0 1')
    const black = custom('qqqqkqqq/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1')
    const short = pgn('Me', 'A', '', '1. e4 e5')
    const broken = pgn('Me', 'A', '', '1. e4 Ke4')
    const read = async (...pgns: string[]) =>
      readGames(
        pgns.map((text) => ({ pgn: text, side: 'white' as const })),
        new AbortController().signal,
      )
    expect((await read(white, black)).reason).toContain('White')
    expect((await read(short, broken, black, white)).reason).toContain('Black')
    expect((await read(broken, broken)).reason).toContain('Ke4')
    expect(await read(broken, short)).toEqual({ games: [], skipped: 2, reason: null })
  })

  it('同一盘贴两次、只多了注释，也只算一盘', () => {
    const game = (extra: string) => {
      const found = reportGame(pgn('Me', 'A', extra), 'white')
      if (!found) throw new Error('太短')
      return found
    }
    const again = reportGame(
      pgn('Me', 'A', '', '1. e4 {ok} e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5'),
      'white',
    )
    const other = reportGame(pgn('Me', 'B'), 'white')
    if (!again || !other) throw new Error('太短')
    expect(uniqueGames([game(''), again, other]).map(({ opponent }) => opponent)).toEqual([
      'A',
      'B',
    ])
  })

  it('匆忙走棋要棋谱写明剩余时间才算', () => {
    const clocks = (left: string, next: string) =>
      pgn(
        'Me',
        'A',
        '[TimeControl "600+0"]\n',
        `1. e4 { [%clk ${left}] } e5 { [%clk 0:10:00] } 2. Nf3 { [%clk ${next}] } Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7`,
      )
    expect(reportGame(clocks('0:00:40', '0:00:38'), 'white')?.rushed).toBe(1)
    expect(reportGame(clocks('0:00:40', '0:00:20'), 'white')?.rushed).toBe(0)
    expect(reportGame(clocks('0:09:40', '0:09:38'), 'white')?.rushed).toBe(0)
  })
})

describe('计算与存档', () => {
  // 一次算完、算到一半、接着算要问同样的局面：每个局面只算一次
  const seen = new Map<string, { value: number; all: Move[] }>()
  const look = (fen: string) => {
    const known = seen.get(fen)
    if (known) return known
    const found = {
      value: settle(fen).value * 100,
      all: new Chess(fen).moves({ verbose: true }),
    }
    seen.set(fen, found)
    return found
  }
  /** 按换子后的子力算分的假引擎：白送的子算得出来 */
  const engine = (): AnalysisEngine & { asked: number } => ({
    asked: 0,
    async evaluate({ fen, choices = 1, only, signal }) {
      signal?.throwIfAborted()
      this.asked += 1
      const { value, all } = look(fen)
      const moves = all.filter(({ lan }) => !only || only.includes(lan)).slice(0, choices)
      return {
        bestMove: moves[0]?.lan ?? null,
        lines: moves.map(({ lan }, index) => ({
          rank: index + 1,
          depth: 1,
          nodes: 1,
          score: { kind: 'cp' as const, value: value - index * 300 },
          moves: [lan],
        })),
        elapsedMs: 1,
        timedOut: false,
      }
    },
  })
  // 断点与对局长短无关：四盘 8 回合的短棋，每盘都有白送的子
  const small = freshReport({
    player: 'Me',
    skipped: 0,
    games: ['A', 'B', 'C', 'D'].map((name) => {
      const moves =
        '1. e4 e5 2. Nf3 Nc6 3. Nxe5 Nxe5 4. d4 Ng6 5. Bh6 Nxh6 6. Qg4 Nxg4 7. h3 Nf6 8. a3 d5'
      const game = reportGame(pgn('Me', name, '', moves), 'white')
      if (!game) throw new Error('太短')
      return game
    }),
  })

  it('满 10 局给初判且中途不变，全部扫完才是终判', () => {
    const at = (count: number): SavedReport => ({
      ...PREPARED_REPORT,
      scans: Object.fromEntries(
        PREPARED_REPORT.games
          .slice(0, count)
          .map(({ hash }) => [hash, PREPARED_REPORT.scans[hash] ?? EMPTY_SCAN]),
      ),
    })
    expect(conclusion(at(9))).toMatchObject({ stage: 'reading', scanned: 9, verdict: null })
    const first = conclusion(at(10))
    expect(first.stage).toBe('first')
    expect(conclusion(at(29))).toMatchObject({ stage: 'first', verdict: first.verdict })
    expect(conclusion(at(30)).stage).toBe('final')
  })

  it('取消后从断点接着算：扫完的盘不重算，结果与一次算完相同', async () => {
    const plain = (report: SavedReport) => ({
      confirmed: report.confirmed,
      mistakes: report.games.map(({ hash }) => report.scans[hash]?.mistakes),
    })
    const once = engine()
    const whole = await runReport(small, once, new AbortController().signal, () => {})
    expect(Object.values(whole.scans).every(({ mistakes }) => mistakes.length > 0)).toBe(true)
    const controller = new AbortController()
    let saved = small
    const before = engine()
    await expect(
      runReport(small, before, controller.signal, (next) => {
        saved = next
        if (Object.keys(next.scans).length === 2) controller.abort()
      }),
    ).rejects.toThrow()
    expect(Object.keys(saved.scans)).toHaveLength(2)
    const after = engine()
    const resumed = await runReport(saved, after, new AbortController().signal, () => {})
    expect(plain(resumed)).toEqual(plain(whole))
    expect(before.asked + after.asked).toBe(once.asked)
  })
})

describe('提前算好的示例', () => {
  it('与当前算力和规则同一版本，30 局齐全，结论与题目站得住', () => {
    expect(PREPARED_REPORT.version).toBe(REPORT_VERSION)
    for (const { id } of SAMPLE_GAMES) expect(samplePack(id).version).toBe(ANALYSIS_VERSION)
    expect(PREPARED_REPORT.games).toHaveLength(30)
    const { stage, verdict: result } = conclusion(PREPARED_REPORT)
    expect(stage).toBe('final')
    expect(result?.top?.worst.length).toBeGreaterThanOrEqual(4)
    const puzzles = puzzlesOf(PREPARED_REPORT.confirmed ?? [])
    expect(puzzles).toHaveLength(5)
    expect(new Set(puzzles.map(({ hash }) => hash)).size).toBe(5)
    // 说不清的失误超过 35%，这份报告就没有说服力
    expect((result?.unclear ?? 1) / (result?.mistakes ?? 1)).toBeLessThanOrEqual(0.35)
    for (const { hash, refined } of puzzles) {
      const entry = PREPARED_REPORT.games.find((game) => game.hash === hash)
      const move = entry && gameOf(entry).moves[refined.ply - 1]
      expect(move?.side).toBe(entry?.side)
      expect(move?.san).toBe(refined.played.san[0])
      expect(new Chess(move?.before).moves()).toContain(refined.best.san[0])
    }
  })

  it('对局原文与读出来的信息一致', () => {
    for (const entry of PREPARED_REPORT.games)
      expect(reportGame(splitGames(entry.pgn)[0] ?? '', entry.side)).toEqual(entry)
    // 真的要重读 30 盘
  }, 20_000)
})

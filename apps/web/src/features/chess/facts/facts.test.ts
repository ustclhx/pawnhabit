import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import type { RefinedLine } from '../analysis/analyze.ts'
import { isMistake, passFen } from '../analysis/analyze.ts'
import { PREPARED_REPORT } from '../data/prepared-report.ts'
import { samplePack } from '../data/sample-text.ts'
import { SAMPLE_GAMES } from '../data/samples.ts'
import type { EvaluateRequest } from '../engine/client.ts'
import { BANDS } from '../game/bands.ts'
import { type ParsedGame, parseGame } from '../game/pgn.ts'
import { HABITS } from '../habits.ts'
import { gameOf } from '../report/games.ts'
import { countWords, explain, WORD_LIMITS } from './card.ts'
import { cardOf, demoOf, judgeTry, lessonOf } from './coach.ts'
import { CURATED } from './curated.ts'
import { type ClaimType, type MistakeFactsV1, mistakeFacts } from './facts.ts'
import { replay, unavoidable, whereAfter } from './material.ts'
import { cardProblems, JARGON } from './verify.ts'

/** 三盘示例提前算好的真实引擎结果（scripts/chess-prepare.ts），与页面用的是同一份 */
const samples = SAMPLE_GAMES.map(({ id }) => {
  const { pgn, prepared } = samplePack(id)
  return {
    game: parseGame(pgn),
    refined: Object.values(prepared.refined).filter(({ loss }) => isMistake(loss)),
  }
})
const factsAt = (index: number, ply: number) => {
  const sample = samples[index]
  const refined = sample?.refined.find((item) => item.ply === ply)
  const facts = sample && refined && mistakeFacts(sample.game, refined)
  if (!facts) throw new Error(`示例 ${index} 没有第 ${ply} 步的结果`)
  return facts
}

/** 30 局样板里的真实失误，按平台上的对局编号找 */
const publicFacts = (id: string, ply: number) => {
  const entry = PREPARED_REPORT.games.find(({ pgn }) => pgn.includes(id))
  const found =
    entry && PREPARED_REPORT.scans[entry.hash]?.mistakes.find(({ refined }) => refined.ply === ply)
  const facts = found && mistakeFacts(gameOf(entry), found.refined)
  if (!facts) throw new Error(`样板对局 ${id} 没有第 ${ply} 步的结果`)
  return facts
}

/** 用记谱写一条线，换成引擎结果的样子 */
function line(fen: string, san: string, win: number): RefinedLine {
  const chess = new Chess(fen)
  const moves = san.split(' ').map((text) => chess.move(text))
  return {
    san: moves.map((move) => move.san),
    uci: moves.map((move) => move.lan),
    win,
    score: { kind: 'cp', value: 0 },
  }
}

/** 从任意局面造一步失误；threat 是空着测试里对手的走法 */
function build(
  fen: string,
  played: string,
  best: string,
  {
    before = 60,
    after = 20,
    threat,
    clock = null,
    spent = null,
    ply = 41,
  }: {
    before?: number
    after?: number
    threat?: string
    clock?: number | null
    spent?: number | null
    ply?: number
  } = {},
): MistakeFactsV1 {
  const chess = new Chess(fen)
  const move = chess.move(played.split(' ')[0] as string)
  const pass = passFen(fen)
  const game = {
    ...(samples[0]?.game as ParsedGame),
    moves: Array.from({ length: ply }, () => ({
      ply,
      side: move.color === 'w' ? 'white' : 'black',
      san: move.san,
      uci: move.lan,
      from: move.from,
      to: move.to,
      before: move.before,
      after: move.after,
      forced: false,
      clock,
      spent,
    })),
    timeControl: '600+0',
  } as ParsedGame
  const facts = mistakeFacts(game, {
    ply,
    best: line(fen, best, before),
    second: null,
    played: line(fen, played, after),
    threat: threat && pass ? line(pass, threat, 80) : null,
    loss: before - after,
  })
  if (!facts) throw new Error('没有得到事实')
  for (const band of BANDS) expect(cardProblems(facts, explain(facts, band))).toEqual([])
  return facts
}
const types = (facts: MistakeFactsV1): ClaimType[] => facts.claims.map(({ type }) => type)

describe('六类毛病', () => {
  it.each([
    [0, 17, 'REPLY'],
    [0, 19, 'THREAT'],
    [0, 27, 'REPLY'],
    [1, 26, 'LOOSE'],
    [1, 27, 'CHANCE'],
    [1, 41, 'KING'],
    [1, 44, 'CONVERT'],
    [1, 53, 'REPLY'],
    [2, 26, 'THREAT'],
    [2, 28, 'LOOSE'],
  ])('示例 %i 第 %i 个半回合是 %s', (index, ply, habit) => {
    expect(factsAt(index, ply).habit).toBe(habit)
  })

  it('空着测试区分早就有的威胁与这一步才造成的', () => {
    // 白马在 e5 被 e8 的车盯着，白方不管它
    const ignored = '4r1k1/5ppp/8/4N3/8/8/5PPP/3R2K1 w - - 0 1'
    const threat = build(ignored, 'h3 Rxe5', 'Nf3 Re7', { threat: 'Rxe5' })
    expect(threat.habit).toBe('THREAT')
    expect(types(threat)).toContain('ALREADY_THREATENED')
    // 马自己走进 e8 车的线：同样丢马，但走之前没有这个威胁
    const walked = '4r1k1/5ppp/8/8/8/5N2/5PPP/3R2K1 w - - 0 1'
    const loose = build(walked, 'Ne5 Rxe5', 'h3 h6', { threat: 'h6' })
    expect(loose.habit).toBe('LOOSE')
    expect(types(loose)).toContain('MOVED_INTO_CAPTURE')
    expect(types(loose)).not.toContain('ALREADY_THREATENED')
  })

  it('被将军时不做空着测试', () => {
    expect(passFen('4k3/8/8/8/8/8/4r3/4K2N w - - 0 1')).toBeNull()
    expect(passFen('4k3/4p3/8/8/8/8/4P3/4K3 w - - 0 1')).toBeNull()
  })

  it('对手能用车或后将死算王的安全，并说清几步', () => {
    const facts = build('3r2k1/5ppp/8/8/8/8/R4PPP/6K1 w - - 0 1', 'Ra7 Rd1#', 'h3 h6')
    expect(facts).toMatchObject({ habit: 'KING', mateIn: 1 })
    expect(explain(facts, '800–1100').headline).toBe('Ra7 allows checkmate in one move')
  })

  it('走开的兵原本护着的子被吃，算没保护，不因为后面有将军就说成王的安全', () => {
    const facts = build(
      'r2q1rk1/pbpn1p1p/1p2p1p1/3n4/2BN4/P2P4/1PPN1PPP/R2Q1RK1 b - - 0 13',
      'f5 Nxe6 Qf6 Nxc7 Qd6 Bxd5+',
      'Nf4 f3 Qg5 g3',
      { ply: 26 },
    )
    expect(facts.habit).toBe('LOOSE')
    expect(types(facts)).toEqual(expect.arrayContaining(['REMOVED_GUARD', 'KING_OPENED']))
    expect(explain(facts, '1100–1400').happened).toContain('Your f7 pawn guarded e6')
  })

  it('大优时送回优势、又没有丢子，算没守住胜势', () => {
    const facts = build('6k1/5ppp/8/8/8/8/Q4PPP/6K1 w - - 0 1', 'h4 h5', 'h3 h6', {
      before: 95,
      after: 55,
    })
    expect(facts.habit).toBe('CONVERT')
  })

  it('没有证据就不硬归类，也不配问句', () => {
    const facts = build('6k1/5ppp/8/8/8/8/5PPP/6K1 w - - 0 1', 'h4 h5', 'h3 h6', {
      before: 50,
      after: 42,
    })
    expect(facts.habit).toBe('UNCLEAR')
    expect(explain(facts, '1100–1400').ask).toBe('')
  })
})

describe('子力得失', () => {
  it('看着那一格但被牵制的子不算能吃回来', () => {
    // b2 的马看着 d3，却被 e5 的象牵制在 a1 的王前
    const facts = build('3r2k1/7p/8/4b3/8/8/1N5P/K2R4 w - - 0 1', 'Rd3 Rxd3', 'Rf1 h6')
    expect(facts.harm).toMatchObject({ net: -5, target: { piece: 'r', square: 'd3' } })
    const claim = facts.claims.find(({ type }) => type === 'GUARD_CANNOT_TAKE')
    expect(claim?.pieces).toEqual([{ piece: 'n', square: 'b2', owner: 'you' }])
    expect(explain(facts, '1100–1400').happened).toContain('Your knight on b2 cannot take back.')
  })

  it('能等价吃回的兑子不说成丢子', () => {
    const facts = build('3r2k1/7p/8/8/8/2N5/7P/3R2K1 w - - 0 1', 'h3 Rxd1+ Nxd1', 'Rf1 h6', {
      before: 60,
      after: 50,
    })
    expect(facts.harm).toBeNull()
  })

  it('两种走法都会丢的子不当作这一步的后果', () => {
    const facts = build('4r1k1/7p/8/4N3/8/8/7P/6K1 w - - 0 1', 'h3 Rxe5', 'h4 Rxe5', {
      before: 20,
      after: 12,
    })
    expect(facts.harm).toBeNull()
  })

  it('几步之后才吃到的兵不当作原因', () => {
    // 竞品常见的错：把对方第 3 次出手才吃的兵说成这一步的后果
    expect(factsAt(0, 16)).toMatchObject({ habit: 'UNCLEAR', harm: null })
  })
})

it('开局与时间紧张只作附注；没有棋钟就不提时间', () => {
  const fen = '4r1k1/5ppp/8/8/8/5N2/5PPP/3R2K1 w - - 0 1'
  const contexts = (options: Parameters<typeof build>[3]) =>
    build(fen, 'Ne5 Rxe5', 'h3 h6', options).contexts
  expect(contexts({ clock: 25, spent: 2 })).toEqual(['time'])
  expect(contexts({ clock: 25, spent: 12 })).toEqual([])
  expect(contexts({ clock: 300, spent: 2 })).toEqual([])
  expect(contexts({})).toEqual([])
  expect(contexts({ ply: 19 })).toEqual(['opening'])
})

describe('交换讲得完整、认得清是哪个子', () => {
  /** 三档一起看：每档都过出口核对，再返回正文 */
  const cards = (facts: MistakeFactsV1) =>
    BANDS.map((band) => {
      const { card, source } = cardOf(facts, band)
      expect(source).toBe('rules')
      expect(cardProblems(facts, card)).toEqual([])
      return card
    })

  it('吃着子捉双（13... f5 14. Nxe6）：两个目标都点名，按躲不掉的结果记账', () => {
    const facts = factsAt(1, 26)
    expect(facts.harm).toMatchObject({ net: -3, lost: ['r', 'p'], won: ['n'], exact: true })
    expect(facts.claims.find(({ type }) => type === 'FORK')?.pieces).toMatchObject([
      { piece: 'q', square: 'd8' },
      { piece: 'r', square: 'f8' },
    ])
    for (const { headline, happened } of cards(facts)) {
      expect(headline).toBe('f5 loses a rook and pawn for a knight')
      expect(happened).toContain('your queen on d8 and your rook on f8')
      expect(happened).toContain('You lose a rook and a pawn for a knight.')
    }
  })

  it('讲的交换和演示是同一条线：14. Nxe6 Qf6 15. Nxf8 Nxf8', () => {
    const facts = factsAt(1, 26)
    // 引擎的线另吃 c7 的兵和 a8 的车，和正文说的不是一回事
    expect(facts.refutation.slice(0, 3).map(({ san }) => san)).toEqual(['Nxe6', 'Qf6', 'Nxc7'])
    const { kind, steps } = demoOf(facts)
    expect(kind).toBe('threat')
    expect(steps.map(({ san }) => san)).toEqual(['Nxe6', 'Qf6', 'Nxf8', 'Nxf8'])
    // 证据线换成引擎的线，出口要拦下
    const card = explain(facts, '1100–1400')
    const harm = facts.harm && { ...facts.harm, line: facts.refutation.slice(0, 5) }
    expect(cardProblems({ ...facts, harm }, card)).toContain('演示的线和账目列的得失对不上')
  })

  it('有应法能保住两个目标、只是另丢更多：不说一定丢哪个，也不报交换细目', () => {
    const fen = 'r2qqrk1/pbpn1p1p/1p2p1p1/3n4/3N1N2/P2P4/1PPN1PPP/R2Q1RK1 b - - 0 13'
    const saved = replay(fen, ['f7f5', 'd4e6', 'e8e6', 'f4e6'])
    expect(saved.map(({ san }) => san)).toEqual(['f5', 'Ndxe6', 'Qxe6', 'Nxe6'])
    expect([whereAfter(saved, 'd8'), whereAfter(saved, 'f8')]).toEqual(['d8', 'f8'])
    expect(unavoidable(fen, replay(fen, ['f7f5', 'd4e6']), ['d8', 'f8'])).toMatchObject({
      certain: false,
    })
    const facts = build(fen, 'f5 Ndxe6 Rb8', 'Nxf4 Qg4 Nh5')
    expect(facts.harm).toMatchObject({ exact: false, open: true })
    expect(facts.harm?.line).toBeUndefined()
    for (const card of cards(facts)) {
      expect(card.headline).not.toMatch(/loses|costs/)
      expect(card.happened).not.toMatch(/[Yy]ou (?:have )?los[et]/)
      for (const change of [
        { headline: 'f5 loses a rook and pawn for a knight' },
        { happened: `${card.happened} You lose a rook and a pawn for a knight.` },
      ])
        expect(cardProblems(facts, { ...card, ...change }).join()).toContain('账目对不上')
    }
  })

  it('标题里的子，种类、数量、换到什么都要和账目一样', () => {
    const facts = factsAt(1, 26)
    const card = explain(facts, '1100–1400')
    for (const headline of [
      'f5 costs you two pawns',
      'f5 loses a rook and pawn',
      'f5 loses a rook for a knight',
      'f5 loses a rook and two pawns for a knight',
      'f5 loses a rook and pawn for a bishop',
      'f5 loses a queen and pawn for a knight',
    ])
      expect(cardProblems(facts, { ...card, headline }).join(), headline).toContain('标题说')
    expect(cardProblems(facts, card)).toEqual([])
  })

  it('示例里报了交换细目的，演示都演到每一笔', () => {
    let seen = 0
    for (const { game, refined } of samples)
      for (const item of refined) {
        const facts = lessonOf(game, item)?.facts
        if (!facts?.harm?.exact || facts.mateIn !== null || facts.habit === 'KING') continue
        const { kind, steps } = demoOf(facts)
        if (kind !== 'threat') continue
        seen += 1
        const taken = [facts.played, ...steps].flatMap(({ color, capture }) =>
          capture && color !== facts.side ? [capture.piece] : [],
        )
        for (const piece of facts.harm.lost) {
          expect(taken, facts.id).toContain(piece)
          taken.splice(taken.indexOf(piece), 1)
        }
      }
    expect(seen).toBeGreaterThan(10)
  })

  it('有一种应法能保住，就不算捉双得子', () => {
    const fen = 'r2q1rk1/pbpn1p1p/1p2p1p1/3n4/2BN4/P2P4/1PPN1PPP/R2Q1RK1 b - - 0 13'
    const forced = (reply: string) => unavoidable(fen, replay(fen, [reply, 'd4e6']), ['d8', 'f8'])
    expect(forced('f7f5')).toMatchObject({ loss: { net: -3 }, certain: true })
    // f7 的兵没走开，可以直接把马吃掉
    expect(forced('h7h6')).toBeNull()
  })

  it('两子换一子（20. Nbd2 Rxd2 21. Nxd2 Qxd2）：说清吃回来以后第二个马也丢', () => {
    const facts = build(
      '3r1rk1/2p2pp1/pp5p/4p3/2P1Pq2/1NP2N2/PP4PP/R4QK1 w - - 2 20',
      'Nbd2 Rxd2 Nxd2 Qxd2 Qf2 Rd8 Rf1 f6 h4',
      'Re1 Qf6 Qe2 Rd7 Nbd2 Rfd8 Nf1 Qf4',
      { ply: 39, before: 80, after: 38 },
    )
    expect(facts.harm).toMatchObject({ net: -1, lost: ['n', 'n'], won: ['r'] })
    for (const { happened, better } of cards(facts)) {
      expect(happened).toMatch(/You take back, but .* your second knight\./)
      expect(happened).toContain('You lose two knights for a rook.')
      expect(happened).not.toContain('only get')
      expect(better).toContain('both knights')
    }
    // 只提第一个子、又说只换到一辆车的旧写法，出口要拦下
    const card = explain(facts, '800–1100')
    const old =
      'Black’s rook takes your knight on d2. You moved it to a square Black attacks. You only get a rook in return.'
    expect(cardProblems(facts, { ...card, happened: old })).toContain(
      '丢了不止一个子，却只说换到了什么',
    )
  })

  it('两个马都在（13... e6）：说清走的是 e4 那个，换到的两个兵和标题一致', () => {
    const facts = factsAt(2, 26)
    for (const { headline, happened, better } of cards(facts)) {
      expect(headline).toBe('e6 loses a knight for two pawns')
      expect(happened).toContain('your knight on b4')
      expect(happened).toMatch(/your e4 knight plays Nxc5|your knight on e4 takes on c5/)
      expect(happened).toContain('for two pawns in all')
      expect(better).toContain('both knights')
    }
    const card = explain(facts, '1400–1600')
    expect(
      cardProblems(facts, {
        ...card,
        happened: '14. Ba5 attacks your knight on b4. If you play Nxc5, dxc5 wins the knight.',
      }),
    ).toContain('标题说换到的子，正文没有交代')
  })

  it('放不下「同时攻击」那句时，丢的子自己带上格子，不和对方的后混淆', () => {
    for (const { happened } of BANDS.map((band) => explain(factsAt(0, 27), band)))
      expect(happened).toContain('your queen on b4')
  })

  it('说同时攻击两个子，两个都得真的被攻击到', () => {
    const facts = factsAt(1, 26)
    const card = explain(facts, '1100–1400')
    const happened = card.happened.replace('your rook on f8', 'your rook on a8')
    expect(cardProblems(facts, { ...card, happened }).join()).toContain('没有同时攻击到这两个')
  })
})

describe('短卡', () => {
  const all = samples.flatMap(({ game, refined }) =>
    refined.flatMap((item) => lessonOf(game, item)?.facts ?? []),
  )

  it('示例里每一步、每一档：走法合法、棋子与格子对得上、字数合规、没有引擎分数', () => {
    expect(all.length).toBeGreaterThan(40)
    for (const facts of all)
      for (const band of BANDS) {
        for (const card of [explain(facts, band), cardOf(facts, band).card]) {
          expect(cardProblems(facts, card), `${facts.id} ${band}`).toEqual([])
          const words = countWords(Object.values(card).join(' '))
          expect(words).toBeLessThanOrEqual(WORD_LIMITS.total)
          if (band === '800–1100') expect(Object.values(card).join(' ')).not.toMatch(JARGON)
        }
        const { ask } = explain(facts, band)
        expect(ask).toBe(facts.habit === 'UNCLEAR' ? '' : HABITS[facts.habit].ask)
      }
  }, 30_000)

  it('三档只换说法，走法相同', () => {
    const cards = BANDS.map((band) => explain(factsAt(1, 27), band))
    expect(new Set(cards.map(({ better }) => better)).size).toBe(3)
    for (const { better } of cards) expect(better).toContain('Nxe6')
  })

  it('精校卡全部用上，标明来源；引擎选了别的走法就退回规则卡', () => {
    const used = all.filter((facts) => cardOf(facts, '1100–1400').source === 'curated')
    expect(used.map(({ id }) => id).sort()).toEqual(Object.keys(CURATED).sort())
    for (const facts of used)
      for (const band of BANDS) expect(cardOf(facts, band).source).toBe('curated')
    const facts = factsAt(1, 27)
    const changed = { ...facts, best: { ...facts.best, san: 'Bxd5' } }
    expect(cardOf(changed, '1100–1400').source).toBe('rules')
  })

  it('出口核对拦得住编造的走法、错的格子颜色、分数与超长', () => {
    const facts = factsAt(1, 53)
    const card = explain(facts, '1100–1400')
    const problems = (change: Partial<typeof card>) => cardProblems(facts, { ...card, ...change })
    expect(problems({})).toEqual([])
    expect(problems({ better: 'Play Rxh7.' })).toHaveLength(1)
    expect(problems({ happened: 'It attacks your knight on c5.' })).toHaveLength(1)
    expect(problems({ happened: 'It attacks your queen on d8.' })).toContain(
      '棋子或格子不对：your queen on d8',
    )
    expect(problems({ happened: 'Black’s rook takes your knight on c6.' })).toHaveLength(1)
    expect(problems({ happened: 'You go from +1.3 to -4.1.' })).toContain('正文出现引擎分数')
    expect(problems({ headline: 'one two three four five six seven eight nine ten' })).toHaveLength(
      1,
    )
  })
})

describe('因果要有证明', () => {
  it('把兵放回去照样将得到的，不说成打开了王；说成早就有的威胁', () => {
    const facts = publicFacts('0IM3SnDX', 38)
    expect(facts.played.san).toBe('d5')
    expect(facts.refutation.map(({ san }) => san)).toContain('Nxa7+')
    expect(types(facts)).not.toContain('KING_OPENED')
    expect(facts.habit).toBe('THREAT')
    for (const band of BANDS)
      expect(Object.values(explain(facts, band)).join(' ')).not.toMatch(/covers your king|opens up/)
    // 就算事实里误标了，出口也拦得住
    const step = facts.refutation.findIndex(({ san }) => san === 'Nxa7+')
    const wrong: MistakeFactsV1 = {
      ...facts,
      habit: 'KING',
      claims: [{ type: 'KING_OPENED', line: 'refutation', step, pieces: [] }],
    }
    const card = {
      ...explain(facts, '1100–1400'),
      happened: 'The pawn no longer covers your king.',
    }
    expect(cardProblems(wrong, card)).toHaveLength(1)
  })

  it('下一步还是会丢的子，不说更好的走法保住了它', () => {
    const facts = factsAt(2, 28)
    expect([facts.played.san, facts.best.san]).toEqual(['Nxf2', 'Nxc5'])
    expect(types(facts)).not.toContain('BEST_KEEPS')
    for (const band of BANDS) {
      const { better } = explain(facts, band)
      expect(better).not.toMatch(/keep your|out of danger/)
      const claimed = {
        ...explain(facts, band),
        better: 'Play Nxc5. That way you keep your knight.',
      }
      expect(cardProblems(facts, claimed)).toHaveLength(1)
    }
  })

  it('隔几步才得子时说清是哪一步吃到的，不说成下一步', () => {
    const facts = publicFacts('GFxweKbm', 55)
    expect(facts.gain?.step).toBe(4)
    const without = { ...facts, claims: facts.claims.filter(({ type }) => type !== 'BEST_FORK') }
    const { better } = explain(without, '1100–1400')
    expect(better).toContain('A few moves later, Qxc4 wins the knight.')
    expect(cardProblems(without, explain(without, '1100–1400'))).toEqual([])
    const wrong = {
      ...explain(without, '1100–1400'),
      better: 'Play Qxd5+. Then Rxg7 wins the knight.',
    }
    expect(cardProblems(without, wrong)).toHaveLength(1)
  })

  it('拿子换来的要写明代价，不说成白得', () => {
    const facts = publicFacts('N6QHIBIQ', 53)
    expect(facts.gain).toMatchObject({ net: 1, exact: true, lost: ['r', 'b'], won: ['q'] })
    const card = explain(facts, '1100–1400')
    expect(card.happened).toContain('win a queen for a rook and a bishop')
    expect(card.better).toContain('Bxe8 wins the queen for a rook and a bishop.')
  })

  it('对手的兵升变要算进后果，并说清是升变', () => {
    // 象走开就看不住 a1 了
    const facts = build('6k1/8/8/8/3B4/8/p5KP/8 w - - 0 1', 'Be3 a1=Q h3', 'h3 Kf7 Kf3', {
      before: 95,
      after: 5,
    })
    expect(facts.harm).toMatchObject({ promotion: true, target: { piece: 'q', square: 'a1' } })
    expect(facts.habit).toBe('REPLY')
    const { headline, happened } = explain(facts, '1100–1400')
    expect(headline).toBe('Be3 lets Black promote a pawn')
    expect(happened).toContain('The pawn becomes a queen.')
  })

  it('回合数写错、线里没走到的走法都拦得住', () => {
    const facts = factsAt(1, 53)
    const card = explain(facts, '1400–1600')
    const [first] = facts.refutation
    expect(card.happened).toContain(`${first?.before.split(' ')[5]}... ${first?.san}`)
    const moved = { ...card, happened: `99... ${first?.san} forks your king and your rook.` }
    expect(cardProblems(facts, moved)).not.toEqual([])
  })
})

describe('认得出是哪一个子', () => {
  /** 不借用规则代码：自己从失误前一步步挪，看原格的子最后去了哪 */
  const follow = (fen: string, line: MistakeFactsV1['bestLine'], origin: string) => {
    const chess = new Chess(fen)
    let now: string | null = origin
    for (const { san } of line) {
      const move = chess.move(san)
      const rank = move.from[1]
      if (move.from === now) now = move.to
      else if (move.isKingsideCastle() && now === `h${rank}`) now = `f${rank}`
      else if (move.isQueensideCastle() && now === `a${rank}`) now = `d${rank}`
      else if (move.captured && now === (move.isEnPassant() ? `${move.to[0]}${rank}` : move.to))
        now = null
    }
    return now
  }

  it.each([
    ['yBPjXQrW', 43, 'Qf2', 'c2'],
    ['0RZJa4Sj', 146, 'Ne4+', 'd2'],
  ])('样板 %s 第 %i 个半回合：%s 走开的正是 %s 的子，不说护住了它', (id, ply, best, square) => {
    const facts = publicFacts(id, ply)
    expect([facts.best.san, facts.best.from]).toEqual([best, square])
    expect(types(facts)).not.toContain('BEST_GUARDS')
    for (const band of BANDS) {
      const { card } = cardOf(facts, band)
      expect(card.better).not.toMatch(/protects|keep your|out of danger/)
      const name = facts.best.piece === 'q' ? 'queen' : 'knight'
      const wrong = { ...card, better: `Play ${best}. It protects your ${name} on ${square}.` }
      expect(cardProblems(facts, wrong)).not.toEqual([])
    }
  })

  it('易位把车从 h1 挪到 f1：两条线里丢的是同一辆车，不说保住或护住', () => {
    const facts = build('k6r/8/b7/8/8/8/P3P3/4K2R w K - 0 1', 'a3 Rxh1+ Kd2', 'O-O Rf8 e3 Rxf1+')
    expect(facts.harm).toBeNull()
    expect(types(facts)).not.toEqual(expect.arrayContaining(['BEST_KEEPS']))
    expect(types(facts)).not.toEqual(expect.arrayContaining(['BEST_GUARDS']))
    for (const band of BANDS)
      expect(cardOf(facts, band).card.better).not.toMatch(/protects|keep your|out of danger/)
    const card = {
      ...explain(facts, '1100–1400'),
      better: 'Play O-O. It protects your rook on h1.',
    }
    expect(cardProblems(facts, card)).not.toEqual([])
  })

  // 一盘一条：两百多步放在一条里，忙碌的机器上会超时
  let told = 0
  it.each([
    ...samples.map(
      ({ game, refined }, index) => [`示例 ${index}`, () => ({ game, refined })] as const,
    ),
    ...PREPARED_REPORT.games.map(
      (entry, index) =>
        [
          `样板 ${index}`,
          () => ({
            game: gameOf(entry),
            refined: [
              ...(PREPARED_REPORT.scans[entry.hash]?.mistakes ?? []),
              ...(PREPARED_REPORT.confirmed ?? []).filter(({ hash }) => hash === entry.hash),
            ].map(({ refined }) => refined),
          }),
        ] as const,
    ),
  ])('%s：说「护住」「保住」的卡，那个子真的在，真的没丢', (_, load) => {
    const { game, refined } = load()
    for (const item of refined) {
      const facts = mistakeFacts(game, item)
      if (!facts) continue
      const { better } = explain(facts, '1100–1400')
      const [, name, square] = /It protects your (\w+) on (\w\d)/.exec(better) ?? []
      if (name && square) {
        told += 1
        expect(follow(facts.fenBefore, [facts.best], square), facts.id).toBe(square)
        const after = new Chess(facts.best.after)
        expect(after.attackers(square as 'a1', facts.side), facts.id).toContain(facts.best.to)
      }
      if (/keep your|out of danger/.test(better)) {
        told += 1
        const origin = facts.claims.find(({ type }) => type === 'BEST_KEEPS')?.pieces[0]?.square
        expect(follow(facts.fenBefore, facts.bestLine, origin ?? ''), facts.id).not.toBeNull()
        const lost = [facts.played, ...facts.refutation.slice(0, (facts.harm?.step ?? 0) + 1)]
        expect(follow(facts.fenBefore, lost, origin ?? ''), facts.id).toBeNull()
      }
    }
  })
  it('上面确实核对到了卡，不是空跑', () => expect(told).toBeGreaterThan(20))

  it('两边丢的是同一个子时只算差的那部分：Nxf2 白丢的是 e4 的马', () => {
    // 更好的 Nxc5 也会交出这个马，但换回两个兵；不能说成丢了另一个马
    expect(factsAt(2, 28).harm).toMatchObject({ net: -1, origin: 'e4', lost: ['n'], won: ['p'] })
  })
})

describe('演示与重走', () => {
  it('有惩罚就演对手的出手，错过机会则演更好的走法', () => {
    const threat = demoOf(factsAt(1, 53))
    expect(threat.kind).toBe('threat')
    expect(threat.steps.map(({ san }) => san)).toEqual(['Qd5+', 'f3', 'Qxc6'])
    const best = demoOf(factsAt(1, 27))
    expect(best.kind).toBe('best')
    expect(best.steps[0]?.san).toBe('Nxe6')
  })

  const sample = samples[1]
  const refined = sample?.refined.find(({ ply }) => ply === 53)
  const lesson = sample && refined && lessonOf(sample.game, refined)
  /** 推荐的走法固定给它原来的分数，别的走法比它差 gap 个百分点；第二次问时差 again */
  const engine = (gap: number, again = gap) => {
    const asked: EvaluateRequest[] = []
    const cp = (win: number) => -Math.log(100 / win - 1) / 0.00368208
    const evaluate = async (request: EvaluateRequest) => {
      asked.push(request)
      const loss = asked.length > 1 ? again : gap
      return {
        bestMove: null,
        lines: (request.only ?? []).map((move, index) => {
          const chess = new Chess(request.fen)
          chess.move(move)
          return {
            rank: index + 1,
            depth: 9,
            nodes: 1,
            score: { kind: 'cp' as const, value: cp(70 - (index === 0 ? 0 : loss)) },
            moves: [move, chess.moves({ verbose: true })[0]?.lan ?? ''],
          }
        }),
        elapsedMs: 1,
        timedOut: false,
      }
    }
    return { asked, evaluate }
  }
  const { signal } = new AbortController()

  it('推荐的直接通过；不合法不算', async () => {
    if (!lesson) throw new Error('缺示例')
    const idle = engine(0)
    expect(await judgeTry(lesson, lesson.facts.best.uci, idle, signal)).toMatchObject({
      kind: 'best',
    })
    expect(await judgeTry(lesson, 'a1a8', idle, signal)).toBeNull()
    expect(idle.asked).toHaveLength(0)
  })

  it('其余走法与推荐的放在同一轮里比：差 5 个百分点以内都算对', async () => {
    if (!lesson) throw new Error('缺示例')
    const open = { ...lesson, refined: { ...lesson.refined, second: null } }
    const kind = async (fake: ReturnType<typeof engine>) =>
      (await judgeTry(open, 'a3a4', fake, signal))?.kind
    const clear = engine(0)
    expect(await kind(clear)).toBe('good')
    expect(clear.asked).toHaveLength(1)
    expect(clear.asked[0]).toMatchObject({ only: [lesson.facts.best.uci, 'a3a4'], fresh: true })
    expect(await kind(engine(4.9))).toBe('good')
    expect(await kind(engine(5.1))).toBe('wrong')
    // 离线近时换更大的算力再比一次，以第二次为准
    const close = engine(6, 4)
    expect(await kind(close)).toBe('good')
    expect(close.asked[1]?.nodes).toBeGreaterThan(close.asked[0]?.nodes ?? 0)
    const wrong = await judgeTry(open, 'a3a4', engine(40), signal)
    expect(wrong?.kind === 'wrong' && wrong.reply?.color).toBe('b')
  })

  it('又走实战那一步也重新比：仍算错时给出讲解里的应着', async () => {
    if (!lesson) throw new Error('缺示例')
    const played = lesson.facts.played.uci
    const wrong = engine(40)
    expect(await judgeTry(lesson, played, wrong, signal)).toMatchObject({
      kind: 'wrong',
      reply: { san: 'Qd5+' },
    })
    expect(wrong.asked).toHaveLength(1)
    expect(wrong.asked[0]).toMatchObject({ only: [lesson.facts.best.uci, played], fresh: true })
    // 和选题时说法不一，先用更大的算力再比一次，以第二次为准
    const good = engine(0.5)
    expect(await judgeTry(lesson, played, good, signal)).toMatchObject({ kind: 'good' })
    expect(good.asked).toHaveLength(2)
    expect(await judgeTry(lesson, played, engine(0.5, 16), signal)).toMatchObject({ kind: 'wrong' })
  })

  it('第一盘示例 14. exd5：选题时差 5.53 点，同一轮加深后差 4.29 点，算对', async () => {
    const [first] = samples
    const refined = first?.refined.find(({ ply }) => ply === 27)
    const found = first && refined && lessonOf(first.game, refined)
    if (!found) throw new Error('缺示例')
    expect(found.facts.played.san).toBe('exd5')
    expect(isMistake(found.refined.loss)).toBe(true)
    const close = engine(5.53, 4.29)
    const verdict = await judgeTry(found, found.facts.played.uci, close, signal)
    expect(verdict).toMatchObject({ kind: 'good' })
    expect(close.asked).toHaveLength(2)
  })

  it('选题时排在后面的走法，重算后够好就算对：只认最后一轮的分差', async () => {
    if (!lesson) throw new Error('缺示例')
    const second = { ...lesson.refined.best, win: lesson.refined.best.win - 16, uci: ['a3a4'] }
    const puzzle = { ...lesson, refined: { ...lesson.refined, second } }
    // 第二好的那步和更靠后的一步走同一条路；和选题时说法不一，先用更大的算力再比一次
    for (const uci of ['a3a4', 'h2h3']) {
      const good = engine(0.89)
      expect(await judgeTry(puzzle, uci, good, signal)).toMatchObject({ kind: 'good' })
      expect(good.asked).toHaveLength(2)
      expect(good.asked[1]?.nodes).toBeGreaterThan(good.asked[0]?.nodes ?? 0)
      expect(await judgeTry(puzzle, uci, engine(0.89, 16), signal)).toMatchObject({ kind: 'wrong' })
      const bad = engine(16)
      expect(await judgeTry(puzzle, uci, bad, signal)).toMatchObject({ kind: 'wrong' })
      expect(bad.asked).toHaveLength(1)
    }
  })

  it('样板 JbL5qESa 第 37 个半回合的 d5：同一轮只差 0.89 点，算对', async () => {
    const entry = PREPARED_REPORT.games.find(({ pgn }) => pgn.includes('JbL5qESa'))
    const refined = PREPARED_REPORT.confirmed?.find(
      ({ hash, refined }) => hash === entry?.hash && refined.ply === 37,
    )?.refined
    const found = entry && refined && lessonOf(gameOf(entry), refined)
    if (!found) throw new Error('样板里没有这一题')
    expect(found.facts.best.san).toBe('axb3')
    expect(await judgeTry(found, 'd4d5', engine(0.89), signal)).toMatchObject({ kind: 'good' })
  })
})

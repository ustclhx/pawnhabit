import type { Color, PieceSymbol, Square } from 'chess.js'
import type { Band } from '../game/bands.ts'
import { HABITS } from '../habits.ts'
import { VALUE } from './exchange.ts'
import type { Claim, ClaimType, Material, MistakeFactsV1, PieceAt } from './facts.ts'
import { type Step, whereAfter } from './material.ts'

export interface Card {
  readonly headline: string
  readonly happened: string
  readonly better: string
  readonly ask: string
}

/** 每行最多几个英文词；整卡最多 70 词 */
export const WORD_LIMITS = { headline: 9, happened: 28, better: 28, ask: 14, total: 70 } as const

export const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length

const NAMES: Record<PieceSymbol, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
}
const COUNTS = ['', 'a', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight']

/** `a rook`、`two pawns`、`a knight and a pawn` */
function pieceList(pieces: readonly PieceSymbol[]): string {
  const parts = [...new Set(pieces)].map((piece) => {
    const count = pieces.filter((item) => item === piece).length
    return `${COUNTS[count] ?? count} ${NAMES[piece]}${count > 1 ? 's' : ''}`
  })
  return parts.length > 1
    ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
    : (parts[0] ?? '')
}

/** 标题地方小，几种子共用一个冠词：`a rook and pawn` */
const shortList = (pieces: readonly PieceSymbol[]) =>
  pieceList(pieces).replaceAll(' and a ', ' and ')

/** 失误前的棋盘上，这一方有几个同样的子：不止一个时，提到它要带上格子 */
const twins = (fen: string, piece: PieceSymbol, color: Color): Square[] =>
  (fen.split(' ')[0] ?? '').split('/').flatMap((row, index) => {
    const cells = [...row].flatMap((mark) =>
      /\d/.test(mark) ? Array(Number(mark)).fill('') : mark,
    )
    const mark = color === 'w' ? piece.toUpperCase() : piece
    return cells.flatMap((cell, file) =>
      cell === mark ? [`${'abcdefgh'[file]}${8 - index}` as Square] : [],
    )
  })

const sideName = (color: Color) => (color === 'w' ? 'White' : 'Black')
const where = ({ piece, square }: PieceAt) =>
  piece === 'k' ? 'king' : `${NAMES[piece]} on ${square}`

/** `14... Bxb2+`：给熟悉记谱的一档 */
const numbered = (step: Step) =>
  `${step.before.split(' ')[5]}${step.color === 'w' ? '.' : '...'} ${step.san}`

/** 胜率说成人话；数字只在 Engine line 里出现 */
export function standing(win: number): string {
  if (win >= 90) return 'winning'
  if (win >= 70) return 'clearly better'
  if (win >= 57) return 'slightly better'
  if (win > 43) return 'about even'
  if (win > 30) return 'slightly worse'
  return win > 10 ? 'clearly worse' : 'losing'
}

/** 说成「让你保持优势」；本来就落后时只说机会更好 */
const keeps = (win: number, played: string) => {
  const state = standing(win)
  if (win <= 43) return `It gives you better chances than ${played}.`
  return state === 'about even' ? 'It keeps the game about even.' : `It keeps you ${state}.`
}

/** 不熟悉记谱的一档：`pawn takes on f3`、`knight goes to c6` */
const plain = ({ piece, capture, to, from, before, color }: Step) =>
  `${NAMES[piece]}${twins(before, piece, color).length > 1 ? ` on ${from}` : ''} ${capture ? 'takes on' : 'goes to'} ${to}`

/** 细目不明，但净得比主要的子少一个兵以上：不能只报那个子 */
const costly = ({ exact, net, target }: Material) =>
  !exact && Math.abs(net) < VALUE[target.piece] - 1

/** 拿什么换来的；没有代价就不说 */
const cost = ({ exact, lost }: Material) =>
  exact && lost.length > 0 ? ` for ${pieceList(lost)}` : ''

/** 机会里能赢到的全部子力，连同付出的 */
const prize = (gain: Material) =>
  costly(gain)
    ? 'more than you give up'
    : `${pieceList(gain.exact && gain.won.length > 0 ? gain.won : [gain.target.piece])}${cost(gain)}`

/** 少了它，剩下的话就会让人误解：先留够它的位置，再放别的 */
interface Must {
  readonly must: string
  /** 几句必须说的加起来放不下时，换成这个短一点的说法；空串就是省掉 */
  readonly short?: string
}
type Sentence = string | Must | false | null | undefined

/** 必须说的先放，没有就先放第一句；其余的依次加，超过上限的那句不要。顺序不变 */
function compose(sentences: readonly Sentence[], limit: number): string {
  const all = sentences.flatMap((sentence): (string | Must)[] => (sentence ? [sentence] : []))
  const kept = new Set<string | Must>(all.filter((sentence) => typeof sentence !== 'string'))
  if (kept.size === 0 && all[0]) kept.add(all[0])
  const text = (list: ReadonlySet<string | Must>, short: boolean) =>
    all
      .filter((sentence) => list.has(sentence))
      .map((one) => (typeof one === 'string' ? one : short ? (one.short ?? one.must) : one.must))
      .filter(Boolean)
      .join(' ')
  const short = countWords(text(kept, false)) > limit
  for (const sentence of all)
    if (countWords(text(new Set([...kept, sentence]), short)) <= limit) kept.add(sentence)
  return text(kept, short)
}

/** 把已验证的事实写成一张四行短卡。三档只换说法与深浅，事实和走法完全相同 */
export function explain(facts: MistakeFactsV1, band: Band): Card {
  const { habit, played, refutation, harm, gain, mateIn, missedMateIn } = facts
  const claim = (type: ClaimType) => facts.claims.find((item) => item.type === type)
  const them = sideName(facts.side === 'w' ? 'b' : 'w')
  const simple = band === '800–1100'
  const expert = band === '1400–1600'
  const [first] = refutation
  const from = standing(facts.winBefore)
  const to = standing(facts.winAfter)
  const shift = from !== to && `You go from ${from} to ${to}.`

  const takesBack = (step: Step) =>
    played.capture !== null && !harm && step === first && step.capture?.square === played.to
  /** 对手的一步，本身就是一句完整的话 */
  const theirMove = (step: Step): string => {
    if (takesBack(step))
      return simple ? `${them} takes back on ${step.to}` : `${them} takes back with ${step.san}`
    if (!simple) return `${them} plays ${expert ? numbered(step) : step.san}`
    if (step.san.startsWith('O-O')) return `${them} castles`
    const name = `${them}’s ${NAMES[step.piece]}`
    return step.capture
      ? `${name} takes your ${NAMES[step.capture.piece]} on ${step.capture.square}`
      : `${name} moves to ${step.to}`
  }
  const reply = (step: Step): string => {
    if (!simple) return expert ? numbered(step) : step.san
    if (step.san.startsWith('O-O')) return `to castle (${step.san})`
    return step.capture
      ? `to take on ${step.to} with the ${NAMES[step.piece]} (${step.san})`
      : `to move the ${NAMES[step.piece]} to ${step.to} (${step.san})`
  }
  const check = (step: Step) => (simple && step.check ? ' with check' : '')
  /** 这一步接着做到了什么：`Black plays c6 and attacks …`、`9... c6 attacks …` */
  const theirMoveThat = (step: Step, does: string): string =>
    expert && !takesBack(step)
      ? `${numbered(step)} ${does}`
      : `${theirMove(step)}${check(step)} and ${does}`

  const takeBack = (): string | false => {
    const stuck = claim('GUARD_CANNOT_TAKE')?.pieces[0]
    if (stuck) {
      const taken = harm && refutation[harm.step]
      return `Your ${where(stuck)} cannot take back${taken?.check ? ' because of the check' : ''}.`
    }
    return claim('NO_RECAPTURE') !== undefined && 'You cannot take back.'
  }

  /** 总共丢了什么、换到什么。丢了不止一个就全部列出来，不能只说换到的 */
  const price = (material: Material): Sentence => {
    if (costly(material))
      return { must: 'You get something back, but not enough.', short: 'You get too little.' }
    if (!material.exact) return false
    const { lost, won } = material
    if (lost.length > 1)
      return {
        must: `You lose ${pieceList(lost)}${won.length > 0 ? ` for ${pieceList(won)}` : ' in all'}.`,
        // 两个子前面都点过名，放不下时可以不再加总
        ...(simple && won.length === 0 && lost.length === 2 && first?.capture && { short: '' }),
      }
    return won.length > 0 && { must: `You only get ${pieceList(won)} in return.` }
  }
  /** 只丢这一个子时，换到的直接说在同一句里；后面才换到的也算在内，所以说 in all */
  const tradedFor = ({ exact, lost, won }: Material) =>
    exact && lost.length === 1 && won.length > 0
      ? ` for ${pieceList(won)}${won.length > 1 ? ' in all' : ''}`
      : ''
  const many = (piece: PieceSymbol) => twins(facts.fenBefore, piece, facts.side).length > 1
  /** 对手这一步攻击到的子，两个都说 */
  const attackedPieces = () =>
    (claim('ATTACK')?.pieces ?? []).map((piece) => `your ${where(piece)}`).join(' and ')
  /** 你吃回来以后，对手在同一格又吃掉一个 */
  const takenAgain = (index: number, material: Material): Sentence => {
    const [take, back, again] = refutation.slice(index, index + 3)
    if (!take || back?.capture?.square !== take.to || again?.capture?.square !== take.to)
      return false
    if (material.lost.length < 2 || !material.exact) return false
    const { piece } = again.capture
    const name = `${piece === material.target.piece ? 'second ' : ''}${NAMES[piece]}`
    return {
      must: simple
        ? `You take back, but ${them}’s ${NAMES[again.piece]} takes your ${name}.`
        : `You take back, but ${again.san} wins your ${name}.`,
    }
  }

  /** 第一步就吃到 */
  const lostAtOnce = (step: Step, material: Material): Sentence[] => {
    const { piece, square } = material.target
    const name = NAMES[piece]
    const guard = claim('REMOVED_GUARD')?.pieces[0]
    const others = claim('ATTACK')?.pieces.filter((item) => item.square !== square) ?? []
    const forked = claim('FORK')?.pieces
    if (
      material.lost.length > 1 &&
      forked?.[0] &&
      forked[1] &&
      forked.every((item) => others.some(({ square }) => square === item.square))
    ) {
      const both = `your ${where(forked[0])} and your ${where(forked[1])}`
      return [
        {
          must: simple
            ? `${theirMove(step)}${check(step)} and attacks ${both}.`
            : expert
              ? `${numbered(step)} forks ${both}.`
              : `${theirMove(step)}, forking ${both}.`,
        },
        guard && `Your ${guard.square} ${NAMES[guard.piece]} guarded ${square}.`,
        price(material),
        takeBack(),
      ]
    }
    const why = claim('ALREADY_THREATENED')
      ? `${them} was already threatening this before your move.`
      : guard
        ? `Your ${NAMES[guard.piece]} on ${guard.square} was protecting it.`
        : claim('OPENED_LINE')
          ? `Your move opened the line to it.`
          : claim('MOVED_INTO_CAPTURE') && `You moved it to a square ${them} attacks.`
    const also = `The ${NAMES[step.piece]} also attacks ${others.map((item) => `your ${where(item)}`).join(' and ')}.`
    // 丢的正是这一步吃到的和同时攻击到的：都点了名，不用再加总
    const listed =
      material.lost.length > 1 &&
      material.won.length === 0 &&
      pieceList([...material.lost].sort()) ===
        pieceList(
          [piece, ...others.map((item) => item.piece)].slice(0, material.lost.length).sort(),
        )
    return [
      {
        must: simple
          ? `${theirMove(step)}${check(step)}.`
          : expert
            ? `${numbered(step)} takes the ${name} on ${square}.`
            : `${theirMove(step)}, taking your ${name} on ${square}.`,
      },
      why,
      others.length > 0 && (listed ? { must: also } : also),
      takeBack(),
      takenAgain(0, material),
      listed ? false : price(material),
    ]
  }

  /** 先走一步逼迫，下一步才吃到 */
  const lostNext = (step: Step, take: Step, material: Material): Sentence[] => {
    const forked = claim('FORK')?.pieces
    const opened = claim('DISCOVERED')?.pieces
    const skewer = claim('SKEWER')?.pieces
    const attack = claim('ATTACK')?.pieces[0]
    const lead = expert ? numbered(step) : theirMove(step)
    let opening: string
    let short: string | undefined
    if (opened?.[0] && opened[1]) {
      const line = `the ${NAMES[opened[0].piece]} on ${opened[0].square}`
      const king = opened[1].piece === 'k'
      const target = king ? 'king' : where(opened[1])
      const also = attack ? ` The ${NAMES[step.piece]} also attacks ${attackedPieces()}.` : ''
      opening = simple
        ? `${lead} and clears the way for ${line} to ${king ? 'check' : 'attack'} your ${target}.${also}`
        : `${lead}${expert ? ' is' : ','} a discovered ${king ? 'check' : 'attack'}: ${line} now hits your ${target}.${also}`
      short = opening.slice(0, opening.length - also.length)
    } else if (forked?.[0] && forked[1]) {
      const both = `your ${where(forked[0])} and your ${where(forked[1])}`
      opening = simple
        ? `${lead} and attacks ${both} at once.`
        : expert
          ? `${lead} forks ${both}.`
          : `${lead}, a fork: one piece attacks ${both} at once.`
      short = simple
        ? `${lead} and attacks ${both.replace(' and your ', ' and ')}.`
        : expert
          ? opening
          : `${lead}, forking ${both}.`
    } else if (skewer?.[0] && skewer[1])
      opening = simple
        ? `${lead} and attacks your ${where(skewer[0])}, with your ${where(skewer[1])} behind it.`
        : `${lead}${expert ? ' is' : ','} a skewer: your ${where(skewer[0])} is hit first, with your ${where(skewer[1])} behind it.`
    else if (claim('PIN')) {
      const target = where(material.target)
      opening = simple
        ? `${lead}. Your ${target} is stuck in front of your king.`
        : `${theirMove(step)}. Your ${target} is pinned to your king.`
    } else if (attack) opening = `${theirMoveThat(step, `attacks ${attackedPieces()}`)}.`
    else opening = `${theirMove(step)}${check(step)}.`
    const name = NAMES[material.target.piece]
    // 丢的子可能是应着里自己走过去的，也可能不是刚被攻击的那个：说清是哪一个
    const answer = refutation[1]
    const walked = answer?.to === take.to && answer.piece === material.target.piece
    const pin = claim('PIN') !== undefined && !opened && !forked && !skewer
    const uncovered = opened?.[1]?.square === material.target.square && attack === undefined
    const which =
      pin || uncovered
        ? 'it'
        : (attack?.square === material.target.square || forked) && !many(material.target.piece)
          ? `the ${name}`
          : `your ${where(material.target)}`
    const traded = tradedFor(material)
    const lose = (which: string) =>
      walked && answer
        ? simple
          ? `If your ${plain(answer)}, ${them} ${traded ? `wins it${traded}` : 'takes it'}.`
          : many(answer.piece)
            ? `If your ${answer.from} ${name} plays ${answer.san}, ${take.san} wins it${traded}.`
            : `If you play ${answer.san}, ${take.san} wins the ${name}${traded}.`
        : simple
          ? `Next, ${them} ${traded ? 'wins' : 'takes'} ${which}${traded}.`
          : `Then ${take.san} wins ${which}${traded}.`
    const loss = lose(which)
    // 省掉「同时攻击」那句时，后面要自己说清是哪个子
    const brief = opened && attack && !uncovered ? lose(`your ${where(material.target)}`) : loss
    return [
      { must: opening, ...(short !== undefined && { short }) },
      { must: loss, short: brief.replace(' in all.', '.') },
      claim('ALREADY_THREATENED') && 'This was already possible before your move.',
      takenAgain(2, material),
      traded ? false : price(material) || takeBack(),
    ]
  }

  const attacking = (step: Step): string =>
    claim('ATTACK')
      ? `${theirMoveThat(step, `attacks ${attackedPieces()}`)}.`
      : `${theirMove(step)}${check(step)}.`

  const happened = (): Sentence[] => {
    const early = claim('ALREADY_THREATENED')
    if (claim('STALEMATE')) return [`${them} has no legal move left, so the game is a draw.`, shift]
    if (mateIn !== null && first) {
      if (mateIn === 1)
        return [
          expert ? `${numbered(first)} is checkmate.` : `${theirMove(first)}. That is checkmate.`,
          early && 'The threat was already there before your move.',
        ]
      return [
        `${theirMoveThat(first, `starts a forced checkmate in ${mateIn} moves`)}.`,
        early && 'The threat was already there before your move.',
      ]
    }
    if (habit === 'KING') {
      const opened = claim('KING_OPENED')
      const checking = opened && refutation[opened.step]
      if (opened?.pieces[0] && checking)
        return [
          `Your ${played.from[0]}-pawn no longer covers your king on ${opened.pieces[0].square}.`,
          opened.step === 0
            ? simple
              ? `${them}’s ${NAMES[checking.piece]} checks at once on ${checking.to}.`
              : `${them} checks at once with ${checking.san}.`
            : simple
              ? `${them}’s ${NAMES[checking.piece]} can soon check on ${checking.to}.`
              : `${them} can soon check with ${checking.san}.`,
          shift,
        ]
      if (first)
        return [
          `${theirMove(first)}${check(first)}.`,
          'Your king has to deal with it first.',
          shift,
        ]
    }
    if (harm && first && ['REPLY', 'THREAT', 'LOOSE', 'CONVERT'].includes(habit)) {
      if (harm.promotion)
        return [
          `${theirMove(first)}${check(first)}.`,
          harm.step === 0
            ? `The pawn becomes a ${NAMES[harm.target.piece]}.`
            : `Soon ${them}’s pawn becomes a ${NAMES[harm.target.piece]}.`,
          claim('ALREADY_THREATENED') && 'This was already possible before your move.',
          shift,
        ]
      const take = refutation[harm.step]
      const later = `A few moves later you lose ${many(harm.target.piece) ? `your ${where(harm.target)}` : `the ${NAMES[harm.target.piece]}`}${tradedFor(harm)}.`
      const lead = habit === 'CONVERT' ? [`You were ${from}.`] : []
      if (harm.step === 0) return [...lead, ...lostAtOnce(first, harm), shift]
      if (harm.step === 2 && take) return [...lead, ...lostNext(first, take, harm), shift]
      return [
        ...lead,
        { must: attacking(first) },
        ...(harm.exact && harm.lost.length > 1
          ? [
              {
                must: `Soon you have lost ${pieceList(harm.lost)}${harm.won.length > 0 ? ` for ${pieceList(harm.won)}` : ''}.`,
              },
            ]
          : [
              {
                must: later,
                short: later.replace(' in all.', '.'),
              },
              tradedFor(harm) === '' && price(harm),
            ]),
        shift,
      ]
    }
    if (habit === 'CHANCE')
      return [
        missedMateIn !== null
          ? `You had a forced checkmate here, and ${played.san} lets it go.`
          : gain?.promotion
            ? `You could turn a pawn into a ${NAMES[gain.target.piece]} here, and ${played.san} lets the chance go.`
            : claim('BEST_FORK')
              ? `You could attack two pieces at once here, and ${played.san} lets the chance go.`
              : `You could win ${gain ? prize(gain) : 'something'} here, and ${played.san} lets the chance go.`,
        shift,
      ]
    if (first && habit === 'CONVERT')
      return [
        `You were ${from}.`,
        attacking(first),
        from === to ? 'Your lead is smaller now.' : `Now you are ${to}.`,
      ]
    if (first && (habit === 'REPLY' || habit === 'THREAT'))
      return [attacking(first), early && 'This was already possible before your move.', shift]
    return [
      simple ? 'No single quick tactic here.' : 'No single tactical reason here.',
      first && `${them}’s best reply is ${reply(first)}.`,
      shift,
    ]
  }

  return {
    headline: headline(facts, band, claim),
    happened: compose(happened(), WORD_LIMITS.happened),
    better: compose(better(facts, band, claim), WORD_LIMITS.better),
    ask: habit === 'UNCLEAR' ? '' : HABITS[habit].ask,
  }
}

function headline(
  {
    played: { san },
    habit,
    harm,
    gain,
    mateIn,
    missedMateIn,
    side,
    refutation,
    fenBefore,
  }: MistakeFactsV1,
  band: Band,
  claim: (type: ClaimType) => Claim | undefined,
): string {
  const them = sideName(side === 'w' ? 'b' : 'w')
  const attack = claim('ATTACK')?.pieces[0]
  const fits = (text: string) => countWords(text) <= WORD_LIMITS.headline
  /** 有两个一样的子时带上格子 */
  const which = (item: PieceAt) =>
    twins(fenBefore, item.piece, side).length > 1 ? where(item) : NAMES[item.piece]
  if (claim('STALEMATE')) return `${san} is stalemate, so the win is gone`
  if (mateIn !== null)
    return mateIn === 1 ? `${san} allows checkmate in one move` : `${san} allows a forced checkmate`
  switch (habit) {
    case 'KING':
      return claim('KING_OPENED')
        ? `${san} opens up your king`
        : `${san} lets ${them} check your king`
    case 'CHANCE':
      if (missedMateIn !== null)
        return missedMateIn === 1
          ? `${san} misses checkmate in one move`
          : `${san} misses a forced checkmate`
      if (gain?.promotion) return `${san} misses a chance to promote`
      if (claim('BEST_FORK') && band !== '800–1100') return `${san} misses a winning fork`
      if (!gain) return `${san} misses a chance`
      if (gain.exact && gain.lost.length === 0 && gain.won.length === 1)
        return `${san} misses a free ${NAMES[gain.target.piece]}`
      {
        const text = `${san} misses a chance to win ${prize(gain)}`
        return countWords(text) <= WORD_LIMITS.headline ? text : `${san} misses a winning trade`
      }
    case 'CONVERT':
      return `${san} lets your lead slip`
    case 'UNCLEAR':
      return `There was a better move than ${san}`
  }
  if (harm?.promotion) return `${san} lets ${them} promote a pawn`
  if (harm) {
    const name = NAMES[harm.target.piece]
    if (harm.open && attack) return `${san} lets ${them} attack your ${which(attack)}`
    if (costly(harm)) return `${san} gives up ${pieceList([harm.target.piece])} for too little`
    if (!harm.exact) return `${san} loses ${pieceList([harm.target.piece])}`
    if (harm.won.length > 0) {
      const text = `${san} loses ${shortList(harm.lost)} for ${shortList(harm.won)}`
      return fits(text)
        ? text
        : `${san} gives up ${pieceList(harm.lost.slice(0, 1))} for too little`
    }
    if (harm.lost.length > 1) {
      const text = `${san} costs you ${pieceList(harm.lost)}`
      return fits(text) ? text : `${san} costs you ${shortList(harm.lost)}`
    }
    if (habit === 'THREAT') return `${san} does not save your ${which(harm.target)}`
    return `${san} costs you ${name === 'pawn' || which(harm.target) !== name ? 'a' : 'the'} ${name}`
  }
  const reply = refutation[0]
  if (habit === 'THREAT' && reply) return `${san} does not stop ${them}’s threat`
  return attack
    ? `${san} lets ${them} attack your ${which(attack)}`
    : `${san} lets ${them} check your king`
}

/** 只给一个更好的走法和一个理由；理由只取它自己一两步内做到的事 */
function better(
  facts: MistakeFactsV1,
  band: Band,
  claim: (type: ClaimType) => Claim | undefined,
): string[] {
  const { best, bestLine, harm, gain, missedMateIn, side, refutation, habit, mateIn, fenBefore } =
    facts
  const them = sideName(side === 'w' ? 'b' : 'w')
  const simple = band === '800–1100'
  const instruction = !simple
    ? `Play ${band === '1400–1600' ? numbered(best) : best.san}.`
    : best.san.startsWith('O-O')
      ? `Castle (${best.san}).`
      : best.capture
        ? `Take the ${NAMES[best.capture.piece]} on ${best.capture.square} with your ${NAMES[best.piece]} (${best.san}).`
        : `Move your ${NAMES[best.piece]} from ${best.from} to ${best.to} (${best.san}).`

  const reason = (): string => {
    if (missedMateIn !== null)
      return missedMateIn === 1
        ? 'It is checkmate.'
        : `It forces checkmate in ${missedMateIn} moves.`
    const forked = claim('BEST_FORK')?.pieces
    if (forked?.[0] && forked[1]) {
      const both = `the ${where(forked[0])} and the ${where(forked[1])}`
      return simple ? `It attacks ${both} at once.` : `It forks ${both}.`
    }
    if (gain && habit !== 'UNCLEAR') {
      const name = NAMES[gain.target.piece]
      if (gain.promotion)
        return gain.step === 0
          ? `Your pawn becomes a ${name}.`
          : `Your pawn will soon become a ${name}.`
      if (gain.step === 0) {
        if (!gain.exact) return `It wins the ${name}.`
        if (gain.lost.length > 0)
          return `It wins ${pieceList(gain.won)} for ${pieceList(gain.lost)}.`
        // 第一步只吃得到一个，后面的要接着走才有
        return gain.won.length > 1
          ? `It starts a line that wins ${pieceList(gain.won)}.`
          : `It wins ${pieceList(gain.won)} for free.`
      }
      const second = bestLine[1]
      const take = bestLine[gain.step]
      if (second && take?.capture?.square === gain.target.square) {
        // 对方有两个一样的子时带上格子；刚走过来的就是它，用 it
        const twin = twins(take.before, gain.target.piece, second.color).length > 1
        const moved = gain.step === 2 && second.to === gain.target.square
        const prey = !twin ? `the ${name}` : moved ? 'it' : `the ${where(gain.target)}`
        if (gain.step > 2)
          return simple
            ? `A few moves later you win ${prey}.`
            : `A few moves later, ${take.san} wins ${prey}.`
        return simple && !second.san.startsWith('O-O')
          ? `If ${them}’s ${plain(second)}, you win ${prey}${cost(gain)} next.`
          : `If ${them} answers ${second.san}, ${take.san} wins ${prey}${cost(gain)}.`
      }
      return `A few moves later you win the ${name}.`
    }
    // 讲王的安全时不提没说过的丢子
    const told = habit === 'KING' || habit === 'CHANCE' || harm?.promotion ? null : harm
    const attacker = claim('BEST_TAKES_ATTACKER')?.pieces[0]
    if (attacker) return `It removes the ${NAMES[attacker.piece]} that causes the trouble.`
    const saved = claim('BEST_SAVES')?.pieces[0]
    if (saved && told) return `It moves the ${NAMES[saved.piece]} out of danger.`
    const guarded = claim('BEST_GUARDS')?.pieces[0]
    if (guarded && told) return `It protects your ${where(guarded)}.`
    const [reply] = refutation
    if (claim('BEST_STOPS') && reply && (told || mateIn !== null || claim('ATTACK') || reply.check))
      return simple
        ? `That stops ${them}’s ${NAMES[reply.piece]} from ${reply.capture ? 'taking on' : 'going to'} ${reply.to}.`
        : `That stops ${reply.san}.`
    if (told && claim('BEST_KEEPS')) {
      const name = NAMES[told.target.piece]
      const all = twins(fenBefore, told.target.piece, side)
      if (all.length === 1) return `That way you keep your ${name}.`
      return all.length === 2 && all.every((square) => whereAfter(bestLine, square) !== null)
        ? `That way you keep both ${name}s.`
        : `That way you keep your ${name} on ${told.origin}.`
    }
    if (mateIn !== null) return 'It avoids the forced checkmate.'
    if (claim('BEST_CASTLES')) return 'It moves your king out of the center.'
    if (claim('BEST_CHECKS')) return `It gives check, so ${them} must answer that first.`
    if (habit === 'KING' && claim('BEST_KEEPS_PAWN'))
      return `It keeps your pawn on the ${facts.played.from[0]}-file, in front of your king.`
    return keeps(facts.winBefore, facts.played.san)
  }
  return [instruction, reason()]
}

type Count = Partial<Record<PieceSymbol, number>>
const countOf = (pieces: readonly PieceSymbol[]): Count => {
  const count: Count = {}
  for (const piece of pieces) count[piece] = (count[piece] ?? 0) + 1
  return count
}
const equal = (a: Count, b: Count) =>
  (Object.keys(NAMES) as PieceSymbol[]).every((piece) => (a[piece] ?? 0) === (b[piece] ?? 0))

/** 把 `a rook and two pawns`、`your rook on e1` 读回每种子几个；没有提到子返回 null */
function readList(text: string): Count | null {
  const count: Count = {}
  for (const [, number, name] of text.matchAll(
    /(?:\b(two|three|four|five|six|seven|eight) )?\b(?:second )?(pawn|knight|bishop|rook|queen)s?\b/g,
  )) {
    const piece = (Object.keys(NAMES) as PieceSymbol[]).find((key) => NAMES[key] === name)
    if (piece) count[piece] = (count[piece] ?? 0) + (number ? COUNTS.indexOf(number) : 1)
  }
  return Object.keys(count).length > 0 ? count : null
}

/**
 * 标题与正文说的得失，都读回成「每种子几个」，和同一本交换账逐项比：种类、数量、换到什么都要一样。
 * 账目没核对清楚（不 exact）时只许提主要的那个子。
 */
export function lossProblems(
  { harm, gain }: MistakeFactsV1,
  { headline, happened }: Card,
): string[] {
  const problems: string[] = []
  const stated = (text: string, where: string) => {
    const pattern = /\b(?:loses|costs you|[Yy]ou lose|[Yy]ou have lost) ([^.]+)/g
    for (const [phrase, rest = ''] of text.matchAll(pattern)) {
      const [out = '', back] = rest.split(' for ')
      const lost = readList(out)
      if (!lost) continue
      if (!harm) problems.push(`没有丢子的证据：${phrase}`)
      else if (!harm.exact) {
        if (harm.open || !equal(lost, countOf([harm.target.piece])))
          problems.push(`${where}说丢的子和账目对不上：${phrase}`)
      } else {
        if (!equal(lost, countOf(harm.lost)))
          problems.push(`${where}说丢的子和账目对不上：${phrase}`)
        const won = back === undefined ? null : readList(back)
        if (won ? !equal(won, countOf(harm.won)) : where === '标题' && harm.won.length > 0)
          problems.push(`${where}说换到的子和账目对不上：${phrase}`)
      }
    }
  }
  stated(headline, '标题')
  stated(happened, '正文')
  const [, wanted, paid] =
    /misses a (?:chance to win|free) (.+?)(?: for (.+))?$/.exec(headline) ?? []
  const prized = wanted === undefined ? null : readList(wanted)
  if (prized && !gain) problems.push('没有能得子的证据')
  if (prized && gain) {
    const won = gain.exact && gain.won.length > 0 ? gain.won : [gain.target.piece]
    const back = paid === undefined ? {} : (readList(paid) ?? {})
    if (!equal(prized, countOf(won)) || !equal(back, countOf(gain.exact ? gain.lost : [])))
      problems.push(`标题说能得的子和账目对不上：${headline}`)
  }
  if (!harm?.exact) return problems
  const { lost, won } = harm
  if (lost.length > 1 && /only get/.test(happened))
    problems.push('丢了不止一个子，却只说换到了什么')
  if (!/ (?:loses|costs you) /.test(headline)) return problems
  const named = new Set(
    [...happened.matchAll(/(?:your|the) (\w+ on [a-h][1-8])/g)].map(([, piece]) => piece ?? ''),
  )
  const listed =
    happened.includes(pieceList(lost)) ||
    [...new Set(lost)].every((piece) => {
      const count = lost.filter((item) => item === piece).length
      return (
        [...named].filter((phrase) => phrase.startsWith(`${NAMES[piece]} `)).length >= count ||
        (count === 1 && happened.includes(NAMES[piece]))
      )
    })
  if (!listed) problems.push('标题说丢了的子，正文没有交代全')
  // 一换一时标题已经说全；多换时正文也要写清总共换到什么
  if (
    won.length > 0 &&
    lost.length + won.length > 2 &&
    / for /.test(headline) &&
    !happened.includes(pieceList(won))
  )
    problems.push('标题说换到的子，正文没有交代')
  return problems
}

import { Chess } from 'chess.js'
import {
  type AnalysisEngine,
  BUDGET,
  isMistake,
  MISTAKE_LOSS,
  type RefinedMove,
  type Search,
  winChance,
} from '../analysis/analyze.ts'
import type { Band } from '../game/bands.ts'
import type { ParsedGame } from '../game/pgn.ts'
import { HABITS } from '../habits.ts'
import { type Card, explain } from './card.ts'
import { CURATED } from './curated.ts'
import { type MistakeFactsV1, mistakeFacts } from './facts.ts'
import { replay, type Step } from './material.ts'
import { cardProblems } from './verify.ts'

/** 一盘最多讲几步，从代价最大的开始 */
export const MAX_LESSONS = 8

export interface Lesson {
  readonly refined: RefinedMove
  readonly facts: MistakeFactsV1
}

const known = new WeakMap<RefinedMove, Lesson | null>()

/** 事实只算一次：切换分段、翻看着法时不重算 */
export function lessonOf(game: ParsedGame, refined: RefinedMove): Lesson | null {
  const cached = known.get(refined)
  if (cached !== undefined) return cached
  const facts = mistakeFacts(game, refined)
  const lesson = facts && { refined, facts }
  known.set(refined, lesson)
  return lesson
}

export type CardSource = 'curated' | 'rules'

/** 示例里有精校讲解就用它，否则用规则讲解；两种都过同一套出口核对 */
export function cardOf(facts: MistakeFactsV1, band: Band): { card: Card; source: CardSource } {
  const curated = CURATED[facts.id]
  if (curated && curated.best === facts.best.san && facts.habit !== 'UNCLEAR') {
    const card: Card = {
      headline: curated.headline,
      happened: curated.happened[band],
      better: curated.better[band],
      ask: HABITS[facts.habit].ask,
    }
    if (cardProblems(facts, card).length === 0) return { card, source: 'curated' }
  }
  const card = explain(facts, band)
  if (cardProblems(facts, card).length === 0) return { card, source: 'rules' }
  // 核对不过就只留走法本身，不展示有疑问的句子
  return {
    card: {
      headline: `There was a better move than ${facts.played.san}`,
      happened: 'No single tactical reason here.',
      better: `Play ${facts.best.san}.`,
      ask: '',
    },
    source: 'rules',
  }
}

/** 棋盘演示：有惩罚就从实战之后演对手的出手，否则从失误前演更好的走法。文字列出的得失都要演到 */
export function demoOf({
  habit,
  harm,
  gain,
  mateIn,
  refutation,
  bestLine,
  claims,
}: MistakeFactsV1): {
  kind: 'threat' | 'best'
  steps: readonly Step[]
} {
  const punished =
    habit !== 'CHANCE' && habit !== 'UNCLEAR' && (habit !== 'CONVERT' || harm !== null)
  if (!punished || refutation.length === 0) {
    if (habit === 'CHANCE' && gain?.line) return { kind: 'best', steps: gain.line }
    const until = habit === 'CHANCE' && gain?.exact ? Math.max(2, gain.through) : 2
    return { kind: 'best', steps: bestLine.slice(0, until + 1) }
  }
  // 讲的交换在另一种应法里，就演那一条，不演引擎的线
  if (mateIn === null && habit !== 'KING' && harm?.line) return { kind: 'threat', steps: harm.line }
  const check = claims.find(({ type }) => type === 'KING_OPENED')?.step ?? 0
  // 文字里提到的那一步一定要演到
  const traded = habit !== 'KING' && harm?.exact ? harm.through : 0
  const until = Math.max(2, harm?.step ?? 0, traded, check, mateIn === null ? 0 : mateIn * 2 - 2)
  return { kind: 'threat', steps: refutation.slice(0, until + 1) }
}

export type Verdict =
  | { readonly kind: 'best' | 'good'; readonly step: Step }
  | { readonly kind: 'wrong'; readonly step: Step; readonly reply: Step | null }

/** 离「好棋」的线这么近时，换更大的算力再比一次 */
const NEAR = 3
const nearLine = (loss: number) => Math.abs(loss - MISTAKE_LOSS) <= NEAR

/**
 * 用户在失误前的局面走了一步：是推荐的、同样好的，还是会被惩罚的。不合法时返回 null。
 * 实战那一步也不例外。与选题用同一把尺：和推荐走法放在同一轮、同一深度里比，差 5 个百分点以内都算对。
 */
export async function judgeTry(
  { refined, facts }: Lesson,
  uci: string,
  engine: AnalysisEngine,
  signal: AbortSignal,
): Promise<Verdict | null> {
  const [step] = replay(facts.fenBefore, [uci])
  if (!step) return null
  const { best, second } = refined
  if (step.uci === facts.best.uci) return { kind: 'best', step }
  const judged = (loss: number, reply: Step | null): Verdict =>
    isMistake(loss) ? { kind: 'wrong', step, reply } : { kind: 'good', step }
  if (step.mate) return { kind: 'good', step }
  const over = new Chess(step.after)
  if (over.isStalemate() || over.isInsufficientMaterial()) return judged(best.win - 50, null)

  const compare = async (search: Search) => {
    const { lines } = await engine.evaluate({
      ...search,
      fen: facts.fenBefore,
      only: [facts.best.uci, step.uci],
      choices: 2,
      fresh: true,
      signal,
    })
    const [top, tried] = [facts.best, step].map((move) =>
      lines.find(({ moves }) => moves[0] === move.uci),
    )
    if (!top || !tried) throw new Error('The engine gave no answer')
    return {
      loss: winChance(top.score) - winChance(tried.score),
      reply: replay(facts.fenBefore, tried.moves.slice(0, 2))[1] ?? null,
    }
  }
  let { loss, reply } = await compare(BUDGET.report.confirm)
  // 选题时算失误的（实战那一步，或第二好的都算失误），这次却比出来够好：
  // 两次搜索说法不一，也用更大的算力再比
  const replayed = step.uci === facts.played.uci
  const before = replayed ? refined.loss : second ? best.win - second.win : 0
  const surprising = isMistake(before) && !isMistake(loss)
  if (nearLine(loss) || surprising) ({ loss, reply } = await compare(BUDGET.report.recheck))
  // 对错只看最后这一轮比出来的分差，不拿选题时另一次搜索的排名去改它；
  // 又走实战那一步且仍算错时，应着用讲解里的那一手，前后说法一致
  return judged(loss, (replayed && facts.refutation[0]) || reply)
}

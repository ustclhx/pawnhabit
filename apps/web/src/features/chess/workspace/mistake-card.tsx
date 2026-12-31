import { Button, Collapsible, CollapsibleContent, CollapsibleTrigger } from '@pawnhabit/ui'
import type { RefinedLine } from '../analysis/analyze.ts'
import type { EngineScore } from '../engine/uci.ts'
import { cardOf, demoOf, type Lesson } from '../facts/coach.ts'
import type { MistakeFactsV1 } from '../facts/facts.ts'
import type { Band } from '../game/bands.ts'
import { clockLabel, lineLabel, stepLabel } from './format.ts'
import type { Coach, useCoach } from './use-coach.ts'

const SOURCES = {
  curated: 'Sample explanation · verified with Stockfish 19',
  rules: 'Verified with Stockfish 19',
} as const

/** 一步失误的四行短卡：后果、怎么被惩罚、更好的走法、下次先问自己什么 */
export function MistakeCard({
  lesson,
  band,
  coach,
  actions,
}: {
  lesson: Lesson
  band: Band
  coach: Coach | null
  actions: ReturnType<typeof useCoach>
}) {
  const { facts, refined } = lesson
  const { card, source } = cardOf(facts, band)
  const trying = coach?.mode === 'try'
  const solved = trying && (coach.state === 'best' || coach.state === 'good')
  return (
    <section
      data-testid="mistake-card"
      data-habit={facts.habit}
      data-source={source}
      className="grid gap-4 rounded-lg border bg-card p-4"
    >
      <h2 className="font-semibold text-heading">
        {solved && coach.step ? `You found ${stepLabel(coach.step)}` : card.headline}
      </h2>
      {trying ? (
        <Attempt coach={coach} actions={actions} ask={card.ask} />
      ) : (
        <>
          <Row title="What happened" text={card.happened}>
            <Button
              variant="outline"
              onClick={coach?.mode === 'demo' ? actions.stop : actions.demo}
            >
              {coach?.mode === 'demo'
                ? 'Stop'
                : demoOf(facts).kind === 'threat'
                  ? 'Play threat'
                  : 'Play better line'}
            </Button>
          </Row>
          <Row title="Better" text={card.better}>
            <Button variant="outline" onClick={actions.retry}>
              Try this move
            </Button>
          </Row>
          {card.ask && <Row title="Next time, ask" text={card.ask} strong />}
          <Scene facts={facts} />
          <EngineLines
            fen={facts.fenBefore}
            best={refined.best}
            second={refined.second}
            played={refined.played}
          />
        </>
      )}
      <p className="text-caption text-muted-foreground">{SOURCES[source]}</p>
    </section>
  )
}

function Row({
  title,
  text,
  strong = false,
  children,
}: {
  title: string
  text: string
  strong?: boolean
  children?: React.ReactNode
}) {
  return (
    <div className="grid justify-items-start gap-2">
      <h3 className="text-caption text-muted-foreground">{title}</h3>
      <p className={strong ? 'font-medium text-body' : 'text-body'}>{text}</p>
      {children}
    </div>
  )
}

/** 重走这一步：不显示答案，只给固定问句当提示 */
function Attempt({
  coach,
  actions,
  ask,
}: {
  coach: Extract<Coach, { mode: 'try' }>
  actions: ReturnType<typeof useCoach>
  ask: string
}) {
  const { state, answer, step } = coach
  const solved = state === 'best' || state === 'good'
  return (
    <div className="grid justify-items-start gap-3">
      <p aria-live="polite" data-testid="try-status" data-state={state} className="text-body">
        {state === 'waiting' && 'Play a better move on the board.'}
        {state === 'checking' && 'Checking your move…'}
        {state === 'best' && `Yes. ${step?.san} is the best move here.`}
        {state === 'good' && `Good. ${step?.san} works just as well.`}
        {state === 'wrong' &&
          (answer?.reply
            ? `After ${answer.move.san}, your opponent plays ${answer.reply.san}. Try another move.`
            : `${answer?.move.san} does not solve the problem. Try another move.`)}
        {state === 'failed' && 'We could not check that move. Try it again.'}
      </p>
      {!solved && ask && <p className="font-medium text-body">{ask}</p>}
      <Button variant="outline" onClick={actions.stop}>
        Back to the explanation
      </Button>
    </div>
  )
}

/** 发生在什么时候：开局、时间紧张。只作附注 */
function Scene({ facts: { contexts, clock } }: { facts: MistakeFactsV1 }) {
  const notes = [
    contexts.includes('opening') && 'This was in the first 10 moves.',
    contexts.includes('time') &&
      clock &&
      `You played it in ${Math.round(clock.spent)} sec, with ${clockLabel(clock.left)} left.`,
  ].filter(Boolean)
  return notes.length > 0 ? (
    <p className="text-caption text-muted-foreground">{notes.join(' ')}</p>
  ) : null
}

/** 引擎原始数字只在这里出现，默认收起 */
function EngineLines({
  fen,
  best,
  second,
  played,
}: {
  fen: string
  best: RefinedLine
  second: RefinedLine | null
  played: RefinedLine
}) {
  const rows = [
    { name: 'Best', line: best },
    ...(second ? [{ name: 'Second best', line: second }] : []),
    { name: 'Your move', line: played },
  ]
  return (
    <Collapsible>
      <CollapsibleTrigger className="inline-flex cursor-pointer items-center text-caption underline underline-offset-4 pointer-coarse:min-h-11">
        Engine lines
      </CollapsibleTrigger>
      <CollapsibleContent>
        <dl className="grid gap-2 pt-3 text-body">
          {rows.map(({ name, line }) => (
            <div key={name}>
              <dt className="text-caption text-muted-foreground">
                {name}, {scoreLabel(line.score)}
              </dt>
              <dd>{lineLabel(fen, line.san)}</dd>
            </div>
          ))}
        </dl>
      </CollapsibleContent>
    </Collapsible>
  )
}

/** 走子方视角的引擎分数：`+1.3`、`mate in 2` */
export function scoreLabel({ kind, value }: EngineScore): string {
  if (kind === 'mate') return value > 0 ? `mate in ${value}` : `mated in ${-value}`
  return `${value > 0 ? '+' : ''}${(value / 100).toFixed(1)}`
}

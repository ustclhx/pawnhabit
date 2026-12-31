import { Button } from '@pawnhabit/ui'
import { ProgressBar } from '@pawnhabit/ui/project'
import { Chess } from 'chess.js'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { isMistake } from '../analysis/analyze.ts'
import InteractiveBoard from '../board/interactive-board.tsx'
import { cardOf, demoOf, type Lesson, lessonOf, MAX_LESSONS } from '../facts/coach.ts'
import { BANDS, type Band, bandFor } from '../game/bands.ts'
import type { GameMove, ParsedGame, Side } from '../game/pgn.ts'
import { PLATFORM_NAMES } from '../import/games.ts'
import { clockLabel, lineLabel, moveLabel, positionStatus } from './format.ts'
import { MistakeCard } from './mistake-card.tsx'
import type { OpenGame, useAnalysis } from './use-analysis.ts'
import { useCoach } from './use-coach.ts'
import { WinChart } from './win-chart.tsx'

interface Trial {
  readonly fen: string
  readonly san: readonly string[]
  readonly last: readonly [string, string]
}

/** 一盘棋的复盘：棋盘、胜率曲线、计算进度与代价最大的几步 */
export function GameView({
  open: { game, saved, status },
  startPly,
  analysis,
  choosing,
  onChoose,
  onClear,
}: {
  open: OpenGame
  /** 从 30 局报告或练习点进来时直接翻到这一步 */
  startPly: number | undefined
  analysis: ReturnType<typeof useAnalysis>
  choosing: boolean
  onChoose: () => void
  onClear: () => void
}) {
  const [ply, setPly] = useState(Math.min(startPly ?? 0, game.moves.length))
  /** 用户在当前局面上自己试的走法 */
  const [trial, setTrial] = useState<Trial | null>(null)
  const { progress, side } = saved
  const move = game.moves[ply - 1]
  const mistakes = useMemo(
    () =>
      Object.values(progress.refined)
        .filter((item) => isMistake(item.loss) && game.moves[item.ply - 1]?.side === side)
        .sort((a, b) => b.loss - a.loss)
        .flatMap((item) => lessonOf(game, item) ?? []),
    [game, progress.refined, side],
  )
  const lessons = mistakes.slice(0, MAX_LESSONS)
  const lesson = mistakes.find(({ refined }) => refined.ply === ply) ?? null
  const actions = useCoach(lesson)
  const { coach } = actions
  const board = useRef<HTMLDivElement>(null)

  const go = (next: number) => {
    setTrial(null)
    actions.stop()
    setPly(Math.min(game.moves.length, Math.max(0, next)))
  }
  // 手机上列表和短卡都在棋盘下面：点了要能看到棋盘
  const reveal = () => board.current?.scrollIntoView({ block: 'nearest' })
  const show = (next: number) => {
    go(next)
    reveal()
  }
  // 算完时用户还没翻动：直接打开代价最大、且说得清原因的一步
  const clearest = lessons.find(({ facts }) => facts.habit !== 'UNCLEAR') ?? lessons[0]
  const top = status === 'done' ? clearest?.refined.ply : undefined
  const settled = useRef(startPly !== undefined)
  useEffect(() => {
    if (top === undefined || settled.current) return
    settled.current = true
    setPly((now) => (now === 0 ? top : now))
  }, [top])

  const fen = coach?.fen ?? trial?.fen ?? move?.after ?? game.startFen
  const reply = lesson && demoOf(lesson.facts).kind === 'threat' ? lesson.facts.refutation[0] : null
  const last = coach
    ? coach.step && ([coach.step.from, coach.step.to] as const)
    : (trial?.last ?? (move ? ([move.from, move.to] as const) : null))
  const onMove = (from: string, to: string, promotion = '') => {
    if (coach) return actions.play(from, to, promotion)
    const next = game.moves[ply]
    // 与实战相同就沿着对局往下走
    if (!trial && next?.uci === `${from}${to}${promotion}`) {
      go(ply + 1)
      return true
    }
    const chess = new Chess(fen)
    try {
      const { san } = chess.move({ from, to, ...(promotion && { promotion }) })
      setTrial({ fen: chess.fen(), san: [...(trial?.san ?? []), san], last: [from, to] })
      return true
    } catch {
      return false
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3 md:gap-6">
      <GameTitle game={game} />
      {/* 手机上放到最后：首屏留给棋盘 */}
      <div className="order-last flex w-full flex-wrap gap-2 md:order-none md:w-auto">
        <Button variant="outline" onClick={onChoose}>
          {choosing ? 'Cancel' : 'Open another game'}
        </Button>
        <Button variant="ghost" onClick={onClear}>
          Clear all saved games and report
        </Button>
      </div>
      <div className="grid w-full items-start gap-6 lg:grid-cols-2">
        <div ref={board} className="grid w-full min-w-0 max-w-xl gap-3">
          <div role="status" className="text-body">
            <p className="font-medium">
              {coach
                ? coach.mode === 'demo'
                  ? (coach.step?.san ?? 'Watch the board')
                  : 'Your turn'
                : trial
                  ? `Your line: ${lineLabel(move?.after ?? game.startFen, trial.san)}`
                  : move
                    ? moveLabel(move)
                    : 'Starting position'}
              {!coach && !trial && move && <MoveClock move={move} />}
            </p>
            <p className="text-muted-foreground">{positionStatus(fen)}</p>
          </div>
          <InteractiveBoard
            fen={fen}
            side={side}
            onMove={onMove}
            highlight={last ?? []}
            arrow={!coach && !trial && reply ? [reply.from, reply.to] : null}
          />
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={ply === 0} onClick={() => go(0)}>
              Start
            </Button>
            <Button variant="outline" disabled={ply === 0} onClick={() => go(ply - 1)}>
              Previous
            </Button>
            <Button
              variant="outline"
              disabled={ply === game.moves.length}
              onClick={() => go(ply + 1)}
            >
              Next
            </Button>
            <Button
              variant="outline"
              disabled={ply === game.moves.length}
              onClick={() => go(game.moves.length)}
            >
              End
            </Button>
          </div>
          {trial && (
            <div>
              <Button variant="outline" onClick={() => setTrial(null)}>
                Back to the game
              </Button>
            </div>
          )}
        </div>
        <div className="grid min-w-0 gap-6">
          {lesson && !trial && (
            <MistakeCard
              lesson={lesson}
              band={saved.band}
              coach={coach}
              actions={{
                ...actions,
                demo: () => {
                  actions.demo()
                  reveal()
                },
                retry: () => {
                  actions.retry()
                  reveal()
                },
              }}
            />
          )}
          <WinChart
            sweep={progress.sweep}
            plies={game.moves.length}
            ply={ply}
            marks={lessons.map(({ refined }) => refined.ply)}
            running={status === 'running'}
            onSelect={go}
          />
          <Progress open={{ game, saved, status }} analysis={analysis} />
          <Choice label="You played">
            {(['white', 'black'] as const).map((value: Side) => (
              <Button
                key={value}
                variant={side === value ? 'default' : 'outline'}
                aria-pressed={side === value}
                onClick={() => {
                  go(0)
                  settled.current = false
                  analysis.setSide(value, bandFor(game[value].rating))
                }}
              >
                {value === 'white' ? 'White' : 'Black'}
              </Button>
            ))}
          </Choice>
          <Choice label="Explanation level">
            {BANDS.map((band) => (
              <Button
                key={band}
                variant={saved.band === band ? 'default' : 'outline'}
                aria-pressed={saved.band === band}
                onClick={() => analysis.setBand(band)}
              >
                {band}
              </Button>
            ))}
          </Choice>
          <Mistakes
            game={game}
            lessons={lessons}
            band={saved.band}
            done={status === 'done'}
            ply={ply}
            onSelect={show}
          />
        </div>
      </div>
    </div>
  )
}

function GameTitle({ game }: { game: ParsedGame }) {
  const name = ({ name, rating }: ParsedGame['white']) => (rating ? `${name} (${rating})` : name)
  return (
    <div className="grid w-full min-w-0 md:w-auto md:flex-1 md:gap-1">
      <h2 className="break-words font-semibold text-title md:text-heading">
        {name(game.white)} vs {name(game.black)}
      </h2>
      <p className="text-caption text-muted-foreground md:text-body">
        {[game.result === '*' ? null : game.result, game.date].filter(Boolean).join(', ')}
        {game.platform && (
          <>
            {', '}
            {game.url ? (
              <a href={game.url} className="underline underline-offset-4">
                {PLATFORM_NAMES[game.platform]}
              </a>
            ) : (
              PLATFORM_NAMES[game.platform]
            )}
          </>
        )}
      </p>
    </div>
  )
}

function MoveClock({ move: { clock, spent } }: { move: GameMove }) {
  if (clock === null) return null
  return (
    <span className="font-normal text-muted-foreground">
      {' · '}
      {spent !== null && `${spent < 10 ? spent : Math.round(spent)}s spent, `}
      {clockLabel(clock)} left
    </span>
  )
}

function Choice({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 font-medium text-body">{label}</legend>
      <div className="flex flex-wrap gap-2">{children}</div>
    </fieldset>
  )
}

function Progress({
  open: { game, saved, status },
  analysis,
}: {
  open: OpenGame
  analysis: ReturnType<typeof useAnalysis>
}) {
  const { sweep, refined, sweepMs, refineMs } = saved.progress
  const total = game.moves.length + 1
  const sweeping = sweep.length < total
  const refinedCount = Object.keys(refined).length
  const step = sweeping
    ? `Step 1 of 2: checking position ${Math.min(sweep.length + 1, total)} of ${total}`
    : 'Step 2 of 2: taking a closer look at the key moves'
  return (
    <div className="grid gap-3">
      <p
        aria-live="polite"
        data-testid="analysis-status"
        data-status={status}
        data-swept={sweep.length}
        data-refined={refinedCount}
        data-sweep-ms={Math.round(sweepMs)}
        data-refine-ms={Math.round(refineMs)}
        className="text-body"
      >
        {status === 'running' && `${step}…`}
        {status === 'paused' && 'Paused while this page is in the background.'}
        {status === 'stopped' && 'Paused. Your progress is saved on this device.'}
        {status === 'failed' && 'The analysis stopped unexpectedly. Your progress is saved.'}
        {status === 'done' && saved.prepared && 'This sample was analyzed in advance.'}
        {status === 'done' &&
          !saved.prepared &&
          `Analysis finished in ${((sweepMs + refineMs) / 1000).toFixed(1)} seconds on this device.`}
      </p>
      {status === 'running' && (
        <ProgressBar label="Analysis progress" max={total} value={sweep.length} />
      )}
      {status !== 'done' && (
        <div>
          {status === 'running' ? (
            <Button variant="outline" onClick={analysis.stop}>
              Pause
            </Button>
          ) : (
            <Button onClick={analysis.resume}>
              {status === 'failed' ? 'Try again' : 'Resume'}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

function Mistakes({
  game,
  lessons,
  band,
  done,
  ply,
  onSelect,
}: {
  game: ParsedGame
  lessons: readonly Lesson[]
  band: Band
  done: boolean
  ply: number
  onSelect: (ply: number) => void
}) {
  if (lessons.length === 0 && !done) return null
  return (
    <section className="grid gap-3">
      <h2 className="font-semibold text-heading">Moves that cost you the most</h2>
      {lessons.length === 0 && <p className="text-body">No costly moves found for your side.</p>}
      <ol className="grid gap-2">
        {lessons.map(({ refined, facts }) => {
          const move = game.moves[refined.ply - 1]
          if (!move) return null
          const selected = ply === refined.ply
          return (
            <li key={refined.ply}>
              <button
                type="button"
                aria-current={selected}
                onClick={() => onSelect(refined.ply)}
                className="grid w-full cursor-pointer rounded-lg border bg-card p-3 text-left text-body hover:bg-muted aria-current:border-foreground"
              >
                <span className="text-caption text-muted-foreground">{moveLabel(move)}</span>
                <span className="font-medium">{cardOf(facts, band).card.headline}</span>
              </button>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

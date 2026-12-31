import { Button } from '@pawnhabit/ui'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import InteractiveBoard from '../board/interactive-board.tsx'
import { cardOf, type Lesson } from '../facts/coach.ts'
import { bandFor } from '../game/bands.ts'
import type { ParsedGame } from '../game/pgn.ts'
import { HABITS } from '../habits.ts'
import type { ReportGame } from '../report/games.ts'
import { moveLabel, stepLabel } from '../workspace/format.ts'
import { useCoach } from '../workspace/use-coach.ts'
import type { Solved } from './practice-workspace.tsx'

/** 一道原局错题：走出更好的一步。走错先演对手怎么惩罚，再退回来重试 */
export function Puzzle({
  entry,
  game,
  lesson,
  number,
  total,
  onSolved,
  onNext,
}: {
  entry: ReportGame
  game: ParsedGame
  lesson: Lesson
  number: number
  total: number
  onSolved: (how: Solved) => void
  onNext: () => void
}) {
  const { facts, refined } = lesson
  const { coach, retry, play } = useCoach(lesson)
  const [hints, setHints] = useState(0)
  const missed = useRef(false)
  // 打开就能走
  useEffect(retry, [retry])

  const state = coach?.mode === 'try' ? coach.state : 'waiting'
  const answer = coach?.mode === 'try' ? coach.answer : null
  const solved = state === 'best' || state === 'good'
  if (state === 'wrong') missed.current = true
  const report = useRef(onSolved)
  report.current = onSolved
  useEffect(() => {
    if (solved) report.current(hints > 0 || missed.current ? 'helped' : 'clean')
  }, [solved, hints])

  const played = game.moves[refined.ply - 1]
  const before = game.moves[refined.ply - 2]
  const step = coach?.step
  const highlight = step
    ? [step.from, step.to]
    : hints > 1
      ? [facts.best.from]
      : before
        ? [before.from, before.to]
        : []
  const { card } = cardOf(facts, bandFor(entry.rating))
  const mover = facts.side === 'w' ? 'White' : 'Black'
  return (
    <section
      data-testid="puzzle"
      data-state={state}
      data-id={facts.id}
      className="grid items-start gap-6 lg:grid-cols-2"
    >
      <div className="grid w-full min-w-0 max-w-xl gap-2">
        <p className="text-caption text-muted-foreground">
          Puzzle {number} of {total}, from a game against {entry.opponent}
        </p>
        <h3 className="font-semibold text-title md:text-heading">
          {solved && step ? (
            `You found ${stepLabel(step)}`
          ) : (
            <>
              {mover} to move. Find a better move than{' '}
              <span className="whitespace-nowrap">
                {played ? moveLabel(played) : facts.played.san}.
              </span>
            </>
          )}
        </h3>
        <InteractiveBoard
          fen={coach?.fen ?? facts.fenBefore}
          side={entry.side}
          onMove={play}
          highlight={highlight}
        />
      </div>
      <div className="grid gap-4 rounded-lg border bg-card p-4 md:p-6">
        <p aria-live="polite" data-testid="puzzle-status" className="text-body">
          {state === 'waiting' && 'Play your move on the board.'}
          {state === 'checking' && 'Checking your move…'}
          {state === 'best' && `Yes. ${step?.san} is the best move here.`}
          {state === 'good' && `Good. ${step?.san} works just as well as ${facts.best.san}.`}
          {state === 'wrong' &&
            (answer?.reply
              ? `After ${answer.move.san}, your opponent plays ${answer.reply.san}. Try another move.`
              : `${answer?.move.san} does not solve the problem. Try another move.`)}
          {state === 'failed' && 'We could not check that move. Try it again.'}
        </p>
        {!solved && hints > 0 && facts.habit !== 'UNCLEAR' && (
          <p data-testid="hint" className="font-medium text-body">
            {HABITS[facts.habit].ask}
          </p>
        )}
        {!solved && hints > 1 && (
          <p className="text-body">Move the piece on the highlighted square.</p>
        )}
        {solved && (
          <div className="grid gap-2 text-body">
            <p className="text-caption text-muted-foreground">Why it works</p>
            <p>{card.better}</p>
            <p className="text-caption text-muted-foreground">
              What happened after {facts.played.san} in the game
            </p>
            <p>{card.happened}</p>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {!solved && hints < 2 && (
            <Button data-testid="puzzle-hint" variant="outline" onClick={() => setHints(hints + 1)}>
              {hints === 0 ? 'Hint' : 'Show which piece'}
            </Button>
          )}
          <Button data-testid="puzzle-next" variant={solved ? 'default' : 'ghost'} onClick={onNext}>
            {solved ? (number === total ? 'Finish' : 'Next puzzle') : 'Skip'}
          </Button>
          {solved && (
            <Button asChild variant="outline">
              <Link to="/chess-review" search={{ game: entry.hash, move: refined.ply }}>
                See it in the game
              </Link>
            </Button>
          )}
        </div>
      </div>
    </section>
  )
}

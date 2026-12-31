import { Button } from '@pawnhabit/ui'
import { Link, useSearch } from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import { loadExampleReport } from '../data/samples.ts'
import { lessonOf } from '../facts/coach.ts'
import { HABITS } from '../habits.ts'
import { useWorking } from '../page-frame.tsx'
import { gameOf } from '../report/games.ts'
import { puzzlesOf } from '../report/puzzles.ts'
import { conclusion, type SavedReport } from '../report/report.ts'
import { loadReport } from '../workspace/session-store.ts'
import { Puzzle } from './puzzle.tsx'

/** 这一题算怎么过的：自己走对，还是先看了提示或走错过 */
export type Solved = 'clean' | 'helped'

export default function PracticeWorkspace() {
  const { example } = useSearch({ from: '/blunder-puzzles' })
  const [set, setSet] = useState<{ report: SavedReport; own: boolean } | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let current = true
    const load = async () => {
      const own = example ? null : await loadReport()
      const ready = own?.confirmed && puzzlesOf(own.confirmed).length > 0
      const report = ready ? own : await loadExampleReport()
      if (current) setSet({ report, own: Boolean(ready) })
    }
    load().catch(() => current && setFailed(true))
    return () => {
      current = false
    }
  }, [example])
  if (failed)
    return (
      <p className="text-body">
        We could not load the puzzles. Check your connection and reload this page.
      </p>
    )
  return set && <PuzzleSet key={set.own ? 'own' : 'example'} {...set} />
}

function PuzzleSet({ report, own }: { report: SavedReport; own: boolean }) {
  const puzzles = useMemo(
    () =>
      puzzlesOf(report.confirmed ?? []).flatMap(({ hash, refined }) => {
        const entry = report.games.find((game) => game.hash === hash)
        const game = entry && gameOf(entry)
        const lesson = game && lessonOf(game, refined)
        return entry && lesson ? [{ entry, game, lesson }] : []
      }),
    [report],
  )
  const [index, setIndex] = useState(0)
  const [solved, setSolved] = useState<Readonly<Record<number, Solved>>>({})
  /** 重做一轮时换新的一份，提示与走错记录都清掉 */
  const [round, setRound] = useState(0)
  const habit = useMemo(() => conclusion(report).verdict?.top?.habit, [report])
  const puzzle = puzzles[index]
  const results = Object.values(solved)
  useWorking(true)
  return (
    <div
      className="grid gap-3 md:gap-6"
      data-testid="puzzle-set"
      data-source={own ? 'own' : 'example'}
    >
      {habit && (
        <h2 className="font-semibold text-title md:text-heading-lg">{HABITS[habit].name}</h2>
      )}
      <nav aria-label="Puzzles" className="flex flex-wrap gap-2">
        {puzzles.map(({ lesson }, at) => (
          <Button
            key={lesson.facts.id}
            size="icon"
            variant={at === index ? 'default' : 'outline'}
            aria-current={at === index ? 'step' : undefined}
            aria-label={`Puzzle ${at + 1}${solved[at] ? ', solved' : ''}`}
            onClick={() => setIndex(at)}
          >
            {at + 1}
            {solved[at] && ' ✓'}
          </Button>
        ))}
      </nav>
      {puzzle ? (
        <Puzzle
          key={`${round}:${puzzle.lesson.facts.id}`}
          {...puzzle}
          number={index + 1}
          total={puzzles.length}
          onSolved={(how) => setSolved((known) => ({ ...known, [index]: known[index] ?? how }))}
          onNext={() => setIndex(index + 1)}
        />
      ) : (
        <section className="grid justify-items-start gap-4 rounded-lg border bg-card p-4 md:p-6">
          <h3 className="font-semibold text-heading">
            You solved {results.length} of {puzzles.length}
          </h3>
          <p className="text-body">
            {results.filter((how) => how === 'clean').length} on the first try, without hints.
          </p>
          {habit && (
            <div className="grid gap-1">
              <p className="text-caption text-muted-foreground">Next time, ask</p>
              <p className="font-medium text-title">{HABITS[habit].ask}</p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() => {
                setSolved({})
                setRound(round + 1)
                setIndex(0)
              }}
            >
              Practice again
            </Button>
            <Button asChild variant="outline">
              <Link to="/chess-weakness-report" search={own ? {} : { example: true }}>
                Back to the report
              </Link>
            </Button>
          </div>
        </section>
      )}
      <p className="text-body text-muted-foreground">
        {own ? (
          'These positions come from your own games.'
        ) : (
          <>
            Example positions from public Lichess games by {report.player}.{' '}
            <Link to="/chess-weakness-report" className="underline underline-offset-4">
              Get puzzles from your own games
            </Link>
            .
          </>
        )}
      </p>
    </div>
  )
}

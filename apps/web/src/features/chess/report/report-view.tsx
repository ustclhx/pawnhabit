import { Button } from '@pawnhabit/ui'
import { ProgressBar } from '@pawnhabit/ui/project'
import { Link } from '@tanstack/react-router'
import { type ReactNode, useMemo } from 'react'
import { StaticBoard } from '../board/static-board.tsx'
import { cardOf, lessonOf } from '../facts/coach.ts'
import { bandFor } from '../game/bands.ts'
import { HABITS } from '../habits.ts'
import { moveLabel } from '../workspace/format.ts'
import { gameOf, type Summary, summarize } from './games.ts'
import { type Confirmed, evidenceOf, puzzlesOf } from './puzzles.ts'
import { conclusion, FIRST_LOOK, type SavedReport, scanTimes } from './report.ts'
import type { useReport } from './use-report.ts'
import { type Found, type HabitTotal, MIN_GAMES, type Verdict } from './verdict.ts'

/** 精算后还站得住的对局少于这么多盘，要直说证据不多 */
const MIN_EVIDENCE = 3

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`

/** 一份 30 局报告。own 为 null 时是提前算好的示例 */
export function ReportView({
  report,
  own,
  actions,
}: {
  report: SavedReport
  own: ReturnType<typeof useReport> | null
  actions: ReactNode
}) {
  const now = useMemo(() => conclusion(report), [report])
  const summary = useMemo(() => summarize(report.games), [report.games])
  const { verdict } = now
  return (
    <div
      className="grid gap-8"
      data-testid="report"
      data-source={own ? 'own' : 'example'}
      data-stage={now.stage}
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="grid min-w-0 gap-1">
          <h2 className="break-words font-semibold text-heading md:text-heading-lg">
            {own ? `Report for ${report.player}` : `Example report: ${report.player}`}
          </h2>
          <p className="text-body text-muted-foreground">
            {own
              ? `Last ${plural(report.games.length, 'game')}.`
              : `${report.games.length} public Lichess games, analyzed in advance.`}
            {report.skipped > 0 &&
              ` ${plural(report.skipped, 'game')} left out because we could not analyze ${report.skipped === 1 ? 'it' : 'them'} or ${report.skipped === 1 ? 'it was' : 'they were'} too short.`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">{actions}</div>
      </div>
      {own?.open && <Progress report={report} scanned={now.scanned} own={own} />}
      {verdict && (
        <Conclusion
          report={report}
          verdict={verdict}
          first={now.stage === 'first'}
          example={!own}
        />
      )}
      <Numbers summary={summary} />
    </div>
  )
}

const seconds = (ms: number) => (ms / 1000).toFixed(1)

function Progress({
  report,
  scanned,
  own: { open, stop, resume },
}: {
  report: SavedReport
  scanned: number
  own: ReturnType<typeof useReport>
}) {
  const status = open?.status
  const total = report.games.length
  const times = scanTimes(report)
  return (
    <div className="grid gap-3">
      <p
        aria-live="polite"
        data-testid="report-status"
        data-status={status}
        data-scanned={scanned}
        data-first-ms={Math.round(times.first)}
        data-all-ms={Math.round(times.all)}
        className="text-body"
      >
        {status === 'running' &&
          (scanned < total
            ? `Checking game ${scanned + 1} of ${total}…`
            : 'Taking a closer look at your key moves…')}
        {status === 'paused' && 'Paused while this page is in the background.'}
        {status === 'stopped' && 'Paused. Your progress is saved on this device.'}
        {status === 'failed' && 'The analysis stopped unexpectedly. Your progress is saved.'}
        {status === 'done' &&
          (total > FIRST_LOOK
            ? `Analyzed on this device: the first ${FIRST_LOOK} games in ${seconds(times.first)} seconds, all ${total} in ${seconds(times.all)} seconds.`
            : `Analyzed on this device in ${seconds(times.all)} seconds.`)}
      </p>
      {status === 'running' && <ProgressBar label="Games checked" max={total} value={scanned} />}
      {status !== 'done' && (
        <div>
          {status === 'running' ? (
            <Button variant="outline" onClick={stop}>
              Pause
            </Button>
          ) : (
            <Button onClick={resume}>{status === 'failed' ? 'Try again' : 'Resume'}</Button>
          )}
        </div>
      )}
    </div>
  )
}

function Conclusion({
  report,
  verdict,
  first,
  example,
}: {
  report: SavedReport
  verdict: Verdict
  first: boolean
  example: boolean
}) {
  const { top, runnerUp, ranking, costliest, mistakes, unclear } = verdict
  const games = first ? FIRST_LOOK : report.games.length
  // 初判时题目还没精算
  const confirmed = first ? null : report.confirmed
  const evidence = useMemo(
    () => (top ? evidenceOf(top, confirmed) : costliest),
    [top, confirmed, costliest],
  )
  const shown = new Set(evidence.map(({ hash }) => hash)).size
  const puzzles = top && confirmed ? puzzlesOf(confirmed) : []
  return (
    <>
      <section
        data-testid="verdict"
        data-habit={top?.habit ?? 'NONE'}
        data-close={runnerUp !== null}
        className="grid gap-6 rounded-lg border bg-card p-4 md:p-6"
      >
        {first && (
          <p className="text-body text-muted-foreground">
            First look, based on the latest {FIRST_LOOK} games. This may change once all{' '}
            {report.games.length} are checked.
          </p>
        )}
        {top ? (
          <TopHabit top={top} runnerUp={runnerUp} games={games} />
        ) : (
          <div className="grid gap-2">
            <h3 className="font-semibold text-heading-lg">No clear pattern yet</h3>
            <p className="max-w-3xl text-body">
              {first
                ? `Your costliest habit so far appeared in fewer than ${MIN_GAMES} of the first ${FIRST_LOOK} games. Wait for all ${report.games.length} games to finish.`
                : `Your costliest habit appeared in fewer than ${MIN_GAMES} games, so there is not enough evidence to single one out. Your costliest moves are below.`}
            </p>
          </div>
        )}
        {ranking.length > 0 && <Ranking ranking={ranking} />}
        {unclear > 0 && (
          <p className="text-caption text-muted-foreground">
            {unclear} of {plural(mistakes, 'costly move')} had no single clear cause, so they are
            not counted here.
          </p>
        )}
      </section>
      {evidence.length > 0 && (
        <section className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h3 className="font-semibold text-heading">
              {top ? 'Games that show it' : 'Your costliest moves'}
            </h3>
            {puzzles.length > 0 && (
              <Button asChild>
                <Link to="/blunder-puzzles" search={example ? { example: true } : {}}>
                  {`Practice ${plural(puzzles.length, 'position')}`}
                </Link>
              </Button>
            )}
          </div>
          {top && confirmed && shown < MIN_EVIDENCE && (
            <p className="max-w-3xl text-body text-muted-foreground">
              Only {plural(shown, 'game')} held up when we took a closer look, so treat this habit
              as a hint for now.
            </p>
          )}
          <Evidence report={report} items={evidence} />
        </section>
      )}
    </>
  )
}

function TopHabit({
  top: { habit, worst },
  runnerUp,
  games,
}: {
  top: HabitTotal
  runnerUp: HabitTotal | null
  games: number
}) {
  const { name, ask } = HABITS[habit]
  const during = (context: Found['contexts'][number]) =>
    worst.filter(({ contexts }) => contexts.includes(context)).length
  const [opening, time] = [during('opening'), during('time')]
  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <p className="text-caption text-muted-foreground">Fix this habit first</p>
        <h3 className="font-semibold text-heading-lg">{name}</h3>
        <p className="max-w-3xl text-body">
          It cost you in {worst.length} of {games} games.
          {opening > 0 && ` ${opening} of those moves came in the first 10 moves.`}
          {time > 0 && ` ${time} came when you were short on time and moved fast.`}
        </p>
        {runnerUp && (
          <p className="max-w-3xl text-body">
            Close second: “{HABITS[runnerUp.habit].name}” cost almost as much. Fix “{name}” first.
          </p>
        )}
      </div>
      <div className="grid gap-1">
        <p className="text-caption text-muted-foreground">Next time, ask</p>
        <p className="font-medium text-title">{ask}</p>
      </div>
    </div>
  )
}

/** 各项毛病的代价，以头号为满格。条长是损失合计，不是盘数，所以数字和单位都写出来 */
function Ranking({ ranking }: { ranking: readonly HabitTotal[] }) {
  const most = ranking[0]?.cost ?? 1
  return (
    <div className="grid gap-3">
      <div className="grid gap-1">
        <h4 className="font-medium text-body">Total win chance lost</h4>
        <p className="text-caption text-muted-foreground">
          In percentage points, added up over the worst case of each habit in each game.
        </p>
      </div>
      <ul className="grid gap-3">
        {ranking.map(({ habit, cost, worst }) => (
          <li key={habit} className="grid gap-1">
            <div className="flex justify-between gap-4 text-body">
              <span>{HABITS[habit].name}</span>
              <span className="shrink-0 text-right">
                <span className="font-medium tabular-nums">{Math.round(cost)} points</span>{' '}
                <span className="text-caption text-muted-foreground">
                  in {plural(worst.length, 'game')}
                </span>
              </span>
            </div>
            <ProgressBar
              label={`${HABITS[habit].name}: ${Math.round(cost)} points of win chance lost`}
              max={most}
              value={cost}
            />
          </li>
        ))}
      </ul>
    </div>
  )
}

function Evidence({ report, items }: { report: SavedReport; items: readonly Confirmed[] }) {
  const cards = useMemo(
    () =>
      items.flatMap(({ hash, refined }) => {
        const entry = report.games.find((game) => game.hash === hash)
        const game = entry && gameOf(entry)
        const move = game?.moves[refined.ply - 1]
        const lesson = game && lessonOf(game, refined)
        return entry && move && lesson
          ? [{ entry, move, card: cardOf(lesson.facts, bandFor(entry.rating)).card }]
          : []
      }),
    [report.games, items],
  )
  return (
    <ul className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
      {cards.map(({ entry, move, card }) => (
        <li key={`${entry.hash}:${move.ply}`}>
          <Link
            to="/chess-review"
            search={{ game: entry.hash, move: move.ply }}
            data-testid="evidence"
            className="grid h-full content-start gap-3 rounded-lg border bg-card p-3 transition-colors sm:p-4 hover:bg-muted"
          >
            <StaticBoard
              fen={move.after}
              label={`Position after ${moveLabel(move)}`}
              highlight={[move.from, move.to]}
              side={entry.side}
            />
            <span className="font-medium text-body">{card.headline}</span>
            <span className="text-caption text-muted-foreground">
              {moveLabel(move)} vs {entry.opponent}
              {entry.date && <span className="block whitespace-nowrap">{entry.date}</span>}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** 不用引擎的数字，对局一读完就能看 */
function Numbers({ summary: { all, white, black, openings, clock } }: { summary: Summary }) {
  const rows = [
    { name: 'All games', ...all },
    { name: 'As White', ...white },
    { name: 'As Black', ...black },
  ]
  return (
    <section className="grid gap-4" data-testid="numbers">
      <h3 className="font-semibold text-heading">Results, openings, and time</h3>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Results caption="Results by color" rows={rows} />
        {openings.length > 0 && <Results caption="Most played openings" rows={openings} />}
      </div>
      <p className="text-body">
        {clock
          ? clock.rushed === 0
            ? `No time-trouble rushes across these ${clock.games} timed games.`
            : `You rushed while low on time in ${clock.rushed} of ${plural(clock.games, 'timed game')}.`
          : 'These games have no clock times, so we cannot check time trouble.'}
      </p>
    </section>
  )
}

function Results({
  caption,
  rows,
}: {
  caption: string
  rows: readonly {
    readonly name: string
    readonly games: number
    readonly win: number
    readonly draw: number
    readonly loss: number
  }[]
}) {
  return (
    <table className="w-full text-left text-body">
      <caption className="pb-2 text-left font-medium">{caption}</caption>
      <thead>
        <tr className="border-b text-caption text-muted-foreground">
          <th scope="col" className="py-2 font-normal">
            <span className="sr-only">Name</span>
          </th>
          {['Games', 'Won', 'Drawn', 'Lost'].map((name) => (
            <th key={name} scope="col" className="w-14 py-2 text-right font-normal">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(({ name, games, win, draw, loss }) => (
          <tr key={name} className="border-b last:border-b-0">
            <th scope="row" className="py-2 font-normal">
              {name}
            </th>
            {[games, win, draw, loss].map((value, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 四列的位置固定
              <td key={index} className="py-2 text-right tabular-nums">
                {value}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

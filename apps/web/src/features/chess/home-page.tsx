import { useNavigate } from '@tanstack/react-router'
import { MarketingShell } from '../marketing/marketing-shell.tsx'
import { Example, HomeSection } from './example.tsx'
import { HabitList } from './habit-list.tsx'
import { GameImport, SampleGames } from './import/game-import.tsx'
import { handOver } from './import/handoff.ts'
import { PlanTable } from './plan-table.tsx'

export function HomePage() {
  const navigate = useNavigate()
  return (
    <MarketingShell>
      <div className="mx-auto grid max-w-6xl gap-16 px-4 py-8 md:px-8 md:py-16">
        <section className="grid items-start gap-8 lg:grid-cols-2 lg:gap-12">
          <div className="grid gap-4">
            <h1 className="font-bold text-hero tracking-tight">Free Chess Analyzer</h1>
            <p className="text-title">
              Analyze finished Chess.com and Lichess games in your browser with Stockfish 19 and get
              plain-English mistake cards for players rated 800–1600, free and with no signup.
            </p>
          </div>
          <GameImport
            onRequest={(request) => {
              handOver(request)
              void navigate({ to: '/chess-review' })
            }}
          >
            <SampleGames />
          </GameImport>
        </section>
        <Example />
        <HomeSection title="Six questions before you move">
          <HabitList />
        </HomeSection>
        <HomeSection title="How the analysis works">
          <ul className="grid max-w-3xl list-disc gap-2 pl-6 text-body">
            <li>
              Stockfish 19 runs inside your browser, so your game is not uploaded for analysis.
            </li>
            <li>Each move is checked against the rules of chess before it is shown.</li>
            <li>
              Analysis is for finished games only. Using an engine during a game breaks the rules of
              Chess.com and Lichess.
            </li>
          </ul>
        </HomeSection>
        <HomeSection title="Planned pricing">
          <PlanTable />
        </HomeSection>
        <p data-testid="version" className="sr-only">
          v{__APP_VERSION__}
        </p>
      </div>
    </MarketingShell>
  )
}

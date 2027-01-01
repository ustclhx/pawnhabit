import { useNavigate } from '@tanstack/react-router'
import { MarketingShell } from '../marketing/marketing-shell.tsx'
import { HABITS_TITLE, HOME_INTRO, HOW_IT_WORKS, HOW_IT_WORKS_TITLE } from './copy.ts'
import { Example, HomeSection } from './example.tsx'
import { HabitList } from './habit-list.tsx'
import { HomeGuide } from './home-guide-sections.tsx'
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
            <p className="text-title">{HOME_INTRO}</p>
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
        <HomeSection title={HABITS_TITLE}>
          <HabitList />
        </HomeSection>
        <HomeSection title={HOW_IT_WORKS_TITLE}>
          <ul className="grid max-w-3xl list-disc gap-2 pl-6 text-body">
            {HOW_IT_WORKS.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </HomeSection>
        <HomeSection title="Planned pricing">
          <PlanTable />
        </HomeSection>
        <HomeGuide />
        <p data-testid="version" className="sr-only">
          v{__APP_VERSION__}
        </p>
      </div>
    </MarketingShell>
  )
}

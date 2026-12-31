import { useSearch } from '@tanstack/react-router'
import { lazy, Suspense, useEffect, useState } from 'react'
import { HabitList } from './habit-list.tsx'
import { ChessPageFrame } from './page-frame.tsx'

// 棋规、引擎客户端与示例数据只在这个页面、水合之后加载
const ReportWorkspace = lazy(() => import('./report/report-workspace.tsx'))

export function WeaknessPage() {
  const { example } = useSearch({ from: '/chess-weakness-report' })
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  return (
    <ChessPageFrame
      page="weakness"
      opening={example === true}
      intro="This report checks your last 30 games and names the one habit that costs you the most, with the games that show it and up to 5 positions to practice. The analysis runs on your device, is free, and needs no signup."
    >
      {ready && (
        <Suspense>
          <ReportWorkspace />
        </Suspense>
      )}
      <section className="grid gap-4">
        <h2 className="font-semibold text-heading">Six habits checked</h2>
        <p className="max-w-3xl text-body text-muted-foreground">
          Only your own moves count, and only the worst case of each habit in each game. We name a
          habit only when it shows up in at least 4 different games.
        </p>
        <HabitList />
      </section>
    </ChessPageFrame>
  )
}

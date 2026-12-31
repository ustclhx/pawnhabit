import { useSearch } from '@tanstack/react-router'
import { lazy, Suspense, useEffect, useState } from 'react'
import { WEAKNESS_INTRO, WEAKNESS_RULE } from './copy.ts'
import { HabitList } from './habit-list.tsx'
import { ChessPageFrame } from './page-frame.tsx'

// 棋规、引擎客户端与示例数据只在这个页面、水合之后加载
const ReportWorkspace = lazy(() => import('./report/report-workspace.tsx'))

export function WeaknessPage() {
  const { example } = useSearch({ from: '/chess-weakness-report' })
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  return (
    <ChessPageFrame page="weakness" opening={example === true} intro={WEAKNESS_INTRO}>
      {ready && (
        <Suspense>
          <ReportWorkspace />
        </Suspense>
      )}
      <section className="grid gap-4">
        <h2 className="font-semibold text-heading">Six habits checked</h2>
        <p className="max-w-3xl text-body text-muted-foreground">{WEAKNESS_RULE}</p>
        <HabitList />
      </section>
    </ChessPageFrame>
  )
}

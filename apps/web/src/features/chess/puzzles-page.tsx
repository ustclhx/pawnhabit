import { useSearch } from '@tanstack/react-router'
import { lazy, Suspense, useEffect, useState } from 'react'
import { StaticBoard } from './board/static-board.tsx'
import { ChessPageFrame } from './page-frame.tsx'
import { ROOK_SAMPLE } from './samples.ts'

const PracticeWorkspace = lazy(() => import('./practice/practice-workspace.tsx'))

export function PuzzlesPage() {
  const { example } = useSearch({ from: '/blunder-puzzles' })
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  const placeholder = (
    <StaticBoard fen={ROOK_SAMPLE.fen} label={ROOK_SAMPLE.label} className="max-w-xl" />
  )
  return (
    <ChessPageFrame
      page="puzzles"
      opening={example === true}
      intro="Replay up to 5 positions where you went wrong, all from the habit that costs you the most. Any move that keeps the same winning chances counts. If you miss, you see your opponent’s reply and try again."
    >
      {ready ? (
        <Suspense fallback={placeholder}>
          <PracticeWorkspace />
        </Suspense>
      ) : (
        placeholder
      )}
    </ChessPageFrame>
  )
}

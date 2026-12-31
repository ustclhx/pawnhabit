import { useSearch } from '@tanstack/react-router'
import { lazy, Suspense, useEffect, useState } from 'react'
import { StaticBoard } from './board/static-board.tsx'
import { PUZZLES_INTRO } from './copy.ts'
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
    <ChessPageFrame page="puzzles" opening={example === true} intro={PUZZLES_INTRO}>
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

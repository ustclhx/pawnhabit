import { Link, useSearch } from '@tanstack/react-router'
import { lazy, Suspense, useEffect, useState } from 'react'
import { StaticBoard } from './board/static-board.tsx'
import { REVIEW_INTRO } from './copy.ts'
import { ChessPageFrame } from './page-frame.tsx'
import { ROOK_SAMPLE } from './samples.ts'

// 棋盘、棋规与引擎客户端只在这个页面、水合之后加载
const ReviewWorkspace = lazy(() => import('./workspace/review-workspace.tsx'))

export function ReviewPage() {
  const { sample, game } = useSearch({ from: '/chess-review' })
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  const placeholder = (
    <StaticBoard fen={ROOK_SAMPLE.fen} label={ROOK_SAMPLE.label} className="max-w-xl" />
  )
  return (
    <ChessPageFrame page="review" opening={Boolean(sample ?? game)} intro={REVIEW_INTRO}>
      {ready ? (
        <Suspense fallback={placeholder}>
          <ReviewWorkspace />
        </Suspense>
      ) : (
        placeholder
      )}
      <p className="text-body text-muted-foreground">
        The engine is free software under the GPLv3. See{' '}
        <Link to="/licenses" className="underline underline-offset-4">
          licenses and source code
        </Link>
        .
      </p>
    </ChessPageFrame>
  )
}

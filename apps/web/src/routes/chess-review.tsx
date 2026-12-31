import { createFileRoute } from '@tanstack/react-router'
import { findSample, type SampleId } from '../features/chess/data/samples.ts'
import { chessPageHead } from '../features/chess/head.ts'
import { ReviewPage } from '../features/chess/review-page.tsx'

export const Route = createFileRoute('/chess-review')({
  // 只认识示例编号，以及 30 局报告里的某一盘某一步；其余参数丢掉
  validateSearch: (
    search: Record<string, unknown>,
  ): { sample?: SampleId; game?: string; move?: number } => {
    const sample = findSample(search.sample)
    if (sample) return { sample: sample.id }
    if (!/^[0-9a-f]{14}$/.test(String(search.game))) return {}
    const move = Number(search.move)
    return {
      game: String(search.game),
      ...(Number.isInteger(move) && move > 0 && { move }),
    }
  },
  head: ({ matches }) => chessPageHead('review', matches),
  component: ReviewPage,
})

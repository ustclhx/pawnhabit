import { createFileRoute } from '@tanstack/react-router'
import { chessPageHead } from '../features/chess/head.ts'
import { PuzzlesPage } from '../features/chess/puzzles-page.tsx'

export const Route = createFileRoute('/blunder-puzzles')({
  // 看示例而不是自己的报告
  validateSearch: (search: Record<string, unknown>): { example?: true } =>
    search.example === true ? { example: true } : {},
  head: ({ matches }) => chessPageHead('puzzles', matches),
  component: PuzzlesPage,
})

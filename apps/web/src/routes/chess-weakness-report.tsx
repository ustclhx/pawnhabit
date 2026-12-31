import { createFileRoute } from '@tanstack/react-router'
import { chessPageHead } from '../features/chess/head.ts'
import { WeaknessPage } from '../features/chess/weakness-page.tsx'

export const Route = createFileRoute('/chess-weakness-report')({
  // 看示例而不是自己的报告
  validateSearch: (search: Record<string, unknown>): { example?: true } =>
    search.example === true ? { example: true } : {},
  head: ({ matches }) => chessPageHead('weakness', matches),
  component: WeaknessPage,
})

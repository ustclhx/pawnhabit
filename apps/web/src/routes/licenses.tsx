import { createFileRoute } from '@tanstack/react-router'
import { chessPageHead } from '../features/chess/head.ts'
import { LicensesPage } from '../features/chess/licenses/licenses-page.tsx'

export const Route = createFileRoute('/licenses')({
  head: ({ matches }) => chessPageHead('licenses', matches),
  component: LicensesPage,
})

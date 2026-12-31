import { createFileRoute } from '@tanstack/react-router'
import { LegalPage, legalPageHead, loadLegalPage } from '../features/marketing/legal-page.tsx'

// /legal/terms 的短地址：直接显示同一份内容，不跳转；不进站点地图
export const Route = createFileRoute('/terms')({
  loader: () => loadLegalPage('terms'),
  head: ({ loaderData, matches }) => legalPageHead(loaderData, matches),
  component: () => <LegalPage page={Route.useLoaderData()} />,
})

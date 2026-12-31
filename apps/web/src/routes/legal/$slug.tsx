import { createFileRoute } from '@tanstack/react-router'
import { LegalPage, legalPageHead, loadLegalPage } from '../../features/marketing/legal-page.tsx'

// 法律页（tasks.md 3.3、3.5）：隐私政策 privacy、服务条款 terms、退款政策 refund，内容见 content/legal
export const Route = createFileRoute('/legal/$slug')({
  loader: ({ params }) => loadLegalPage(params.slug),
  head: ({ loaderData, matches }) => legalPageHead(loaderData, matches),
  component: () => <LegalPage page={Route.useLoaderData()} />,
})

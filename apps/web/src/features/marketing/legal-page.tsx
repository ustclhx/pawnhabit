import { m } from '../../paraglide/messages.js'
import { getLocale } from '../../paraglide/runtime.js'
import { originFromMatches, pageHead } from '../seo/metadata.ts'
import { breadcrumbListData } from '../seo/structured-data.ts'
import { formatDate } from './blog/post-list.tsx'
import { getLegalPage } from './content.functions.ts'
import { MarketingShell } from './marketing-shell.tsx'
import { PageBreadcrumb, PageLinkSections } from './page-links.tsx'
import { RichContent } from './rich-content.tsx'

type LegalContent = Awaited<ReturnType<typeof getLegalPage>>

export const loadLegalPage = (slug: string) => getLegalPage({ data: { locale: getLocale(), slug } })

/** /legal/$slug 与短地址（/privacy、/terms、/refund）共用：规范地址与分享地址一律是 /legal/ 下的那个 */
export function legalPageHead(
  page: LegalContent | undefined,
  matches: Parameters<typeof originFromMatches>[0],
) {
  if (!page) return {}
  const origin = originFromMatches(matches)
  return pageHead(
    {
      path: `/legal/${encodeURIComponent(page.slug)}`,
      locale: getLocale(),
      title: page.title,
      description: page.description,
      sourceLocale: page.locale,
    },
    origin,
    [breadcrumbListData(page.links.breadcrumb, page.title, origin, getLocale())],
    page.translations,
  )
}

export function LegalPage({ page }: { page: LegalContent }) {
  return (
    <MarketingShell>
      <article lang={page.locale} className="mx-auto grid max-w-3xl gap-4 px-4 pt-12 pb-16 md:px-8">
        <PageBreadcrumb trail={page.links.breadcrumb} current={page.title} className="mb-2" />
        <h1 className="font-bold text-display tracking-tight">{page.title}</h1>
        <p className="text-muted-foreground text-body">
          {m.marketing_legal_updated({ date: formatDate(page.updatedAt, getLocale()) })}
        </p>
        <RichContent html={page.html} />
        <PageLinkSections links={page.links} />
      </article>
    </MarketingShell>
  )
}

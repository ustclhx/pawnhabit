import { createFileRoute } from '@tanstack/react-router'
import { PENDING_DATE } from '../features/changelog/changelog.ts'
import { formatDate } from '../features/marketing/blog/post-list.tsx'
import { getChangelog } from '../features/marketing/content.functions.ts'
import { MarketingShell } from '../features/marketing/marketing-shell.tsx'
import { PageBreadcrumb, PageLinkSections } from '../features/marketing/page-links.tsx'
import { originFromMatches, pageHead } from '../features/seo/metadata.ts'
import { breadcrumbListData } from '../features/seo/structured-data.ts'
import { getLocale } from '../paraglide/runtime.js'

// 更新日志：内容见 content/changelog，只写访客感觉得到的变化
export const Route = createFileRoute('/changelog')({
  loader: () => getChangelog({ data: { locale: getLocale() } }),
  head: ({ loaderData, matches }) =>
    loaderData
      ? pageHead(
          {
            path: '/changelog',
            locale: getLocale(),
            title: loaderData.title,
            description: loaderData.description,
            sourceLocale: loaderData.locale,
          },
          originFromMatches(matches),
          [
            breadcrumbListData(
              loaderData.links.breadcrumb,
              loaderData.title,
              originFromMatches(matches),
              getLocale(),
            ),
          ],
          loaderData.translations,
        )
      : {},
  component: ChangelogPage,
})

function ChangelogPage() {
  const page = Route.useLoaderData()
  return (
    <MarketingShell>
      <article lang={page.locale} className="mx-auto grid max-w-3xl gap-4 px-4 pt-12 pb-16 md:px-8">
        <PageBreadcrumb trail={page.links.breadcrumb} current={page.title} className="mb-2" />
        <h1 className="font-bold text-display tracking-tight">{page.title}</h1>
        <p className="text-title">{page.description}</p>
        {page.updates.map((update) => (
          <section key={`${update.date} ${update.title}`} className="grid gap-3 pt-8">
            <h2 className="font-semibold text-heading">{update.title}</h2>
            {update.date !== PENDING_DATE && (
              <time dateTime={update.date} className="text-body text-muted-foreground">
                {formatDate(update.date, getLocale())}
              </time>
            )}
            <ul className="grid list-disc gap-2 pl-6 text-body">
              {update.changes.map((change) => (
                <li key={change}>{change}</li>
              ))}
            </ul>
          </section>
        ))}
        <PageLinkSections links={page.links} />
      </article>
    </MarketingShell>
  )
}

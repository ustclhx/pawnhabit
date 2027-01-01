import { allChangelogs, allLegalPages } from 'content-collections'
import { m } from '../../paraglide/messages.js'
import { templateConfig } from '../../server/template-config.ts'
import { PENDING_DATE } from '../changelog/changelog.ts'
import {
  DISCLAIMER,
  HABITS_TITLE,
  HOME_INTRO,
  HOW_IT_WORKS,
  HOW_IT_WORKS_TITLE,
  LICENSES_INTRO,
  PUZZLES_INTRO,
  REVIEW_INTRO,
  WEAKNESS_INTRO,
  WEAKNESS_RULE,
} from '../chess/copy.ts'
import { ENGINE_RELEASE } from '../chess/engine/release.ts'
import { HABITS } from '../chess/habits.ts'
import { homeGuideMarkdown } from '../chess/home-guide.ts'
import packages from '../chess/licenses/browser-packages.json'
import { CHESS_PAGES } from '../chess/pages.ts'
import { PLAN_FEATURES, PLAN_NOTE, PLANS } from '../chess/plans.ts'
import { indexablePages } from './crawlers.ts'
import { llmsFullTxt } from './llms-full.ts'
import { getPublicPages } from './pages.server.ts'

const paragraphs = (...parts: string[]) => parts.join('\n\n')
const list = (items: readonly string[]) => items.map((item) => `- ${item}`).join('\n')
const habits = list(Object.values(HABITS).map(({ name, ask }) => `${name}: ${ask}`))

/** 各页正文，全部取自页面自己用的数据 */
function pageBodies(locale: string): Record<string, string> {
  const options = { locale } as { locale: 'en' }
  return {
    '/': paragraphs(
      HOME_INTRO,
      `## ${HABITS_TITLE}`,
      habits,
      `## ${HOW_IT_WORKS_TITLE}`,
      list(HOW_IT_WORKS),
      homeGuideMarkdown(),
      DISCLAIMER,
    ),
    '/pricing': paragraphs(
      m.pricing_preview_subtitle({}, options),
      `${m.pricing_preview_notice_title({}, options)}. ${m.pricing_preview_notice_desc({}, options)}`,
      ...PLANS.map((plan) =>
        paragraphs(
          `## ${plan.name}: ${plan.price}, ${plan.period}`,
          list(PLAN_FEATURES.map((feature) => `${feature.label}: ${feature[plan.key]}`)),
        ),
      ),
      PLAN_NOTE,
    ),
    [CHESS_PAGES.review.path]: REVIEW_INTRO,
    [CHESS_PAGES.weakness.path]: paragraphs(WEAKNESS_INTRO, WEAKNESS_RULE, habits),
    [CHESS_PAGES.puzzles.path]: PUZZLES_INTRO,
    [CHESS_PAGES.licenses.path]: paragraphs(
      LICENSES_INTRO,
      list([
        `${ENGINE_RELEASE.name} (${ENGINE_RELEASE.build}): GPLv3, [source code](${ENGINE_RELEASE.source.url})`,
        ...packages.map(({ name, version, license }) => `${name} ${version}: ${license}`),
      ]),
    ),
    ...Object.fromEntries(
      allLegalPages
        .filter((page) => page.locale === locale)
        .map((page) => [`/legal/${encodeURIComponent(page.slug)}`, page.markdown]),
    ),
    ...Object.fromEntries(
      allChangelogs
        .filter((page) => page.locale === locale)
        .map((page) => [
          '/changelog',
          paragraphs(
            ...page.updates.map(({ date, title, changes }) =>
              paragraphs(`## ${title}${date === PENDING_DATE ? '' : ` (${date})`}`, list(changes)),
            ),
          ),
        ]),
    ),
  }
}

export function getLlmsFull(appUrl: string): string {
  const { defaultLocale } = templateConfig.i18n
  const pages = indexablePages(getPublicPages()).filter((page) => page.locale === defaultLocale)
  return llmsFullTxt(pages, pageBodies(defaultLocale), appUrl)
}

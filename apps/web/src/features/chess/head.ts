import type { AnyRouteMatch } from '@tanstack/react-router'
import { getLocale } from '../../paraglide/runtime.js'
import { originFromMatches, pageHead } from '../seo/metadata.ts'
import { breadcrumbListData } from '../seo/structured-data.ts'
import { CHESS_PAGES, type ChessPageKey, chessPage } from './pages.ts'

/** 内页的标题、描述、规范地址与面包屑数据 */
export function chessPageHead(
  key: ChessPageKey,
  matches: readonly Pick<AnyRouteMatch, 'loaderData' | 'routeId'>[],
) {
  const origin = originFromMatches(matches)
  const locale = getLocale()
  return pageHead(chessPage(key, locale), origin, [
    breadcrumbListData([{ href: '/', label: 'Home' }], CHESS_PAGES[key].titleMain, origin, locale),
  ])
}

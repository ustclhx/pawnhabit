/**
 * 还没上线的更新，日期写 `pending`，上线那次发布时换成当天日期（YYYY-MM-DD，各语言一起换）。
 * 没换时页面不显示日期，站点地图不输出更新日期；正式发布的构建直接停下（scripts/check-changelog.mjs）。
 */
export const PENDING_DATE = 'pending'

export interface ChangelogUpdate {
  readonly date: string
  readonly title: string
  readonly changes: readonly string[]
}

/** 最近一次已上线更新的日期；都还没上线时没有 */
export function lastUpdated(updates: readonly Pick<ChangelogUpdate, 'date'>[]): string | undefined {
  return updates.find(({ date }) => date !== PENDING_DATE)?.date
}

/** 新的在前；还没上线的只能排在最前面 */
export function inOrder(updates: readonly Pick<ChangelogUpdate, 'date'>[]): boolean {
  const dates = updates.map(({ date }) => date)
  const dated = dates.slice(dates.lastIndexOf(PENDING_DATE) + 1)
  return (
    dates.slice(0, dates.length - dated.length).every((date) => date === PENDING_DATE) &&
    dated.every((date, index) => index === 0 || date <= (dated[index - 1] ?? date))
  )
}

/**
 * 计划中的套餐：首页、/pricing 与 llms.txt 的唯一来源。目前免费、不接支付，这里只是价格预告。
 */
export const PLANS = [
  { key: 'free', name: 'Free', price: '$0', period: 'no card, no signup' },
  { key: 'monthly', name: 'Monthly', price: '$6.99', period: 'a month' },
  { key: 'annual', name: 'Annual', price: '$49', period: 'a year' },
] as const

type PlanKey = (typeof PLANS)[number]['key']

const members = (value: string) => ({ monthly: value, annual: value })

export const PLAN_FEATURES: readonly ({ readonly label: string } & Readonly<
  Record<PlanKey, string>
>)[] = [
  { label: 'Engine analysis', free: 'Unlimited games', ...members('Unlimited games') },
  {
    label: 'Plain-English explanations',
    free: '1 game a day',
    ...members('Higher daily limit, not set yet'),
  },
  {
    label: '30-game report',
    free: 'Your top habit',
    ...members('All 6 habits and full breakdown'),
  },
  { label: 'Practice puzzles', free: 'Your latest 10', ...members('All, with repeat practice') },
  { label: 'Progress tracking', free: 'Not included', ...members('Included') },
  { label: 'Ads', free: 'None today; never beside the board', ...members('None') },
]

export const PLAN_NOTE =
  'These are planned prices and features. For now, game analysis, explanations, the 30-game report, and practice puzzles are all free with no daily limit. PawnHabit takes no payments and has no trial that turns into a subscription.'

import { Link } from '@tanstack/react-router'
import { m } from '../../paraglide/messages.js'
import { ThemeToggle } from '../theme/theme-toggle.tsx'
import { PRICING_MODE } from './pricing-mode.ts'
import { site } from './site.ts'

// 触屏上每个链接高 44，文字与左右间距不变；窄屏用小一号字，四个入口一行放得下
const navLink =
  'inline-flex shrink-0 items-center text-caption text-muted-foreground transition-colors hover:text-foreground sm:text-body pointer-coarse:min-h-11 pointer-coarse:min-w-11'

// data-link-zone="nav"：链接图检查（scripts/check-links.mjs）据此把页头当作导航层。本站工具不用账号，不放登录与注册入口
export function SiteHeader() {
  return (
    <header data-link-zone="nav" className="border-b">
      {/* 窄屏允许换行：导航独占第二行（过长时行内横向滚动），避免 390px 下整页横向溢出 */}
      <div className="mx-auto flex min-h-14 max-w-6xl flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2 md:px-8 sm:flex-nowrap sm:py-0">
        <Link to="/" className="inline-flex items-center font-semibold pointer-coarse:min-h-11">
          {site.name}
        </Link>
        <nav
          aria-label={m.marketing_nav_label()}
          className="order-last flex w-full items-center justify-between gap-3 overflow-x-auto pb-1 sm:order-none sm:w-auto sm:flex-1 sm:justify-start sm:gap-4 sm:overflow-visible sm:pb-0"
        >
          <Link to="/chess-review" className={navLink}>
            Game analysis
          </Link>
          <Link to="/chess-weakness-report" className={navLink}>
            30-game report
          </Link>
          <Link to="/blunder-puzzles" className={navLink}>
            Practice puzzles
          </Link>
          {PRICING_MODE && (
            <Link to="/pricing" className={navLink}>
              {m.marketing_nav_pricing()}
            </Link>
          )}
          {site.blog && (
            <Link to="/blog" className={navLink}>
              {m.marketing_nav_blog()}
            </Link>
          )}
          {site.guides && (
            <Link to="/guides" className={navLink}>
              {m.marketing_nav_guides()}
            </Link>
          )}
          {site.docs && (
            <Link to="/docs" className={navLink}>
              {m.marketing_nav_docs()}
            </Link>
          )}
        </nav>
        <ThemeToggle className="max-md:hidden" />
      </div>
    </header>
  )
}

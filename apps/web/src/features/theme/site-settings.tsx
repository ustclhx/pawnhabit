import { cn } from '@pawnhabit/ui'
import { ThemeToggle } from './theme-toggle.tsx'

/**
 * 主题设置行：手机端放在页脚（小屏页头放不下），没有站点页脚的页面放在页面末尾。
 * 本站只有英文，不放语言切换：它会把下拉菜单和滚动区组件带进每一页的脚本。
 */
export function SiteSettings({ className }: { className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-3', className)}>
      <ThemeToggle />
    </div>
  )
}

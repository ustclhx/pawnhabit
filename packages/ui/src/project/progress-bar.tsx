import { cn } from '../lib/utils'

/** 细进度条：浏览器自带的 <progress> 设了高度后会变回默认绿色，不跟随主题 */
export function ProgressBar({
  label,
  value,
  max,
  className,
}: {
  label: string
  value: number
  max: number
  className?: string
}) {
  const share = max > 0 ? Math.min(1, Math.max(0, value / max)) * 100 : 0
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(share)}
      className={cn('h-1 w-full overflow-hidden rounded-full bg-muted', className)}
    >
      <div className="h-full rounded-full bg-foreground" style={{ width: `${share}%` }} />
    </div>
  )
}

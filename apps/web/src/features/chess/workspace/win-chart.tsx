import type { MouseEvent } from 'react'
import type { SweptPosition } from '../analysis/analyze.ts'

const WIDTH = 600
const HEIGHT = 120

/** 全局胜率曲线（白方在上）。点一下跳到那一步；键盘与读屏用户用棋盘下方的按钮 */
export function WinChart({
  sweep,
  plies,
  ply,
  marks,
  running,
  onSelect,
}: {
  sweep: readonly SweptPosition[]
  plies: number
  ply: number
  /** 要标出来的失误（第几个半回合） */
  marks: readonly number[]
  /** 还在逐个局面地算：曲线会接着往右长 */
  running: boolean
  onSelect: (ply: number) => void
}) {
  const x = (index: number) => (index / Math.max(1, plies)) * WIDTH
  const y = (white: number) => HEIGHT - (white / 100) * HEIGHT
  const points = sweep.map(({ white }, index) => `${x(index).toFixed(1)},${y(white).toFixed(1)}`)
  const onClick = (event: MouseEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    onSelect(Math.round(((event.clientX - box.left) / box.width) * plies))
  }
  return (
    <figure className="grid gap-1">
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: 键盘用户用「Previous / Next」与失误列表，效果相同 */}
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Win chance after each move. The top of the chart is good for White."
        className="h-24 w-full cursor-pointer rounded-md border bg-card text-foreground"
        onClick={onClick}
      >
        <line
          x1={0}
          x2={WIDTH}
          y1={HEIGHT / 2}
          y2={HEIGHT / 2}
          className="stroke-border"
          vectorEffect="non-scaling-stroke"
        />
        {points.length > 1 && (
          <polygon
            points={`0,${HEIGHT} ${points.join(' ')} ${x(points.length - 1)},${HEIGHT}`}
            className="fill-muted"
          />
        )}
        <polyline
          points={points.join(' ')}
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />
        {marks.map((mark) => (
          <line
            key={mark}
            x1={x(mark)}
            x2={x(mark)}
            y1={0}
            y2={HEIGHT}
            className="stroke-(--move-mistake)"
            strokeWidth={2}
            strokeDasharray="3 3"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {/* 曲线还没画到这一步时不放定位线，免得只看见一条竖线 */}
        {ply < sweep.length && (
          <line
            x1={x(ply)}
            x2={x(ply)}
            y1={0}
            y2={HEIGHT}
            className="stroke-(--move-better)"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
      <figcaption className="flex justify-between text-caption text-muted-foreground">
        <span>
          {running && sweep.length <= plies
            ? `Drawing win chances: ${sweep.length} of ${plies + 1} positions`
            : 'Higher is better for White'}
        </span>
        {marks.length > 0 && <span>Dashed lines mark costly moves</span>}
      </figcaption>
    </figure>
  )
}

import { type ComponentType, useEffect, useState } from 'react'
import { holdReloadDuring } from '../routing/chunk-reload.ts'
import { afterIdle } from './after-idle.ts'

/** 横幅脚本没取到时的重试间隔，之后按最后一项继续：发布后的短时间内脚本分块可能 404（chunk-reload.ts） */
export const BANNERS_RETRY_MS = [5_000, 15_000, 60_000] as const

const loadBanners = () => import('./site-banners.tsx')

/**
 * 水合后、浏览器空闲时才加载全站横幅，挂在根布局，所有页面都有。
 * 服务端 HTML 与水合脚本里都没有横幅；加载前后页面上什么也不显示，直到读到公告或代登录状态。
 * 横幅不是页面主体：脚本取不到时不刷新页面（holdReloadDuring），也不进错误页，过一会儿再取。
 */
export function SiteBannersLoader({
  poll,
  load = loadBanners,
}: {
  poll: boolean
  load?: typeof loadBanners
}) {
  const [Banners, setBanners] = useState<ComponentType<{ poll: boolean }> | null>(null)
  useEffect(() => {
    let active = true
    let attempt = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const start = async () => {
      try {
        const { SiteBanners } = await holdReloadDuring(load)
        if (active) setBanners(() => SiteBanners)
      } catch {
        if (!active) return
        const delay = BANNERS_RETRY_MS[Math.min(attempt, BANNERS_RETRY_MS.length - 1)]
        attempt += 1
        timer = setTimeout(() => void start(), delay)
      }
    }
    const cancelIdle = afterIdle(() => void start())
    return () => {
      active = false
      cancelIdle()
      clearTimeout(timer)
    }
  }, [load])
  return Banners && <Banners poll={poll} />
}

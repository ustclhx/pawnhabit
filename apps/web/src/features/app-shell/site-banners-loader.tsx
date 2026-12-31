import { type ComponentType, useEffect, useState } from 'react'
import { afterIdle } from './after-idle.ts'

const loadBanners = () => import('./site-banners.tsx')

/**
 * 水合后、浏览器空闲时才加载全站横幅，挂在根布局，所有页面都有。
 * 服务端 HTML 与水合脚本里都没有横幅；加载前后页面上什么也不显示，直到读到公告或代登录状态。
 * 脚本取不到时与其他分块同一套处理：是否刷新一次只由 chunk-reload.ts 决定。
 * 决定刷新时这次导入以 undefined 完成；不刷新时抛错，横幅这次不出现，页面照常，不进错误页。
 * 不在原页面里重试：浏览器记住取不到的模块，同一地址再导入不会重新下载。
 */
export function SiteBannersLoader({
  poll,
  load = loadBanners,
}: {
  poll: boolean
  load?: () => Promise<Awaited<ReturnType<typeof loadBanners>> | undefined>
}) {
  const [Banners, setBanners] = useState<ComponentType<{ poll: boolean }> | null>(null)
  useEffect(() => {
    let active = true
    const cancelIdle = afterIdle(() => {
      load().then(
        (loaded) => {
          if (active && loaded) setBanners(() => loaded.SiteBanners)
        },
        // 是否刷新已由 chunk-reload.ts 处理过，这里只让横幅缺席
        () => {},
      )
    })
    return () => {
      active = false
      cancelIdle()
    }
  }, [load])
  return Banners && <Banners poll={poll} />
}

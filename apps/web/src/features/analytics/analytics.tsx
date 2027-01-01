import { useRouterState } from '@tanstack/react-router'
import { useEffect, useLayoutEffect } from 'react'
import { templateConfig } from '../../server/template-config.ts'
import { POSTHOG_BUNDLED } from './bundled.ts'
import { startPostHog } from './client.ts'
import { sawTokenAddress } from './token-address.ts'
import { ensureFirstTouch, startClarity, startPvuv, trackEvent } from './track.ts'

/** 产品漏斗、首触归因与可选的热力图，连同 {@link PvuvAnalytics}。`features.analytics` 为 `'pvuv'` 的站根布局只挂后者。 */
export function ProductAnalytics({ pvuvConfigured }: { pvuvConfigured: boolean }) {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  // 令牌多在查询参数里，只变查询参数时也要重新判断；页面浏览仍只按路径计
  useRouterState({ select: (state) => state.location.searchStr })
  const tokenSeen = typeof window !== 'undefined' && sawTokenAddress()
  // biome-ignore lint/correctness/useExhaustiveDependencies: tokenSeen 变化时停止已启动的 SDK
  useEffect(() => {
    if (!POSTHOG_BUNDLED) return
    if (templateConfig.features.analytics !== 'posthog' || /^\/(admin|api)(\/|$)/.test(pathname))
      return
    return startPostHog(templateConfig)
  }, [pathname, tokenSeen])
  useEffect(() => {
    // 先写首触再发事件，首个 page_view 就能带上来源。
    ensureFirstTouch()
    trackEvent('page_view')
    startClarity(pathname)
  }, [pathname])
  return <PvuvAnalytics configured={pvuvConfigured} />
}

/** pvuv 页面统计：空闲时插入一次 f.js，站内跳转由 f.js 自己计数 */
export function PvuvAnalytics({ configured }: { configured: boolean }) {
  // 读取根路由 head 输出的 #pawnhabit-pvuv：location 在导航开始时就变了，head 按已匹配路由（matches）输出，
  // 要等匹配解析完成才更新（从敏感页客户端跳到公开页时，按 location 触发会读到旧 head 里没有配置）。
  // 所以与根路由 head 一样按 matches 的末项路径触发，并用 layout effect：与新 head、新页面同一次提交，
  // 且先于页面组件的 effect（如定价页的 paywall_view），等待空闲时事件就可以排队
  const matchedPathname = useRouterState({ select: (state) => state.matches.at(-1)?.pathname })
  useLayoutEffect(() => {
    // 敏感页不输出 #pawnhabit-pvuv，是否配置只能看根路由数据。插入或放弃插入后才标记，避免测试猜测下载耗时。
    if (!configured || !matchedPathname) return
    let active = true
    void startPvuv(matchedPathname).then(() => {
      if (active) document.documentElement.dataset.pvuvSettled = ''
    })
    return () => {
      // 导航后旧页面的异步结果不能让新页面提前标记完成。
      active = false
      delete document.documentElement.dataset.pvuvSettled
    }
  }, [matchedPathname, configured])
  return null
}

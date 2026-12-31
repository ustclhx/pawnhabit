// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { reloadBlocked } from '../routing/chunk-reload.ts'
import { IDLE_TIMEOUT_MS } from './after-idle.ts'
import { ANNOUNCEMENT_POLL_INTERVAL_MS } from './announcement-banner.tsx'
import { SiteBanners } from './site-banners.tsx'
import { BANNERS_RETRY_MS, SiteBannersLoader } from './site-banners-loader.tsx'

const api = vi.hoisted(() => ({
  getAnnouncement: vi.fn(),
  getImpersonation: vi.fn(),
  stopAdminImpersonation: vi.fn(),
}))
vi.mock('../admin/impersonation.functions.ts', () => api)
vi.mock('../admin/settings-announcement.functions.ts', () => api)

const viewer = { userEmail: 'user@example.test', adminEmail: 'admin@example.test' }
const load = vi.fn(async () => ({ SiteBanners }))
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
let consoleError: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.useFakeTimers()
  consoleError = vi.spyOn(console, 'error')
  load.mockClear()
  api.getAnnouncement.mockReset().mockResolvedValue('Maintenance tonight')
  api.getImpersonation.mockReset().mockResolvedValue(viewer)
})
afterEach(() => {
  cleanup()
  expect(consoleError).not.toHaveBeenCalled()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('服务端 HTML 里没有横幅，也不加载、不读取', () => {
  expect(renderToString(<SiteBannersLoader poll load={load} />)).toBe('')
  expect(load).not.toHaveBeenCalled()
  expect(api.getAnnouncement).not.toHaveBeenCalled()
})

it('水合后空闲时才加载，两条横幅都显示', async () => {
  render(<SiteBannersLoader poll load={load} />)
  await advance(IDLE_TIMEOUT_MS - 1)
  expect(load).not.toHaveBeenCalled()
  await advance(1)
  expect(load).toHaveBeenCalledTimes(1)
  await advance(IDLE_TIMEOUT_MS)
  const texts = screen.getAllByRole('status').map((item) => item.textContent)
  expect(texts).toHaveLength(2)
  expect(texts[0]).toContain(viewer.adminEmail)
  expect(texts[1]).toBe('Maintenance tonight')
})

it('公开页定时读公告，后台不定时读', async () => {
  const { rerender } = render(<SiteBannersLoader poll={false} load={load} />)
  await advance(IDLE_TIMEOUT_MS)
  await advance(ANNOUNCEMENT_POLL_INTERVAL_MS * 3)
  expect(api.getAnnouncement).toHaveBeenCalledTimes(1)
  // 离开后台时读一次，此后每个间隔一次
  rerender(<SiteBannersLoader poll load={load} />)
  await advance(ANNOUNCEMENT_POLL_INTERVAL_MS)
  expect(api.getAnnouncement).toHaveBeenCalledTimes(3)
})

it('两个读取都失败时什么也不显示', async () => {
  api.getAnnouncement.mockRejectedValue(new Error('unavailable'))
  api.getImpersonation.mockRejectedValue(new Error('unavailable'))
  const { container } = render(<SiteBannersLoader poll load={load} />)
  await advance(IDLE_TIMEOUT_MS)
  await advance(IDLE_TIMEOUT_MS)
  expect(api.getImpersonation).toHaveBeenCalled()
  expect(screen.queryAllByRole('status')).toHaveLength(0)
  expect(container.textContent).toBe('')
})

it('脚本取不到时不刷新页面，隔一会儿再取，取到后照常显示', async () => {
  const blocked: boolean[] = []
  const flaky = vi.fn(async () => {
    blocked.push(reloadBlocked(window))
    if (flaky.mock.calls.length <= 2)
      throw new TypeError('Failed to fetch dynamically imported module: /assets/site-banners.js')
    return { SiteBanners }
  })
  const { container } = render(<SiteBannersLoader poll load={flaky} />)
  await advance(IDLE_TIMEOUT_MS)
  expect(flaky).toHaveBeenCalledTimes(1)
  expect(container.innerHTML).toBe('')
  await advance(BANNERS_RETRY_MS[0])
  expect(flaky).toHaveBeenCalledTimes(2)
  await advance(BANNERS_RETRY_MS[1])
  await advance(IDLE_TIMEOUT_MS)
  expect(flaky).toHaveBeenCalledTimes(3)
  expect(blocked).toEqual([true, true, true])
  expect(reloadBlocked(window)).toBe(false)
  expect(screen.getAllByRole('status')).toHaveLength(2)
})

it('空闲前或重试等待中卸载，不再加载', async () => {
  const failing = vi.fn(async () => Promise.reject(new Error('offline')))
  render(<SiteBannersLoader poll load={failing} />).unmount()
  await advance(IDLE_TIMEOUT_MS * 2)
  expect(failing).not.toHaveBeenCalled()
  const second = render(<SiteBannersLoader poll load={failing} />)
  await advance(IDLE_TIMEOUT_MS)
  expect(failing).toHaveBeenCalledTimes(1)
  second.unmount()
  await advance(10 * 60_000)
  expect(failing).toHaveBeenCalledTimes(1)
})

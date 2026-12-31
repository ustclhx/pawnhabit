// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { reloadBlocked } from '../routing/chunk-reload.ts'
import { IDLE_TIMEOUT_MS } from './after-idle.ts'
import { ANNOUNCEMENT_POLL_INTERVAL_MS } from './announcement-banner.tsx'
import { SiteBanners } from './site-banners.tsx'
import { SiteBannersLoader } from './site-banners-loader.tsx'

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

it('下载期间不挡其他分块的自动刷新', async () => {
  const hanging = vi.fn(() => new Promise<undefined>(() => {}))
  render(<SiteBannersLoader poll load={hanging} />)
  await advance(IDLE_TIMEOUT_MS)
  expect(hanging).toHaveBeenCalledTimes(1)
  expect(reloadBlocked(window)).toBe(false)
})

// 真实的刷新与恢复在构建产物上测：test/front/built.ts「横幅脚本取不到」
it.each([
  [
    '取不到且不刷新（导入抛错）',
    () => Promise.reject(new TypeError('Failed to fetch dynamically imported module: /a.js')),
  ],
  ['正在刷新页面（导入以 undefined 完成）', () => Promise.resolve(undefined)],
])('%s：横幅不出现，没有报错，不再导入', async (_name, result) => {
  const missing = vi.fn(result)
  const { container } = render(<SiteBannersLoader poll load={missing} />)
  await advance(10 * 60_000)
  expect(missing).toHaveBeenCalledTimes(1)
  expect(container.innerHTML).toBe('')
  expect(api.getAnnouncement).not.toHaveBeenCalled()
})

it('空闲前卸载不再加载', async () => {
  render(<SiteBannersLoader poll load={load} />).unmount()
  await advance(IDLE_TIMEOUT_MS * 2)
  expect(load).not.toHaveBeenCalled()
})

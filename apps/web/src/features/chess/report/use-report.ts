import { useCallback, useEffect, useRef, useState } from 'react'
import { getEngine } from '../engine/client.ts'
import { clearSession, saveReport } from '../workspace/session-store.ts'
import { runReport, type SavedReport } from './report.ts'

export type ReportStatus = 'running' | 'paused' | 'stopped' | 'failed' | 'done'

export interface OpenReport {
  readonly report: SavedReport
  readonly status: ReportStatus
}

/** 30 局报告的计算：打开即算，可随时停；切后台暂停，回来从断点接着算，每完成一盘存一次 */
export function useReport() {
  const [open, setOpen] = useState<OpenReport | null>(null)
  const latest = useRef<OpenReport | null>(null)
  const running = useRef<AbortController | null>(null)

  const show = useCallback((next: OpenReport | null) => {
    latest.current = next
    setOpen(next)
    // 本地存不了（隐私模式、空间不足）时照常分析，只是刷新后要重算
    if (next) saveReport(next.report).catch(() => undefined)
  }, [])
  const halt = useCallback(() => {
    running.current?.abort()
    running.current = null
  }, [])

  const run = useCallback(
    (saved: SavedReport) => {
      halt()
      const report = { ...saved, stopped: false }
      if (document.hidden) return show({ report, status: 'paused' })
      const controller = new AbortController()
      running.current = controller
      show({ report, status: 'running' })
      const { signal } = controller
      runReport(report, getEngine(), signal, (next) =>
        show({ report: next, status: 'running' }),
      ).then(
        (next) => {
          if (!signal.aborted) show({ report: next, status: 'done' })
        },
        () => {
          const now = latest.current
          if (!signal.aborted && now) show({ ...now, status: 'failed' })
        },
      )
    },
    [halt, show],
  )

  const pause = useCallback(
    (status: 'paused' | 'stopped') => {
      const now = latest.current
      if (now?.status !== 'running' && now?.status !== 'paused') return
      halt()
      show({ status, report: { ...now.report, stopped: status === 'stopped' } })
    },
    [halt, show],
  )

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) pause('paused')
      else if (latest.current?.status === 'paused') run(latest.current.report)
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      halt()
    }
  }, [halt, pause, run])

  /** 打开一份报告：算完的直接显示，用户停过的不自动接着算 */
  const start = useCallback(
    (report: SavedReport) => {
      if (report.confirmed !== null) show({ report, status: 'done' })
      else if (report.stopped) show({ report, status: 'stopped' })
      else run(report)
    },
    [run, show],
  )

  const clear = useCallback(async () => {
    halt()
    show(null)
    getEngine().release()
    await clearSession().catch(() => undefined)
  }, [halt, show])

  return {
    open,
    start,
    clear,
    stop: () => pause('stopped'),
    resume: () => latest.current && run(latest.current.report),
  }
}

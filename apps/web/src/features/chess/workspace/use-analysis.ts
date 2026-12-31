import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ANALYSIS_VERSION,
  type AnalysisProgress,
  analyzeGame,
  EMPTY_PROGRESS,
  type RefinedMove,
} from '../analysis/analyze.ts'
import { getEngine } from '../engine/client.ts'
import type { Band } from '../game/bands.ts'
import type { ParsedGame, Side } from '../game/pgn.ts'
import { clearSession, loadGame, type SavedGame, saveGame } from './session-store.ts'

export type AnalysisStatus = 'running' | 'paused' | 'stopped' | 'failed' | 'done'

export interface OpenGame {
  readonly game: ParsedGame
  readonly saved: SavedGame
  readonly status: AnalysisStatus
}

/** 算的过程中隔这么久存一次；停下、切后台、算完时立即存 */
const SAVE_EVERY_MS = 1_000

/** 本地存不了（隐私模式、空间不足）时照常分析，只是刷新后要重算 */
const quietly = (task: Promise<unknown>) => void task.catch(() => undefined)

/**
 * 当前打开的一盘棋与它的计算：打开即算，可随时停；切后台暂停，回来从断点接着算。
 */
export function useAnalysis() {
  const [open, setOpen] = useState<OpenGame | null>(null)
  const latest = useRef<OpenGame | null>(null)
  const running = useRef<AbortController | null>(null)
  const savedAt = useRef(0)

  const show = useCallback((next: OpenGame | null, save: 'now' | 'soon') => {
    latest.current = next
    setOpen(next)
    if (!next || (save === 'soon' && Date.now() - savedAt.current < SAVE_EVERY_MS)) return
    savedAt.current = Date.now()
    quietly(saveGame({ ...next.saved, updatedAt: savedAt.current }))
  }, [])

  const halt = useCallback(() => {
    running.current?.abort()
    running.current = null
  }, [])

  const run = useCallback(
    (from: Pick<OpenGame, 'game' | 'saved'>) => {
      halt()
      const { game } = from
      const saved = { ...from.saved, stopped: false }
      // 手机上可能在后台打开：先不占算力，回到前台再算
      if (document.hidden) return show({ game, saved, status: 'paused' }, 'now')
      const controller = new AbortController()
      running.current = controller
      show({ game, saved, status: 'running' }, 'now')
      const patch = (change: Partial<OpenGame>, progress?: SavedGame['progress']) => {
        // 算的时候用户可能改了讲解难度，以最新的选择为准
        const now = latest.current
        if (!now || running.current !== controller) return
        show(
          { ...now, ...change, saved: progress ? { ...now.saved, progress } : now.saved },
          change.status ? 'now' : 'soon',
        )
      }
      analyzeGame(game, saved.side, saved.progress, getEngine(), controller.signal, (progress) =>
        patch({}, progress),
      ).then(
        (progress) => patch({ status: 'done' }, progress),
        () => {
          if (!controller.signal.aborted) patch({ status: 'failed' })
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
      show({ ...now, status, saved: { ...now.saved, stopped: status === 'stopped' } }, 'now')
    },
    [halt, show],
  )

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) pause('paused')
      else if (latest.current?.status === 'paused') run(latest.current)
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      halt()
    }
  }, [halt, pause, run])

  /** 恢复存下的一盘：用户主动停过的不自动接着算 */
  const restore = useCallback(
    (game: ParsedGame, saved: SavedGame) => {
      if (saved.stopped) show({ game, saved, status: 'stopped' }, 'now')
      else run({ game, saved })
    },
    [run, show],
  )

  /** 打开一盘棋：以前打开过的从存档恢复；示例直接用提前算好的结果 */
  const openGame = useCallback(
    async (
      game: ParsedGame,
      pgn: string,
      choice: { side: Side; band: Band },
      known: { prepared?: AnalysisProgress | null; refined?: RefinedMove | null } = {},
    ) => {
      halt()
      const { prepared, refined } = known
      const cached = await loadGame(game.hash).catch(() => null)
      if (cached && !prepared) {
        // 从报告点进来的那一步沿用报告里的精算，两边说法一致
        const progress = refined
          ? {
              ...cached.progress,
              refined: { ...cached.progress.refined, [refined.ply]: refined },
            }
          : cached.progress
        return restore(game, { ...cached, ...(refined && choice), progress })
      }
      const saved: SavedGame = {
        hash: game.hash,
        pgn,
        ...choice,
        progress:
          prepared ??
          (refined ? { ...EMPTY_PROGRESS, refined: { [refined.ply]: refined } } : EMPTY_PROGRESS),
        ...(prepared && { prepared: true }),
        stopped: false,
        version: ANALYSIS_VERSION,
        updatedAt: 0,
      }
      run({ game, saved })
    },
    [halt, restore, run],
  )

  const setSide = useCallback(
    (side: Side, band: Band) => {
      const now = latest.current
      if (now && now.saved.side !== side) run({ ...now, saved: { ...now.saved, side, band } })
    },
    [run],
  )

  const setBand = useCallback(
    (band: Band) => {
      const now = latest.current
      if (now) show({ ...now, saved: { ...now.saved, band } }, 'now')
    },
    [show],
  )

  const clear = useCallback(async () => {
    halt()
    show(null, 'now')
    getEngine().release()
    await clearSession().catch(() => undefined)
  }, [halt, show])

  return {
    open,
    openGame,
    restore,
    setSide,
    setBand,
    clear,
    stop: () => pause('stopped'),
    resume: () => latest.current && run(latest.current),
  }
}

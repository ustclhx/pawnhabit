import { useCallback, useEffect, useRef, useState } from 'react'
import { getEngine } from '../engine/client.ts'
import { demoOf, judgeTry, type Lesson } from '../facts/coach.ts'
import { replay, type Step } from '../facts/material.ts'

/** 演示时每一步停留多久 */
const STEP_MS = 1_100
/** 演完最后一步停多久再退回 */
const REST_MS = 1_800

export type Coach =
  | { readonly mode: 'demo'; readonly step: Step | null; readonly fen: string }
  | {
      readonly mode: 'try'
      readonly state: 'waiting' | 'checking' | 'best' | 'good' | 'wrong' | 'failed'
      readonly fen: string
      readonly step: Step | null
      readonly answer: { readonly move: Step; readonly reply: Step | null } | null
    }

/** 短卡上的两个动作：在棋盘上演示一条线、让用户自己重走这一步。同时只做一件，随时可停 */
export function useCoach(lesson: Lesson | null) {
  const [coach, setCoach] = useState<Coach | null>(null)
  const running = useRef<AbortController | null>(null)

  const stop = useCallback(() => {
    running.current?.abort()
    running.current = null
    setCoach(null)
  }, [])
  const begin = useCallback(() => {
    running.current?.abort()
    const controller = new AbortController()
    running.current = controller
    return controller.signal
  }, [])
  // 换到别的着法或离开页面：停下
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在换了一步失误时重置
  useEffect(() => stop, [lesson, stop])

  const demo = useCallback(async () => {
    if (!lesson) return
    const signal = begin()
    const { steps } = demoOf(lesson.facts)
    const [first] = steps
    if (!first) return
    setCoach({ mode: 'demo', step: null, fen: first.before })
    for (const step of steps) {
      if (!(await wait(STEP_MS, signal))) return
      setCoach({ mode: 'demo', step, fen: step.after })
    }
    if (await wait(REST_MS, signal)) setCoach(null)
  }, [begin, lesson])

  const retry = useCallback(() => {
    if (!lesson) return
    begin()
    setCoach({
      mode: 'try',
      state: 'waiting',
      fen: lesson.facts.fenBefore,
      step: null,
      answer: null,
    })
  }, [begin, lesson])

  /** 重走时落子；返回 false 表示不合法或正在演示，棋子回原位 */
  const play = useCallback(
    (from: string, to: string, promotion = ''): boolean => {
      if (!lesson || coach?.mode !== 'try' || coach.fen !== lesson.facts.fenBefore) return false
      const step = replay(coach.fen, [`${from}${to}${promotion}`])[0]
      if (!step) return false
      const signal = begin()
      const base = { mode: 'try' as const, step, fen: step.after, answer: null }
      setCoach({ ...base, state: 'checking' })
      judgeTry(lesson, step.uci, getEngine(), signal).then(
        async (verdict) => {
          if (signal.aborted || !verdict) return
          if (verdict.kind !== 'wrong') return setCoach({ ...base, state: verdict.kind })
          const answer = { move: step, reply: verdict.reply }
          const { reply } = verdict
          if (reply) {
            if (!(await wait(STEP_MS / 2, signal))) return
            setCoach({ mode: 'try', state: 'wrong', step: reply, fen: reply.after, answer })
          } else setCoach({ ...base, state: 'wrong', answer })
          if (await wait(REST_MS, signal))
            setCoach({
              mode: 'try',
              state: 'wrong',
              step: null,
              fen: lesson.facts.fenBefore,
              answer,
            })
        },
        () => {
          if (!signal.aborted)
            setCoach({ ...base, step: null, fen: lesson.facts.fenBefore, state: 'failed' })
        },
      )
      return true
    },
    [begin, coach, lesson],
  )

  return { coach, demo: () => void demo(), retry, play, stop }
}

/** 等一会儿；中途取消返回 false */
function wait(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(!signal.aborted), ms)
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        resolve(false)
      },
      { once: true },
    )
  })
}

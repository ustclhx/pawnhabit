/** 浏览器没有空闲回调（Safari）或一直不空闲时，最多等这么久 */
export const IDLE_TIMEOUT_MS = 2_000

/** 等浏览器空闲（最多 IDLE_TIMEOUT_MS）后执行；返回取消函数 */
export function afterIdle(run: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS })
    return () => window.cancelIdleCallback(id)
  }
  const timer = setTimeout(run, IDLE_TIMEOUT_MS)
  return () => clearTimeout(timer)
}

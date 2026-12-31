import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PREPARED_REPORT } from '../data/prepared-report.ts'
import { REPORT_VERSION, type SavedReport } from '../report/report.ts'

/** 只够读写一条记录的浏览器存储：请求稍后完成，和真的一样 */
function storage(records: Map<string, unknown>) {
  const later = (request: Record<string, unknown>, name: string) =>
    queueMicrotask(() => (request[name] as (() => void) | undefined)?.())
  const store = {
    get: (key: string) => ({ result: records.get(key) }),
    put: (value: { id: string }) => {
      records.set(value.id, structuredClone(value))
      return { result: value.id }
    },
  }
  const database = {
    transaction: () => {
      const transaction = { objectStore: () => store }
      later(transaction, 'oncomplete')
      return transaction
    },
    close: () => {},
  }
  return {
    open: () => {
      const request = { result: database }
      later(request, 'onsuccess')
      return request
    },
  }
}

describe('存在浏览器里的 30 局报告', () => {
  const records = new Map<string, unknown>()
  /** 每次都像重新打开页面：内存里没有上一份 */
  const open = async () => {
    vi.resetModules()
    return import('./session-store.ts')
  }
  const reopened = async (report: SavedReport) => {
    await (await open()).saveReport(report)
    return (await open()).loadReport()
  }
  beforeEach(() => vi.stubGlobal('indexedDB', storage(records)))
  afterEach(() => {
    records.clear()
    vi.unstubAllGlobals()
  })

  it('版本没变就接着用', async () => {
    const loaded = await reopened(PREPARED_REPORT)
    expect(loaded?.scans).toEqual(PREPARED_REPORT.scans)
    expect(loaded?.confirmed).toEqual(PREPARED_REPORT.confirmed)
  })

  it('规则版本变了，或是还没记规则版本的旧报告：只留对局，归类与题目全部重算', async () => {
    const before = REPORT_VERSION.replace(/^rules-\d+/, 'rules-0')
    const unmarked = REPORT_VERSION.replace(/^rules-\d+:/, '')
    for (const version of [before, unmarked]) {
      expect(version).not.toBe(REPORT_VERSION)
      expect(await reopened({ ...PREPARED_REPORT, version })).toEqual({
        player: PREPARED_REPORT.player,
        games: PREPARED_REPORT.games,
        skipped: PREPARED_REPORT.skipped,
        scans: {},
        confirmed: null,
        confirmMs: 0,
        stopped: false,
        version: REPORT_VERSION,
      })
    }
  })
})

// 巡检的轮次、判定与摘要。有项没过就隔 1 分钟只重查没过的项；一项连续 3 轮都确认没过才算故障。
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseSiteIndexable, SITE_INDEXABLE_SOURCE } from '../lib/site-indexable.mjs'
import { CONTROLS, checks, healthBody, SITE } from './checks.project.mjs'

/** 固定的浏览器式标识。不能带任何爬虫名字：前置按名字把请求记进访问统计（features/analytics/crawler-hits.ts） */
export const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0 Safari/537.36 PawnHabitPatrol/1.0'

export const EXIT = { quiet: 10, wake: 11 }
const ROUNDS = 3
export const ROUND_GAP_MS = 60_000
/** 导入要在全站队伍里排队（最多约 30 秒）再向对局平台取数（约 20 秒） */
export const TIMEOUTS = { page: 15_000, import: 60_000, control: 10_000 }
/** 脚本自己的时限：装得下每个请求都超时的 3 轮，并短于启动器的限时 */
export const TOTAL_MS = { hourly: 240_000, daily: 420_000 }
const MAX_BODY_BYTES = 5_000_000
const LOG_LINES = 200
const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const MODE_NAMES = { hourly: '每小时巡检', daily: '每日巡检' }

/** 线上那一版代码里的收录开关。本地读不到那次提交时返回 undefined：本地检出可能落后或领先，不能代替 */
export function deployedIndexable(version, root = ROOT) {
  if (!/^[0-9a-f]{40}$/.test(version ?? '')) return undefined
  try {
    return parseSiteIndexable(
      execFileSync('git', ['-C', root, 'show', `${version}:${SITE_INDEXABLE_SOURCE}`], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 5_000,
      }),
    )
  } catch {
    return undefined
  }
}

/**
 * GET 一次，不跟随跳转。有 HTTP_PROXY / HTTPS_PROXY 时走代理，没有就直连。
 * 不抛错：没收到响应头时返回 status 0；`refused` 表示代理明确拒绝了建立连接。
 * 收到响应头就保留状态码：正文卡住或中断时带 `incomplete`；状态码不是 `expect` 时不等正文。
 * `proxied` 表示明文 http 请求经了代理，拿到的应答可能是代理给的。
 */
export function requester(rewrite, signal) {
  const agents = {
    'http:': new http.Agent({ proxyEnv: process.env }),
    'https:': new https.Agent({ proxyEnv: process.env }),
  }
  const httpProxy = Object.entries(process.env).some(
    ([name, value]) => value && name.toLowerCase() === 'http_proxy',
  )
  return (url, timeoutMs, expect) =>
    new Promise((resolve) => {
      const target = new URL(rewrite(url))
      const timeout = AbortSignal.timeout(timeoutMs)
      const empty = { headers: {}, body: Buffer.alloc(0) }
      const proxied = httpProxy && url.startsWith('http:')
      let head
      const lost = (error) => {
        // 到总时限被取消的请求不算看到了什么：一直不返回，没查完的项就不会记成「连不上」
        if (signal.aborted) return
        const code = error?.code ?? error?.name
        if (head) return resolve({ ...empty, ...head, incomplete: true, code })
        resolve({
          ...empty,
          status: 0,
          timedOut: timeout.aborted,
          code,
          refused:
            error?.code === 'ERR_PROXY_TUNNEL' && error.statusCode >= 400 && error.statusCode < 500,
        })
      }
      const request = (target.protocol === 'https:' ? https : http).request(
        target,
        {
          agent: agents[target.protocol],
          headers: {
            'user-agent': USER_AGENT,
            accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
          },
          signal: AbortSignal.any([signal, timeout]),
        },
        (response) => {
          const { statusCode: status, headersDistinct: headers } = response
          head = { status, headers, proxied }
          if (expect && status !== expect) {
            resolve({ ...empty, ...head })
            return request.destroy()
          }
          const chunks = []
          let size = 0
          response.on('data', (chunk) => {
            size += chunk.length
            if (size <= MAX_BODY_BYTES) return chunks.push(chunk)
            resolve({ ...empty, ...head, tooBig: true })
            request.destroy()
          })
          response.on('error', lost)
          response.on('close', () => {
            if (!response.complete) return lost()
            resolve({ ...head, body: Buffer.concat(chunks) })
          })
        },
      )
      request.on('error', lost)
      request.end()
    })
}

/** 这两种结果要靠对照站判断 */
const NETWORK = ['unreached', 'unclear']

/** 查一轮，结果边查边记进 `round`：到时限时已经看到的不丢。同一地址一轮只请求一次 */
async function runRound(round, pending, { request, timeouts, indexableAt, notes, known }) {
  const seen = new Map()
  const get = (url, { expect, timeoutMs = timeouts.page } = {}) => {
    if (!seen.has(url)) seen.set(url, request(url, timeoutMs, expect))
    return seen.get(url)
  }
  let mark
  const indexable = () => {
    // 读到过的开关留给后面的轮次：复查时读不到版本号，收录标记也照样能复核
    mark ??=
      known.indexable ??
      get(`${SITE}/api/health`).then((response) => {
        const value = indexableAt(healthBody(response)?.version)
        if (value === undefined) notes.add('收录标记这次没查：读不到线上那一版代码里的开关。')
        known.indexable = value
        return value
      })
    return mark
  }
  let home
  await Promise.all(
    pending.map(async (check) => {
      const result = await check.run({ get, indexable, importTimeoutMs: timeouts.import })
      if (result?.note) notes.add(result.note)
      // 分不清应答是代理还是本站给的时，顺带看本站别的页面通不通
      if (result?.kind === 'unclear') home ??= get(`${SITE}/`, { expect: 200 })
      const verified = !result?.kind && !result?.unchecked && !result?.skipped
      round.results.set(check, verified ? undefined : result)
    }),
  )
  if (home) round.siteUp = (await home).status === 200
  const lost = [...round.results.values()].some((result) => NETWORK.includes(result?.kind))
  if (!lost) return

  const controls = await Promise.all(
    CONTROLS.map(async (control) => ({
      ...control,
      reached: control.ok(await request(control.url, timeouts.control)),
    })),
  )
  const secure = controls.filter((control) => !control.plain)
  // Cloudflare 对照不通，或其他对照全都不通：分不清是本机网络还是网站
  round.online =
    secure.some((control) => control.cloudflare && control.reached) &&
    secure.some((control) => !control.cloudflare && control.reached)
  round.plainOnline = controls.some((control) => control.plain && control.reached)
  round.unreachable = controls.filter((control) => !control.reached).map((control) => control.name)
}

const confirmed = (result, round) =>
  ['site', 'limit', 'source'].includes(result?.kind) ||
  (result?.kind === 'unclear' && round.siteUp === true) ||
  (NETWORK.includes(result?.kind) &&
    round.online === true &&
    (!result.plain || round.plainOnline === true))

const pad = (number) => String(number).padStart(2, '0')
const clock = (date) =>
  `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
function stamp(date) {
  const offset = -date.getTimezoneOffset()
  const zone = `${offset < 0 ? '-' : '+'}${pad(Math.trunc(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${clock(date)} ${zone}`
}

/**
 * 有过没通过或没查成记录的项，带上每一轮看到的。每项单独下结论：只有最后一次真的查过并通过才算恢复；
 * 前面没过、后来没能真正复核的记「没复核」。
 */
function history(all, rounds) {
  return all.flatMap((check) => {
    const seen = rounds.flatMap((round, index) =>
      round.results.has(check) ? [{ round, index, result: round.results.get(check) }] : [],
    )
    if (!seen.some(({ result }) => result?.kind || result?.unchecked)) return []
    const last = seen.at(-1)
    const earlier = seen.slice(0, -1)
    // 这次没下查询结果的（限次、没对局等），或前面确认没过、这次分不清的（断网、代理拒绝），都算没能复核
    const unverified = last.result?.kind
      ? !confirmed(last.result, last.round) &&
        earlier.some(({ result, round }) => confirmed(result, round))
      : earlier.some(({ result }) => result?.kind)
    const state = !last.result
      ? '恢复'
      : unverified
        ? '没复核'
        : seen.length === ROUNDS && seen.every(({ result, round }) => confirmed(result, round))
          ? '故障'
          : '没查成'
    return [{ check, seen, state }]
  })
}

/** 没连上又没能确认时，说明缺的是什么依据 */
function doubt(result, round) {
  if (!NETWORK.includes(result.kind) || confirmed(result, round)) return ''
  if (round.online === undefined) return '；对照网站还没查完'
  return `；对照网站 ${round.unreachable.join('、')} 也打不开，分不清是本机网络还是网站`
}

const only = (entry, ...kinds) => entry.seen.every(({ result }) => kinds.includes(result?.kind))
const NOT_VERIFIED = '前面没过，这次没能复核'

/** 一项连续 3 次没过，按三次看到的归因；不是同一种情况就说原因还不能确定 */
function cause(entry) {
  if (only(entry, 'site')) return '三次都是本站的应答不对，是本站的问题。'
  if (only(entry, 'unreached'))
    return '这台电脑连不上本站，别的网站正常；可能是网站，也可能是本机代理单独断开了它。'
  if (only(entry, 'limit')) return '这是对方在限流，不是本站坏了。'
  if (only(entry, 'limit', 'source'))
    return '可能是对方平台出问题，也可能是本站和它之间的网络，还不能确定。'
  if (only(entry, 'unclear')) return '原因不能确定：可能是本机代理，也可能是网站。'
  return '三次看到的不是同一种情况，原因还不能确定。'
}

function section(entry, { analysisOk }) {
  const { check, seen, state } = entry
  const suffix = { 没查成: '（没能确认）', 没复核: `（${NOT_VERIFIED}）` }[state] ?? ''
  const lines = [`## ${check.name}${suffix}`]
  if (only(entry, ...NETWORK, 'proxy'))
    lines.push(`如果是网站的问题，访客受的影响：${check.impact}`)
  else lines.push(`访客受什么影响：${check.impact}`)
  if (state === '故障') {
    lines.push(cause(entry))
    if (check.importer && analysisOk) lines.push('分析页正常，粘贴棋谱仍然可以用。')
  }
  for (const { round, index, result } of seen) {
    const said = result
      ? `${result.seen ?? result.unchecked ?? result.skipped}${doubt(result, round)}`
      : '通过'
    lines.push(`- 第 ${index + 1} 次（${clock(round.at)}）：${said}`)
  }
  lines.push(`复核地址：${check.url}`)
  return lines.join('\n')
}

/** 总标题只在至少一项三次都是本站应答错误时才说「网站有故障」 */
function title(result, open) {
  if (result === '超时') return '巡检超时，没能确认网站状态'
  if (result === '正常') return '网站正常'
  if (result === '没查成')
    return open.every((entry) => entry.state === '没复核') ? NOT_VERIFIED : '这次没查成'
  const faults = open.filter((entry) => entry.state === '故障')
  if (faults.some((entry) => only(entry, 'site'))) return '网站有故障'
  const all = (...kinds) => faults.every((entry) => only(entry, ...kinds))
  if (all('unreached')) return '这台电脑连不上本站'
  if (all('limit')) return '对局平台在限流，按用户名导入暂时用不了'
  if (all('limit', 'source')) return '没能从对局平台取到对局'
  return `${faults.map((entry) => entry.check.name).join('、')}三次都没完成，原因还不能确定`
}

function report({ result, mode, at, entries, notes, since }) {
  const open = entries.filter((entry) => entry.state !== '恢复')
  const recovered = entries.filter((entry) => entry.state === '恢复')
  const analysisOk = !open.some((entry) => entry.check.analysis)
  const lead = {
    正常: '',
    没查成: '下面这些项没能确认好坏，不算网站故障，下次巡检再查。',
    超时: `脚本在时限内没能查完 ${ROUNDS} 次，不能确认网站状态。${
      open.length > 0 ? '下面是已经看到的情况。' : '还没有看到任何一项出问题的结果。'
    }`,
    故障: `从几点开始：${clock(at)} 起连续查了 ${ROUNDS} 次都没通过（每次查完隔 1 分钟再查）。${
      since ? `\n更早的巡检从 ${since} 起就在报故障。` : ''
    }`,
  }[result]
  return [
    `# 巡检结果：${title(result, open)}`,
    `入口：${MODE_NAMES[mode]}（${mode}）\n时间：${stamp(at)}（本机时间）`,
    lead,
    ...open.map((entry) => section(entry, { analysisOk })),
    recovered.length > 0
      ? `一时没过、复查后已恢复：${recovered
          .map(
            ({ check, seen }) =>
              `${check.name}（${seen[0].result.seen ?? seen[0].result.unchecked}）`,
          )
          .join('；')}`
      : '',
    ...notes,
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** 先写临时文件再改名，读的人看不到写了一半的内容 */
function replace(file, text) {
  const draft = `${file}.${process.pid}.tmp`
  writeFileSync(draft, text)
  renameSync(draft, file)
}

function readLog(file) {
  try {
    return readFileSync(file, 'utf8').split('\n').filter(Boolean)
  } catch {
    return []
  }
}

/** 同一入口之前连续报故障时，最早那一次的时间；没查成和超时不打断 */
function faultSince(lines, mode) {
  let since
  for (const line of lines.toReversed()) {
    const [at, entry, result] = line.split('\t')
    if (entry !== mode || result === '没查成' || result === '超时') continue
    if (result !== '故障') break
    since = at
  }
  return since
}

/**
 * 跑一次巡检，返回 {@link EXIT} 里的退出码。
 * `rewrite`、`gapMs`、`timeouts`、`totalMs`、`indexableAt`、`write` 供测试用本地假服务替换。
 */
export async function patrol(
  mode,
  {
    outDir,
    rewrite = (url) => url,
    gapMs = ROUND_GAP_MS,
    timeouts = TIMEOUTS,
    totalMs = TOTAL_MS[mode],
    indexableAt = deployedIndexable,
    write = (text) => process.stdout.write(text),
  },
) {
  if (!MODE_NAMES[mode]) throw new Error(`入口只有 hourly 和 daily，收到的是 ${mode}`)
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), totalMs)
  const expired = new Promise((resolve) => stop.signal.addEventListener('abort', () => resolve()))
  const notes = new Set()
  const request = requester(rewrite, stop.signal)
  const context = { request, timeouts, indexableAt, notes, known: {} }

  const all = checks(mode)
  const rounds = []
  let pending = all
  let timedOut = false
  const started = new Date()
  while (pending.length > 0 && rounds.length < ROUNDS && !timedOut) {
    if (rounds.length > 0) await sleep(gapMs, undefined, { signal: stop.signal }).catch(() => {})
    if (!stop.signal.aborted) {
      const round = { at: new Date(), results: new Map() }
      rounds.push(round)
      await Promise.race([runRound(round, pending, context), expired])
      pending = pending.filter((check) => round.results.get(check)?.kind)
    }
    timedOut = stop.signal.aborted
  }
  clearTimeout(timer)

  const entries = history(all, rounds)
  const result = timedOut
    ? '超时'
    : entries.some((entry) => entry.state === '故障')
      ? '故障'
      : entries.some((entry) => entry.state === '没查成' || entry.state === '没复核')
        ? '没查成'
        : '正常'

  const logFile = join(outDir, 'patrol.log')
  const log = readLog(logFile)
  const text = `${report({ result, mode, at: rounds[0]?.at ?? started, entries, notes, since: faultSince(log, mode) })}\n`
  write(text)
  mkdirSync(outDir, { recursive: true })
  replace(join(outDir, `report-${mode}.md`), text)
  try {
    // 恢复了的也记下第 1 次看到什么，偶发问题能从日志里数出来
    const detail = [
      ...entries.map(({ check, seen, state }) => {
        const first = seen.find(({ result: observed }) => observed).result
        return `${state} ${check.name}：${first.seen ?? first.unchecked}${first.detail ? `［${first.detail}］` : ''}`
      }),
      ...notes,
    ].join('；')
    const line = [stamp(rounds[0]?.at ?? started), mode, result, detail.replace(/\s+/g, ' ')]
    replace(logFile, `${[...log, line.join('\t').trimEnd()].slice(-LOG_LINES).join('\n')}\n`)
  } catch {
    // 日志只是留痕，写不进去不改变结论
  }
  return result === '故障' || result === '超时' ? EXIT.wake : EXIT.quiet
}

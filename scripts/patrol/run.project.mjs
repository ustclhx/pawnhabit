// 巡检的轮次、判定与摘要。一轮里任一项没过就隔 1 分钟只重查没过的项，连续 3 轮没过才算故障。
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseSiteIndexable, SITE_INDEXABLE_SOURCE, siteIndexable } from '../lib/site-indexable.mjs'
import { CONTROLS, checks, healthBody, SITE } from './checks.project.mjs'

/** 固定的浏览器式标识。不能带任何爬虫名字：前置按名字把请求记进访问统计（features/analytics/crawler-hits.ts） */
export const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0 Safari/537.36 PawnHabitPatrol/1.0'

const ROUNDS = 3
export const ROUND_GAP_MS = 60_000
/** 导入要在全站队伍里排队（最多约 30 秒）再向对局平台取数（约 20 秒） */
export const TIMEOUTS = { page: 15_000, import: 60_000, control: 10_000 }
/** 整个脚本的时限：装得下每个请求都超时的 3 轮，并短于 docs/runbooks/patrol.md 建议的 precheck 限时 */
export const TOTAL_MS = { hourly: 240_000, daily: 420_000 }
const LOG_LINES = 200
const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const MODE_NAMES = { hourly: '每小时巡检', daily: '每日巡检' }

/** 按线上那一版代码里的开关判断：本地检出可能落后或领先于线上。本地没有那个提交时退回本地文件 */
export function deployedIndexable(version, root = ROOT) {
  if (/^[0-9a-f]{40}$/.test(version ?? '')) {
    try {
      return parseSiteIndexable(
        execFileSync('git', ['-C', root, 'show', `${version}:${SITE_INDEXABLE_SOURCE}`], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          timeout: 5_000,
        }),
      )
    } catch {
      // 用本地文件
    }
  }
  return siteIndexable(root)
}

/**
 * GET 一次，不跟随跳转。有 HTTP_PROXY / HTTPS_PROXY 时走代理，没有就直连。
 * 不抛错：连不上时返回 status 0 和原因。
 */
function requester(rewrite, signal) {
  const agents = {
    'http:': new http.Agent({ proxyEnv: process.env }),
    'https:': new https.Agent({ proxyEnv: process.env }),
  }
  return (url, timeoutMs) =>
    new Promise((resolve) => {
      const target = new URL(rewrite(url))
      const timeout = AbortSignal.timeout(timeoutMs)
      const lost = (error) =>
        resolve({
          status: 0,
          headers: {},
          body: '',
          error: timeout.aborted ? '超时' : `网络错误 ${error?.code ?? error?.name ?? '未知'}`,
        })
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
          const chunks = []
          response.on('data', (chunk) => chunks.push(chunk))
          response.on('error', lost)
          response.on('close', () => {
            if (!response.complete) return lost()
            resolve({
              status: response.statusCode,
              headers: response.headersDistinct,
              body: Buffer.concat(chunks).toString('utf8'),
            })
          })
        },
      )
      request.on('error', lost)
      request.end()
    })
}

/** 查一轮：同一地址一轮只请求一次 */
async function runRound(pending, { request, timeouts, indexableAt, now }) {
  const at = now()
  const seen = new Map()
  const get = (url, timeoutMs = timeouts.page) => {
    if (!seen.has(url)) seen.set(url, request(url, timeoutMs))
    return seen.get(url)
  }
  let mark
  const indexable = () => {
    mark ??= get(`${SITE}/api/health`).then((response) =>
      indexableAt(healthBody(response)?.version),
    )
    return mark
  }
  const results = await Promise.all(
    pending.map(async (check) => ({
      check,
      ...(await check.run({ get, indexable, importTimeoutMs: timeouts.import })),
    })),
  )
  const failures = results.filter((result) => result.seen)
  const skipped = results.flatMap((result) => result.skipped ?? [])
  if (failures.length === 0) return { at, failures, skipped, offline: false, unreachable: [] }

  const controls = await Promise.all(
    CONTROLS.map(async (control) => ({
      ...control,
      reached: control.ok(await request(control.url, timeouts.control)),
    })),
  )
  // Cloudflare 对照不通，或其他对照全都不通：是本机到外面的网络有问题
  const online =
    controls.some((control) => control.cloudflare && control.reached) &&
    controls.some((control) => !control.cloudflare && control.reached)
  return {
    at,
    failures,
    skipped,
    offline: !online,
    unreachable: controls.filter((control) => !control.reached).map((control) => control.name),
  }
}

const pad = (number) => String(number).padStart(2, '0')
const clock = (date) =>
  `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
function stamp(date) {
  const offset = -date.getTimezoneOffset()
  const zone = `${offset < 0 ? '-' : '+'}${pad(Math.trunc(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${clock(date)} ${zone}`
}

function readLog(file) {
  try {
    return readFileSync(file, 'utf8').split('\n').filter(Boolean)
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

/** 同一入口之前连续报故障时，最早那一次的时间；中间「没查成」的不打断 */
function faultSince(lines, mode) {
  let since
  for (const line of lines.toReversed()) {
    const [at, entry, result] = line.split('\t')
    if (entry !== mode || result === '没查成') continue
    if (result !== '故障') break
    since = at
  }
  return since
}

const describe = (failure) => `${failure.check.name}：${failure.seen}`

function faultReport(rounds, { mode, since }) {
  const last = rounds.at(-1)
  const platformOnly = last.failures.every((failure) => failure.platform)
  const parts = [
    `# 巡检结果：${platformOnly ? '网站本身正常，对局平台那边出了问题' : '网站有故障'}`,
    `查的时间：${stamp(rounds[0].at)}（本机时间），${MODE_NAMES[mode]}`,
    `从几点开始：${clock(rounds[0].at)} 起连续查了 ${rounds.length} 次都没恢复（每次间隔 1 分钟）。${
      since ? `\n更早的巡检从 ${since} 起就在报故障。` : ''
    }`,
    '同时对照网站能打开，不是这台电脑断网。',
    rounds.length < ROUNDS ? '网站响应太慢，在时限内没能查完 3 次。' : '',
  ]
  for (const failure of last.failures) {
    const { name, impact, platformName } = failure.check
    parts.push(
      [
        `## ${name}`,
        ...(failure.platform ? [`这是 ${platformName} 那边的问题，不是本站坏了。`] : []),
        `访客受什么影响：${impact}`,
        ...rounds.map(
          (round, index) =>
            `- 第 ${index + 1} 次（${clock(round.at)}）：${round.failures.find((item) => item.check === failure.check).seen}`,
        ),
      ].join('\n'),
    )
  }
  return parts.filter(Boolean).join('\n\n')
}

function uncheckedReport(rounds, { mode }) {
  const lines = rounds.map((round, index) => {
    const names = round.failures.map((failure) => failure.check.name).join('、')
    const network = round.offline
      ? `本机网络没查成（对照网站 ${round.unreachable.join('、')} 也打不开）`
      : '对照网站正常'
    return `- 第 ${index + 1} 次（${clock(round.at)}）：没过的项：${names}；${network}`
  })
  return [
    '# 巡检结果：这次没查成',
    `查的时间：${stamp(rounds[0].at)}（本机时间），${MODE_NAMES[mode]}`,
    '这台电脑的网络或脚本时限不够，没法判断网站好坏，下次巡检再查。',
    lines.join('\n'),
  ].join('\n\n')
}

function normalReport(rounds, { mode }) {
  const last = rounds.at(-1)
  return [
    '# 巡检结果：网站正常',
    `查的时间：${stamp(rounds[0].at)}（本机时间），${MODE_NAMES[mode]}`,
    rounds.length > 1
      ? `前面有项目一时没过，复查后已恢复。第 1 次看到的：${rounds[0].failures.map(describe).join('；')}`
      : '',
    ...last.skipped,
  ]
    .filter(Boolean)
    .join('\n\n')
}

/**
 * 跑一次巡检，返回退出码：0 = 唤醒 bot，1 = 不唤醒。
 * `rewrite`、`gapMs`、`timeouts`、`totalMs`、`indexableAt` 供测试用本地假服务替换。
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
    now = () => new Date(),
    write = (text) => process.stdout.write(text),
  },
) {
  if (!MODE_NAMES[mode]) throw new Error(`入口只有 hourly 和 daily，收到的是 ${mode}`)
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), totalMs)
  const expired = new Promise((resolve) => stop.signal.addEventListener('abort', () => resolve()))
  const context = { request: requester(rewrite, stop.signal), timeouts, indexableAt, now }

  const rounds = []
  let pending = checks(mode)
  const skipped = []
  try {
    while (rounds.length < ROUNDS) {
      if (rounds.length > 0) await sleep(gapMs, undefined, { signal: stop.signal }).catch(() => {})
      if (stop.signal.aborted) break
      const round = await Promise.race([runRound(pending, context), expired])
      if (!round) break
      rounds.push(round)
      skipped.push(...round.skipped)
      if (round.failures.length === 0) break
      pending = round.failures.map((failure) => failure.check)
    }
  } finally {
    clearTimeout(timer)
  }
  if (rounds.length === 0) throw new Error(`超过 ${totalMs / 1000} 秒还没查完第一轮`)

  const last = rounds.at(-1)
  last.skipped = skipped
  // 到时限只查完两轮时，两轮都确认没过就按故障处理
  const result =
    last.failures.length === 0
      ? '正常'
      : rounds.length >= 2 && rounds.every((round) => !round.offline)
        ? '故障'
        : '没查成'

  mkdirSync(outDir, { recursive: true })
  const logFile = join(outDir, 'patrol.log')
  const log = readLog(logFile)
  const report = { 正常: normalReport, 故障: faultReport, 没查成: uncheckedReport }[result]
  const text = `${report(rounds, { mode, since: faultSince(log, mode) })}\n`
  writeFileSync(join(outDir, 'report.md'), text)
  // 恢复了的也记下第 1 次看到什么，偶发问题能从日志里数出来
  const noted = result === '正常' ? (rounds.length > 1 ? rounds[0].failures : []) : last.failures
  const detail = [...noted.map(describe), ...skipped].join('；')
  const line = [stamp(rounds[0].at), mode, result, detail].join('\t').trimEnd()
  writeFileSync(logFile, `${[...log, line].slice(-LOG_LINES).join('\n')}\n`)
  write(text)
  return result === '故障' ? 0 : 1
}

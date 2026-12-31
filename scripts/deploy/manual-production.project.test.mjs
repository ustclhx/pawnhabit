import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  CLOSED_PATHS,
  importQueueProblems,
  ReleaseError,
  releaseProduction,
  repositoryOf,
  SMOKE_PATHS,
} from './manual-production.project.mjs'

const SHA = 'a'.repeat(40)
const OLD = 'b'.repeat(40)
const URL_ = 'https://acme.dev'
const ENV = { CLOUDFLARE_API_TOKEN: 'secret-token', CLOUDFLARE_ACCOUNT_ID: 'account' }
const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const PATHS = { ...ENV, RELEASE_PHASE: 'testing', RELEASE_BYPASS: 'hotfix', RELEASE_REASON: 'x' }

/** 构建产物里的配置：导入队列齐全 */
const LIMITER = {
  name: 'acme-web-limiter-production',
  migrations: [
    { tag: 'rate-limit-v1', new_sqlite_classes: ['RateLimitCounter'] },
    { tag: 'import-queue-v1', new_sqlite_classes: ['ImportQueue'] },
  ],
}
const COUNTER = {
  name: 'RATE_LIMITER',
  class_name: 'RateLimitCounter',
  script_name: LIMITER.name,
}
const QUEUE = { name: 'IMPORT_QUEUE', class_name: 'ImportQueue', script_name: LIMITER.name }
const MAIN = { durable_objects: { bindings: [COUNTER, QUEUE] } }

/** 记录每一步，全部是假接口。fail：执行到含这段文字的命令就失败；pages：改某些地址的状态码 */
function fakeIo({
  fail,
  dirty = '',
  verified = true,
  accounts = false,
  built = true,
  main = MAIN,
  limiter = LIMITER,
  health = () => Response.json({ db: { status: 'disabled' } }),
  pages = {},
  headers = {},
} = {}) {
  const calls = []
  const runs = []
  const logs = []
  let target = '/repo'
  const io = {
    run(command, args, { cwd, env = {} }) {
      const call = [command, ...args].join(' ')
      calls.push(call)
      runs.push({ call, cwd, env })
      if (fail && call.includes(fail)) throw new ReleaseError(`${fail} failed`)
    },
    git(args) {
      if (args[0] === 'status') return dirty
      if (args[0] === 'rev-parse') return args.at(-1) === 'HEAD^{commit}' ? SHA : OLD
      calls.push(`git ${args.join(' ')}`)
      if (args[1] === 'add') target = args[3]
      return ''
    },
    async verified(sha) {
      calls.push(`verified ${sha}`)
      return verified
    },
    accounts: () => accounts,
    productionUrl: () => URL_,
    exists: () => true,
    readJson: (path) => (path.includes('/limiter/') ? limiter : main),
    remove: (path) => calls.push(`rm ${path}`),
    temp: (name) => `/tmp/${name}x`,
    dirContains: (_dir, text) => built && [SHA, OLD].includes(text),
    async fetch(url) {
      calls.push(url)
      const path = url.slice(URL_.length)
      if (path === '/api/health') return health()
      const status = pages[path] ?? (CLOSED_PATHS.includes(path) ? 404 : 200)
      return new Response('page', { status, headers })
    },
    log: (line) => logs.push(line),
  }
  return { io, calls, runs, logs, target: () => target }
}
const release = (io, options) => releaseProduction({ root: '/repo', env: ENV, io, ...options })
const writes = (calls) => calls.filter((call) => call.includes('deploy-web.mjs deploy '))
const at = (calls, part) => {
  const index = calls.findIndex((call) => call.includes(part))
  assert.ok(index >= 0, `没有执行 ${part}`)
  return index
}

const ORDER = [
  'git fetch',
  `verified ${SHA}`,
  'check-production-domain.mjs',
  `${URL_}/api/health`,
  'resources.mjs',
  'deploy-web.mjs check ',
  'rm /repo/apps/web/dist',
  'plugins/generate.mjs',
  'web build',
  'deploy-web.mjs check-build ',
  'deploy-web.mjs deploy ',
  'verify-activation.mjs',
  'check-site-isolation.mjs',
  `${URL_}/chess-review`,
  'check-pricing-html.mjs',
]

test('正常发布：按顺序核对、构建、部署、核对线上，不迁移，不碰 jobs', async () => {
  const { io, calls, runs } = fakeIo()
  assert.equal(await release(io), SHA)
  const positions = ORDER.map((part) => at(calls, part))
  assert.deepEqual(
    positions,
    [...positions].sort((a, b) => a - b),
  )
  assert.equal(writes(calls).length, 1)
  assert.ok(!calls.some((call) => /migrate|check-rollback|jobs|sentry/.test(call)))
  for (const path of [...SMOKE_PATHS, ...CLOSED_PATHS]) assert.ok(calls.includes(URL_ + path), path)
  const verify = calls[at(calls, 'verify-activation.mjs')]
  for (const part of ['web', 'front', 'limiter'])
    assert.ok(verify.includes(`--${part} /tmp/manual-production-output-x/wrangler-${part}.ndjson`))
  assert.ok(calls.includes('rm /tmp/manual-production-output-x'))
  // 令牌只交给要用它的步骤，也不出现在命令行里
  for (const { call, env } of runs) {
    assert.equal(
      'CLOUDFLARE_API_TOKEN' in env,
      /resources\.mjs|deploy-web\.mjs|verify-activation\.mjs/.test(call),
      call,
    )
    assert.doesNotMatch(call, /secret-token/)
  }
})

test('与「Deploy production」工作流用同一套脚本、同一个先后，只少迁移与 jobs', () => {
  const workflow = readFileSync(join(ROOT, '.github/workflows/deploy-production.yml'), 'utf8')
  const commands = workflow
    .slice(workflow.indexOf('  deploy:\n'))
    .replaceAll(/^\s*#.*$/gm, '')
    .replaceAll('"', '')
    .replaceAll(/\s+/g, ' ')
  let last = -1
  // 其余几步是本机自己的写法：提交核对在工作流的 verify 任务里，冒烟在工作流里用浏览器
  for (const part of ORDER.filter((item) => !/^(git|verified|rm|https)/.test(item))) {
    const index = commands.indexOf(part.trimEnd(), last + 1)
    assert.ok(index > last, `工作流里没有按这个先后出现 ${part}：两边一起改`)
    last = index
  }
})

test('任一步失败就停：后面的步骤都不执行，部署之前失败时线上没有改动', async () => {
  for (const [index, part] of ORDER.entries()) {
    if (/^(git|verified|rm|https)/.test(part)) continue
    const { io, calls } = fakeIo({ fail: part })
    await assert.rejects(release(io), ReleaseError, part)
    for (const later of ORDER.slice(index + 1))
      assert.ok(!calls.some((call) => call.includes(later)), `${part} 失败后仍执行了 ${later}`)
    if (index < ORDER.indexOf('deploy-web.mjs deploy ')) assert.deepEqual(writes(calls), [], part)
  }
})

test('部署开始后失败：说明停在哪一步、线上是什么状态、怎么退回', async () => {
  for (const [options, stage, live] of [
    [{ fail: 'deploy-web.mjs deploy ' }, /「部署」/, /只更新了一部分/],
    [{ fail: 'verify-activation' }, /「核对线上版本」/, /线上已经是 a{40}/],
    [{ pages: { '/chess-review': 500 } }, /「逐页检查」.*\/chess-review 返回 500/, /线上已经是/],
    [{ pages: { '/admin': 200 } }, /\/admin 返回 200，应为 404/, /线上已经是/],
  ])
    await assert.rejects(release(fakeIo(options).io), (error) => {
      assert.match(error.message, stage)
      assert.match(error.message, live)
      assert.match(error.message, /--commit/)
      return true
    })
})

test('主程序没绑导入队列、绑错，或计数程序没有建它的迁移：构建后停下，不部署；退回也一样', async () => {
  assert.deepEqual(importQueueProblems(MAIN, LIMITER), [])
  const bind = (...bindings) => ({ main: { durable_objects: { bindings } } })
  for (const [options, message] of [
    [{ main: {} }, /主程序的 durable_objects/],
    [bind(COUNTER), /主程序的 durable_objects/],
    [bind(COUNTER, { ...QUEUE, script_name: 'acme-web-limiter' }), /主程序的 durable_objects/],
    [bind(COUNTER, QUEUE, { ...QUEUE, name: 'OTHER' }), /主程序的 durable_objects/],
    [
      { limiter: { ...LIMITER, migrations: LIMITER.migrations.slice(0, 1) } },
      /计数程序的 migrations/,
    ],
    [{ limiter: { name: LIMITER.name } }, /计数程序的 migrations/],
  ])
    for (const commit of [undefined, 'previous']) {
      const { io, calls } = fakeIo(options)
      await assert.rejects(release(io, { commit }), (error) => {
        assert.ok(error instanceof ReleaseError)
        assert.match(error.message, message)
        return true
      })
      at(calls, 'deploy-web.mjs check-build ')
      assert.deepEqual(writes(calls), [])
    }
})

test('退回旧提交：同样先核对 main 与 CI，在临时检出里用当前的发布工具发布，结束后删除', async () => {
  const { io, calls, runs, target } = fakeIo()
  assert.equal(await release(io, { commit: 'previous' }), OLD)
  assert.ok(at(calls, `verified ${OLD}`) < at(calls, 'git worktree add'))
  assert.notEqual(target(), '/repo')
  assert.ok(runs.every(({ cwd }) => cwd === target()))
  assert.ok(calls[at(calls, 'deploy-web.mjs deploy ')].startsWith('node /repo/scripts/deploy/'))
  assert.ok(at(calls, 'check-pricing-html.mjs') < at(calls, 'git worktree remove'))

  const failed = fakeIo({ fail: 'web build' })
  await assert.rejects(release(failed.io, { commit: 'previous' }), ReleaseError)
  assert.deepEqual(writes(failed.calls), [])
  at(failed.calls, 'git worktree remove')
})

test('没有经过验证的提交一律拒绝，退回也一样；环境里的绕过设置不起作用', async () => {
  for (const commit of [undefined, 'previous']) {
    const { io, calls } = fakeIo({ verified: false })
    await assert.rejects(
      release(io, { commit, env: PATHS }),
      /不在 main 上，或 main 的 CI 没有成功/,
    )
    assert.equal(calls.length, 2)
  }
  // 真实的入口：没有绕过参数
  for (const flag of ['--force', '--bypass=hotfix', '--skip-ci'])
    assert.equal(
      spawnSync(process.execPath, [
        join(ROOT, 'scripts/deploy/manual-production.project.mjs'),
        flag,
      ]).status,
      2,
    )
  const source = readFileSync(join(ROOT, 'scripts/deploy/manual-production.project.mjs'), 'utf8')
  assert.match(source, /checkCi\(sha, \{ phase: 'live', bypass: 'none' \}\)/)
  assert.doesNotMatch(source, /policyEnv|RELEASE_(PHASE|BYPASS)/)
})

test('带账号的提交、线上带账号的站：构建前拒绝', async () => {
  const enabled = fakeIo({ accounts: true })
  await assert.rejects(release(enabled.io), /带账号.*Deploy production/)
  for (const status of ['up', 'down']) {
    const live = fakeIo({ health: () => Response.json({ db: { status } }) })
    await assert.rejects(release(live.io), /会关掉登录/)
    assert.ok(!live.calls.some((call) => call.includes('build')))
  }
  // 首次上线：域名还没有站点
  for (const health of [
    () => {
      throw new TypeError('fetch failed')
    },
    () => new Response('not found', { status: 404 }),
  ])
    assert.equal(await release(fakeIo({ health }).io), SHA)
})

test('整站带不收录标记时照常通过', async () => {
  const { io } = fakeIo({ headers: { 'x-robots-tag': 'noindex, nofollow' } })
  assert.equal(await release(io), SHA)
})

test('缺凭据、有未提交改动、产物不是这次提交：不改动线上', async () => {
  for (const name of Object.keys(ENV)) {
    const { io, calls } = fakeIo()
    await assert.rejects(release(io, { env: { ...ENV, [name]: '' } }), new RegExp(name))
    assert.deepEqual(calls, [])
  }
  const dirty = fakeIo({ dirty: ' M README.md' })
  await assert.rejects(release(dirty.io), /未提交/)
  assert.deepEqual(dirty.calls, [])
  const stale = fakeIo({ built: false })
  await assert.rejects(release(stale.io), /不是 a{40} 的构建产物/)
  assert.deepEqual(writes(stale.calls), [])
})

test('仓库名取自 origin；用到的脚本都存在', () => {
  for (const remote of [
    'https://github.com/acme/app.git',
    'git@github.com:acme/app.git',
    'https://github.com/acme/app',
  ])
    assert.equal(repositoryOf(remote), 'acme/app')
  assert.throws(() => repositoryOf('https://example.com/acme/app'), ReleaseError)
  const source = readFileSync(join(ROOT, 'scripts/deploy/manual-production.project.mjs'), 'utf8')
  for (const [, path] of source.matchAll(/tool\(\s*'([^']+)'/g))
    assert.ok(existsSync(join(ROOT, 'scripts', path)), path)
})

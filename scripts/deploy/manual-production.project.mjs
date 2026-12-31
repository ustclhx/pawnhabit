#!/usr/bin/env node
// 不带账号的站（template.config.ts 的 auth.enabled: false）从本机发布生产。没有数据库和 jobs，所以没有迁移与 jobs 两步；
// 其余核对与「Deploy production」工作流用同一套脚本、同一个先后（manual-production.project.test.mjs 核对两边一致）。
// 带账号的提交、线上已经带账号的站一律拒绝，改用那个工作流。任一步失败立即停止，不再往下写。
// 用法（仓库根）：CLOUDFLARE_API_TOKEN、CLOUDFLARE_ACCOUNT_ID 放在环境变量里，gh 已登录；脚本不打印凭据。
//   node scripts/deploy/manual-production.project.mjs                  发布当前提交
//   node scripts/deploy/manual-production.project.mjs --commit <提交>   发布或退回到指定提交
// 两种写法都在按完整提交号新建的临时检出里安装、构建和部署，结束后删除。同一台机器同时只能有一次发布；只从这一台机器发。
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { isMain } from '../lib/is-main.mjs'
import { parseJsonc } from '../production/check-wrangler-envs.mjs'
import { checkCi, isOnMainViaGit } from '../production/release-policy.mjs'
import { accountsEnabled } from './accounts.mjs'
import { acquireReleaseLock } from './release-lock.project.mjs'

/** 首个可发布的版本就有的页面；以后新增的不加进来，否则退回旧提交会误报（新页面由站点地图核对覆盖） */
export const SMOKE_PATHS = [
  '/',
  '/chess-review',
  '/chess-weakness-report',
  '/blunder-puzzles',
  '/robots.txt',
  '/sitemap.xml',
  '/llms.txt',
]
/** 抽查：不带账号的站上必须是 404 */
export const CLOSED_PATHS = ['/login', '/account', '/app', '/admin', '/api/auth/get-session']

const CREDENTIALS = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']

export class ReleaseError extends Error {}

const IMPORT_QUEUE_CLASS = 'ImportQueue'

/**
 * 按用户名导入要靠计数程序里的全站队伍：主程序恰好绑定一次，计数程序的迁移里建过这个类。缺一样时线上的导入一律失败。
 * 核对的是构建产物。不带账号的提交都在加入队伍之后，退回也不需要例外（带账号的旧提交走 deploy-web.mjs，不查这一项）。
 */
export function importQueueProblems(main, limiter) {
  const problems = []
  const bindings = (main.durable_objects?.bindings ?? []).filter(
    ({ name, class_name }) => name === 'IMPORT_QUEUE' || class_name === IMPORT_QUEUE_CLASS,
  )
  const expected = {
    name: 'IMPORT_QUEUE',
    class_name: IMPORT_QUEUE_CLASS,
    script_name: limiter.name,
  }
  if (!limiter.name || !isDeepStrictEqual(bindings, [expected]))
    problems.push(`主程序的 durable_objects.bindings 应恰好有一条 ${JSON.stringify(expected)}`)
  if (!limiter.migrations?.some((item) => item.new_sqlite_classes?.includes(IMPORT_QUEUE_CLASS)))
    problems.push(`计数程序的 migrations 里没有新建 ${IMPORT_QUEUE_CLASS} 的一条`)
  return problems
}

/** origin 地址里的 owner/repo */
export function repositoryOf(remote) {
  const name = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(remote)?.[1]
  if (!name) throw new ReleaseError('origin 不是 GitHub 仓库地址，查不了 CI 结果')
  return name
}

export const defaultIo = {
  /** 子进程继承输出，非零退出码即抛错。发布令牌只传给用得到的步骤，安装和构建拿不到 */
  run(command, args, { cwd, env }) {
    const inherited = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !CREDENTIALS.includes(name)),
    )
    const result = spawnSync(command, args, {
      stdio: 'inherit',
      cwd,
      env: { ...inherited, ...env },
    })
    if (result.status !== 0)
      throw new ReleaseError(`${command} ${args.slice(0, 3).join(' ')} … 退出码 ${result.status}`)
  },
  git: (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim(),
  /** 与工作流同一条规则：在 main 历史上，且 main 的 CI 成功。固定按上线后的规则，不读环境里的绕过设置 */
  async verified(sha, root) {
    process.chdir(root)
    process.env.GITHUB_REPOSITORY = repositoryOf(
      defaultIo.git(['remote', 'get-url', 'origin'], root),
    )
    return (
      (await isOnMainViaGit(sha)) && (await checkCi(sha, { phase: 'live', bypass: 'none' })) === 0
    )
  },
  accounts: accountsEnabled,
  /** 生产地址只写在目标提交的配置里，是不是占位值、与域名是否一致由 check-production-domain.mjs 核对 */
  productionUrl: (target) =>
    parseJsonc(readFileSync(join(target, 'apps/web/wrangler.jsonc'), 'utf8')).env?.production?.vars
      ?.APP_URL ?? '',
  exists: existsSync,
  readJson: (path) => JSON.parse(readFileSync(path, 'utf8')),
  remove: (path) => rmSync(path, { recursive: true, force: true }),
  temp: (name) => realpathSync(mkdtempSync(join(tmpdir(), name))),
  /** 锁放在各工作树共用的 git 目录 */
  lock: (root, sha) =>
    acquireReleaseLock(
      join(
        defaultIo.git(['rev-parse', '--path-format=absolute', '--git-common-dir'], root),
        'manual-production.lock',
      ),
      sha,
    ),
  fetch: (url) =>
    fetch(url, {
      cache: 'no-store',
      headers: { accept: 'text/html,*/*' },
      signal: AbortSignal.timeout(20_000),
    }),
  log: (line) => console.log(line),
}

/** `root` 是发布工具所在的检出，`commit` 不填时发布它的当前提交。 */
export async function releaseProduction({ root, env, commit = 'HEAD', io = defaultIo }) {
  for (const name of CREDENTIALS) if (!env[name]) throw new ReleaseError(`没有设置 ${name}`)
  const sha = io.git(['rev-parse', '--verify', '--end-of-options', `${commit}^{commit}`], root)
  const unlock = io.lock(root, sha)
  try {
    if (io.git(['status', '--porcelain'], root) !== '')
      throw new ReleaseError('工作区有未提交的改动，先提交再发布')
    io.git(['fetch', '--quiet', 'origin', 'main'], root)
    if (!(await io.verified(sha, root)))
      throw new ReleaseError(`${sha} 不在 main 上，或 main 的 CI 没有成功，不能发布`)
    const credentials = Object.fromEntries(CREDENTIALS.map((name) => [name, env[name]]))
    return await inCheckout({ root, sha, io }, (target) =>
      publish({ root, target, sha, credentials, io }),
    )
  } finally {
    unlock()
  }
}

/** 在该提交的临时检出里执行，结束后删除。原工作区之后的改动进不了构建 */
async function inCheckout({ root, sha, io }, action) {
  const parent = io.temp('manual-production-target-')
  const target = join(parent, 'checkout')
  try {
    io.git(['worktree', 'add', '--detach', target, sha], root)
    try {
      io.run('pnpm', ['install', '--frozen-lockfile'], { cwd: target })
      return await action(target)
    } finally {
      io.git(['worktree', 'remove', '--force', target], root)
    }
  } finally {
    io.remove(parent)
  }
}

/** 线上是带账号的站时停下：发上去会把登录关掉。连不上或没有健康接口（首次上线、站点坏了要退回）不拦 */
async function refuseAccountSite(url, io) {
  let status
  try {
    status = (await (await io.fetch(`${url}/api/health`)).json())?.db?.status
  } catch {
    io.log('线上健康接口没有可用的回应，按首次上线或修复处理')
    return
  }
  if (status !== undefined && status !== 'disabled')
    throw new ReleaseError(
      '线上的站带账号和数据库，用这个脚本发布会关掉登录；请用「Deploy production」工作流',
    )
}

async function publish({ root, target, sha, credentials, io }) {
  if (io.accounts(target) !== false)
    throw new ReleaseError(
      `${sha} 带账号，需要数据库迁移和 jobs；请用「Deploy production」工作流发布`,
    )
  const url = io.productionUrl(target)
  const web = join(target, 'apps/web')
  /** 发布工具取自当前检出，工作目录是要发布的检出 */
  const tool = (path, args = [], extra = {}) =>
    io.run('node', [join(root, 'scripts', path), ...args], { cwd: target, env: extra })
  const deployWeb = (command, args = []) =>
    tool(
      'deploy/deploy-web.mjs',
      [command, '--env', 'production', '--url', url, ...args, '--root', target],
      credentials,
    )

  io.log(`准备发布 ${sha}`)
  tool('production/check-production-domain.mjs', ['--root', target], { PRODUCTION_URL: url })
  await refuseAccountSite(url, io)
  tool('deploy/resources.mjs', ['--env', 'production', '--root', target], credentials)
  deployWeb('check')

  io.run('node', ['scripts/plugins/generate.mjs'], { cwd: target })
  io.run('pnpm', ['--filter', '@pawnhabit/web', 'build'], {
    cwd: target,
    env: {
      CLOUDFLARE_ENV: 'production',
      WRANGLER_DEPLOY_CONFIG: 'wrangler.deploy.json',
      // 不指定版本：构建自己读这个检出的提交号，下面据此核对
      APP_VERSION: '',
    },
  })
  // 主程序与前置构建时各自写下版本（apps/web/scripts/app-version.ts）；名称、路由与绑定由 check-build 核对
  for (const [part, record] of [
    ['server', 'version.json'],
    ['front', 'version.json'],
    ['limiter', 'wrangler.json'],
  ])
    if (!io.exists(join(web, 'dist', part, record)))
      throw new ReleaseError(`缺少构建产物 dist/${part}/${record}`)
  for (const part of ['server', 'front']) {
    const { version } = io.readJson(join(web, 'dist', part, 'version.json'))
    if (version !== sha)
      throw new ReleaseError(`dist/${part} 是 ${version} 的构建产物，应为 ${sha}`)
  }
  deployWeb('check-build')
  const built = (part) => io.readJson(join(web, 'dist', part, 'wrangler.json'))
  const missing = importQueueProblems(built('server'), built('limiter'))
  if (missing.length) throw new ReleaseError(`导入队列没有配好，没有部署：${missing.join('；')}`)

  // Wrangler 会追加输出，每次发布单独建目录，避免读到上次部署的记录
  const output = io.temp('manual-production-output-')
  let stage = '部署'
  try {
    // 计数程序最先；主程序与前置的先后按域名现在归谁决定，每步确认健康后才走下一步
    deployWeb('deploy', ['--sha', sha, '--output-dir', output])
    stage = '核对线上版本'
    tool(
      'deploy/verify-activation.mjs',
      [
        ...['web', 'front', 'limiter'].flatMap((part) => [
          `--${part}`,
          join(output, `wrangler-${part}.ndjson`),
        ]),
        '--health',
        `${url}/api/health`,
        '--sha',
        sha,
        '--web-config',
        join(web, 'dist/server/wrangler.json'),
        '--root',
        target,
      ],
      credentials,
    )
    // 站点隔离与定价页核对的是目标提交自己的配置与页面，脚本也取自目标提交
    stage = '核对站点地址'
    io.run('node', ['scripts/deploy/check-site-isolation.mjs', 'production', url], { cwd: target })
    stage = '逐页检查'
    for (const [paths, expected] of [
      [SMOKE_PATHS, 200],
      [CLOSED_PATHS, 404],
    ])
      for (const path of paths) {
        const { status } = await io.fetch(`${url}${path}`)
        if (status !== expected) throw new ReleaseError(`${path} 返回 ${status}，应为 ${expected}`)
      }
    stage = '核对定价页'
    io.run('node', ['scripts/deploy/check-pricing-html.mjs', url, sha], { cwd: target })
  } catch (cause) {
    const live =
      stage === '部署'
        ? '线上可能只更新了一部分，以上面的部署输出为准'
        : `线上已经是 ${sha}，但没有通过检查`
    throw new ReleaseError(
      `在「${stage}」这一步停下：${cause.message}\n${live}。修好后重跑，或用 --commit <上一个正常的提交> 退回。`,
      { cause },
    )
  } finally {
    io.remove(output)
  }
  io.log(`已发布 ${sha}`)
  return sha
}

if (isMain(import.meta.url)) {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  let options
  try {
    options = parseArgs({ options: { commit: { type: 'string' } } }).values
  } catch {
    console.error('用法：node scripts/deploy/manual-production.project.mjs [--commit <提交>]')
    process.exit(2)
  }
  releaseProduction({ root, env: process.env, commit: options.commit }).catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { run } from './resources.mjs'

const DEPLOY = 'wrangler.deploy.json'

/** 一份检出：jobs 要用队列和 KV，web 只有不带账号的站需要的绑定 */
function checkout(t, template) {
  const root = mkdtempSync(join(tmpdir(), 'resources-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const write = (app, file, value) => {
    mkdirSync(join(root, 'apps', app), { recursive: true })
    writeFileSync(join(root, 'apps', app, file), JSON.stringify(value))
  }
  write('web', 'wrangler.jsonc', {
    name: 'web',
    env: { production: { name: 'acme-web-production', vars: { APP_URL: 'https://acme.dev' } } },
  })
  write('jobs', 'wrangler.jsonc', {
    name: 'jobs',
    env: {
      production: {
        name: 'acme-jobs-production',
        kv_namespaces: [{ binding: 'CACHE', id: '0'.repeat(32) }],
      },
    },
  })
  // 上一次留下的部署配置
  for (const app of ['web', 'jobs']) write(app, DEPLOY, { stale: true })
  if (template !== undefined) writeFileSync(join(root, 'template.config.ts'), template)
  return root
}

async function resolve(root) {
  const lines = []
  const log = (line) => lines.push(line)
  const code = await run({
    root,
    argv: ['--env', 'production'],
    env: {},
    fetch: () => assert.fail('不该联网'),
    log,
    error: log,
  })
  return { code, output: lines.join('\n') }
}

test('不带账号的提交：只解析 web，不要求 jobs 的资源，旧的 jobs 部署配置也删掉', async (t) => {
  const root = checkout(t, 'export default { auth: { enabled: false } }')
  const { code, output } = await resolve(root)
  assert.equal(code, 0, output)
  const web = JSON.parse(readFileSync(join(root, 'apps/web', DEPLOY), 'utf8'))
  assert.equal(web.env.production.name, 'acme-web-production')
  assert.equal(existsSync(join(root, 'apps/jobs', DEPLOY)), false)
})

test('带账号的提交与没有这项配置的旧提交：jobs 的资源没解析出来就停，不写部署配置', async (t) => {
  for (const auth of ['{ enabled: true }', '{}']) {
    const root = checkout(t, `export default { auth: ${auth} }`)
    const { code, output } = await resolve(root)
    assert.equal(code, 1, output)
    for (const app of ['web', 'jobs'])
      assert.equal(existsSync(join(root, 'apps', app, DEPLOY)), false)
  }
})

test('读不出带不带账号：停下并说明，不留旧的部署配置', async (t) => {
  for (const template of [undefined, 'throw new Error("secret")']) {
    const root = checkout(t, template)
    const { code, output } = await resolve(root)
    assert.equal(code, 1)
    assert.match(output, /读不出 template\.config\.ts 的 auth\.enabled/)
    assert.doesNotMatch(output, /secret/)
    assert.equal(existsSync(join(root, 'apps/web', DEPLOY)), false)
  }
})

test('清单读取首次断线、之后挂起：限时停下，不进入创建', { timeout: 10_000 }, async (t) => {
  const root = checkout(t, 'export default { auth: { enabled: true } }')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const sent = []
  const lines = []
  const log = (line) => lines.push(line)
  t.mock.method(console, 'error', log)
  let code
  const running = run({
    root,
    argv: ['--env', 'production', '--apply', '--allow-production'],
    env: { CLOUDFLARE_API_TOKEN: 'tok', CLOUDFLARE_ACCOUNT_ID: 'acct' },
    fetch: async (_input, { method, signal }) => {
      sent.push(method)
      if (sent.length === 1) throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } })
      return new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason)),
      )
    },
    log,
    error: log,
  }).then((value) => {
    code = value
  })
  while (code === undefined) {
    await new Promise((resolve) => setImmediate(resolve))
    t.mock.timers.tick(15_000)
  }
  await running
  assert.equal(code, 1)
  assert.deepEqual(sent, ['GET', 'GET', 'GET'])
  assert.match(lines.join('\n'), /请求超时/)
})

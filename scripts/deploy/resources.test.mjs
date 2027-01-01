import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { run } from './resources.mjs'
import { fakeCloudflare } from './test-fixtures.mjs'

const DEPLOY = 'wrangler.deploy.json'

/** 一份检出：jobs 要用队列和 KV，web 只有不带账号的站需要的绑定 */
function checkout(t, template, jobsBindings = {}) {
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
        ...jobsBindings,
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

for (const [kind, path] of [
  ['KV', '/storage/kv/namespaces'],
  ['R2', '/r2/buckets'],
  ['Queues', '/queues'],
  ['Hyperdrive', '/hyperdrive/configs'],
])
  for (const [problem, body, reason] of [
    ['正文残缺', () => '{"success":true,"result":', '返回内容不完整或格式不对'],
    [
      '空页但还有后续',
      // R2 靠游标表示还有下一页；同一个游标给两次就是读不下去
      (r2) =>
        JSON.stringify({
          success: true,
          result: r2 ? { buckets: [] } : [],
          result_info: r2 ? { cursor: 'more' } : { total_count: 1 },
        }),
      '分页',
    ],
    // R2 按游标翻页，下面两种只有页码分页有
    ...(kind === 'R2'
      ? []
      : [
          [
            '第二页重复回送第一页',
            () =>
              JSON.stringify({
                success: true,
                result: [{ id: 'a', name: 'a', title: 'a', queue_id: 'a', queue_name: 'a' }],
                result_info: { page: 1, total_count: 2 },
              }),
            '分页',
          ],
          [
            '总数类型不对',
            () => '{"success":true,"result":[],"result_info":{"page":1,"total_count":"2"}}',
            '分页信息不对',
          ],
          [
            '页大小超过请求值',
            () => '{"success":true,"result":[],"result_info":{"page":1,"per_page":1001}}',
            '分页信息不对',
          ],
        ]),
    [
      '名称是空白',
      (r2) =>
        JSON.stringify({
          success: true,
          result: r2
            ? { buckets: [{ name: ' ' }] }
            : [{ id: ' ', name: ' ', title: ' ', queue_id: ' ', queue_name: ' ' }],
        }),
      '返回内容不完整或格式不对',
    ],
  ])
    test(`${kind} 清单${problem}：--apply 停下，不创建任何资源`, async (t) => {
      const root = checkout(t, 'export default { auth: { enabled: true } }', {
        hyperdrive: [{ binding: 'HYPERDRIVE', id: '0'.repeat(32) }],
        r2_buckets: [{ binding: 'FILES', bucket_name: 'acme-files-production' }],
        queues: { producers: [{ binding: 'EMAIL', queue: 'acme-email-production' }] },
      })
      const fake = fakeCloudflare()
      const methods = []
      const lines = []
      const log = (line) => lines.push(line)
      const code = await run({
        root,
        argv: ['--env', 'production', '--apply', '--allow-production'],
        env: { CLOUDFLARE_API_TOKEN: 'tok', CLOUDFLARE_ACCOUNT_ID: 'acct' },
        fetch: async (input, init) => {
          methods.push(init.method)
          return new URL(input).pathname.endsWith(path)
            ? new Response(body(kind === 'R2'), { status: 200 })
            : fake.fetch(input, init)
        },
        log,
        error: log,
      })
      assert.equal(code, 1, lines.join('\n'))
      assert.match(lines.join('\n'), new RegExp(`${kind} 列表失败：${reason}`))
      assert.ok(methods.every((method) => method === 'GET'))
    })

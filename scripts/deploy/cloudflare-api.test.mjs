import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { test } from 'node:test'
import {
  CloudflareApiError,
  createCloudflareApi,
  originFromConnectionString,
} from './cloudflare-api.mjs'
import { fakeCloudflare } from './test-fixtures.mjs'

const SECRET_URL = 'postgres://app:s3cr%40t-pass@db.example.com:6543/pawnhabit_staging'
const api = (fake) => createCloudflareApi({ token: 'tok', accountId: 'acct', fetch: fake.fetch })

test('lists walk every page for page- and cursor-based endpoints', async () => {
  const fake = fakeCloudflare({
    kv: Array.from({ length: 5 }, (_, i) => ({ id: `k${i}`, title: `kv-${i}` })),
    r2: Array.from({ length: 5 }, (_, i) => ({ name: `bucket-${i}` })),
    queue: Array.from({ length: 3 }, (_, i) => ({ queue_id: `q${i}`, queue_name: `queue-${i}` })),
    hyperdrive: [{ id: 'h0', name: 'hd' }],
  })
  const client = api(fake)
  assert.deepEqual(
    (await client.list('kv')).map((item) => item.name),
    [0, 1, 2, 3, 4].map((i) => `kv-${i}`),
  )
  assert.deepEqual((await client.list('r2')).at(-1), { id: 'bucket-4', name: 'bucket-4' })
  assert.deepEqual(
    await client.list('queue'),
    [0, 1, 2].map((i) => ({ id: `q${i}`, name: `queue-${i}` })),
  )
  assert.deepEqual(await client.list('hyperdrive'), [{ id: 'h0', name: 'hd' }])
  assert.equal(fake.calls.filter((call) => call.kind === 'kv').length, 3)
  assert.equal(fake.calls.filter((call) => call.kind === 'r2').length, 3)
  assert.match(fake.calls[0].path, /^\/client\/v4\/accounts\/acct\/storage\/kv\/namespaces$/)
  assert.equal(fake.calls[0].headers.authorization, 'Bearer tok')
})

test('lists keep duplicate names so the caller can refuse to pick one', async () => {
  const fake = fakeCloudflare({
    hyperdrive: [
      { id: 'h1', name: 'hyperdrive-staging' },
      { id: 'h2', name: 'other' },
      { id: 'h3', name: 'hyperdrive-staging' },
    ],
  })
  const same = (await api(fake).list('hyperdrive')).filter(
    (item) => item.name === 'hyperdrive-staging',
  )
  assert.deepEqual(
    same.map((item) => item.id),
    ['h1', 'h3'],
  )
})

test('creates use the documented request bodies', async () => {
  const fake = fakeCloudflare()
  const client = api(fake)
  assert.equal((await client.create('kv', 'cache-staging')).name, 'cache-staging')
  assert.deepEqual(await client.create('r2', 'files-staging'), {
    id: 'files-staging',
    name: 'files-staging',
  })
  assert.ok((await client.create('queue', 'email-staging')).id)
  const bodies = fake.calls.map((call) => call.body)
  assert.deepEqual(bodies, [
    { title: 'cache-staging' },
    { name: 'files-staging' },
    { queue_name: 'email-staging' },
  ])
})

test('403 becomes a missing-permission error with status and codes only', async () => {
  const fake = fakeCloudflare({}, { deny: { 'queue:create': 403, 'kv:list': 403 } })
  const client = api(fake)
  await assert.rejects(client.create('queue', 'email-staging'), (error) => {
    assert.ok(error instanceof CloudflareApiError)
    assert.equal(error.status, 403)
    assert.deepEqual(error.codes, [10000])
    assert.match(error.message, /缺少「Queues Write」权限/)
    assert.doesNotMatch(error.message, /secret body echo/)
    return true
  })
  await assert.rejects(client.list('kv'), /Workers KV Storage Read/)
  // 已存在同名 KV 时 400：保留状态与错误码
  const dup = fakeCloudflare({ kv: [{ id: 'k', title: 'cache-staging' }] })
  await assert.rejects(api(dup).create('kv', 'cache-staging'), /HTTP 400，Cloudflare 错误码 10014/)
})

test('hyperdrive create puts the connection string only in the request body', async () => {
  const fake = fakeCloudflare()
  const client = api(fake)
  const plain = await client.create('hyperdrive', 'hyperdrive-staging', {
    connectionString: SECRET_URL,
  })
  const cached = await client.create('hyperdrive', 'hyperdrive-cached-staging', {
    connectionString: SECRET_URL,
    cached: true,
  })
  assert.deepEqual(Object.keys(plain).sort(), ['id', 'name'])
  assert.doesNotMatch(JSON.stringify([plain, cached]), /s3cr|db\.example/)
  const [first, second] = fake.calls.map((call) => call.body)
  assert.deepEqual(first.origin, {
    scheme: 'postgres',
    host: 'db.example.com',
    port: 6543,
    database: 'pawnhabit_staging',
    user: 'app',
    password: 's3cr@t-pass',
  })
  assert.deepEqual(first.caching, { disabled: true })
  assert.deepEqual(second.caching, { disabled: false, max_age: 60 })
  for (const call of fake.calls) assert.doesNotMatch(call.path + call.query, /s3cr/)

  const failing = fakeCloudflare({}, { deny: { 'hyperdrive:create': 403 } })
  await assert.rejects(
    api(failing).create('hyperdrive', 'hd', { connectionString: SECRET_URL }),
    (error) => {
      assert.match(error.message, /Hyperdrive Write/)
      assert.doesNotMatch(error.message, /s3cr|db\.example|app:/)
      return true
    },
  )
})

test('connection string errors never echo the input', () => {
  for (const value of ['not a url s3cr', 'mysql://u:s3cr@h/db', 'postgres://u@h/db', undefined])
    assert.throws(
      () => originFromConnectionString(value),
      (error) => !String(error.message).includes('s3cr'),
    )
  assert.equal(originFromConnectionString('postgresql://u:p@h/d').port, 5432)
})

test('network failures keep only the error category', async () => {
  const client = createCloudflareApi({
    token: 'tok',
    accountId: 'acct',
    sleep: async () => {},
    log: () => {},
    fetch: async () => {
      throw new TypeError('fetch failed for https://api.cloudflare.com?token=tok', {
        cause: { code: 'ENOTFOUND' },
      })
    },
  })
  await assert.rejects(client.list('kv'), (error) => {
    assert.match(error.message, /ENOTFOUND/)
    assert.doesNotMatch(error.message, /tok/)
    return true
  })
  assert.throws(() => createCloudflareApi({ token: '', accountId: 'a' }), /CLOUDFLARE_API_TOKEN/)
})

const reset = () => new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } })

/** 前 `drops` 次断线，之后交给假接口；记录发出的方法、等待时间与重试提示。 */
function flaky(drops, { fake = fakeCloudflare(), error = reset } = {}) {
  const sent = []
  const waits = []
  const lines = []
  const client = createCloudflareApi({
    token: 'tok',
    accountId: 'acct',
    fetch: async (input, init) => {
      sent.push(init.method)
      if (sent.length <= drops) throw error()
      return fake.fetch(input, init)
    },
    sleep: async (ms) => waits.push(ms),
    log: (line) => lines.push(line),
  })
  return { client, sent, waits, lines }
}

test('a dropped read is sent again and each retry prints only the error code', async () => {
  const fake = () => fakeCloudflare({ kv: [{ id: 'k', title: 'cache' }] })
  // 异常消息里放进请求内容，重试提示不能带出来
  const once = flaky(1, {
    fake: fake(),
    error: () =>
      new TypeError('fetch failed for /accounts/acct?token=tok secret-body', {
        cause: { code: 'ECONNRESET' },
      }),
  })
  assert.deepEqual(await once.client.list('kv'), [{ id: 'k', name: 'cache' }])
  assert.deepEqual(once.sent, ['GET', 'GET'])
  assert.deepEqual(once.waits, [1_000])
  assert.deepEqual(once.lines, ['Cloudflare 读取断线（ECONNRESET），第 2/3 次尝试'])

  const connect = flaky(2, {
    fake: fake(),
    error: () => new TypeError('fetch failed', { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } }),
  })
  assert.equal((await connect.client.list('kv')).length, 1)
  assert.equal(connect.sent.length, 3)
})

test('three drops report the original error', async () => {
  const { client, sent, lines } = flaky(3)
  await assert.rejects(client.currentDeployment('web'), {
    message: 'Worker 部署 列表失败：网络错误（ECONNRESET）',
  })
  assert.equal(sent.length, 3)
  assert.equal(lines.length, 2)
})

test('no retry when the time left would not cover the wait', async () => {
  const { client, sent, waits, lines } = flaky(1)
  await assert.rejects(client.currentDeployment('web', { timeoutMs: 500 }), /ECONNRESET/)
  assert.equal(sent.length, 1)
  assert.deepEqual([waits, lines], [[], []])
})

test('a wait that runs past the deadline sends nothing more', async () => {
  let clock = 0
  let calls = 0
  const client = createCloudflareApi({
    token: 'tok',
    accountId: 'acct',
    now: () => clock,
    sleep: async () => {
      clock += 1_101
    },
    log: () => {},
    fetch: async () => {
      calls += 1
      throw reset()
    },
  })
  await assert.rejects(client.currentDeployment('web', { timeoutMs: 1_100 }), {
    message: 'Worker 部署 列表失败：请求超时',
  })
  assert.equal(calls, 1)
})

const KINDS = ['kv', 'r2', 'queue', 'hyperdrive']
const settle = () => new Promise((resolve) => setImmediate(resolve))

for (const stage of ['response', 'body'])
  test(`every resource list send is cut at 15 seconds while waiting for the ${stage}`, {
    timeout: 5_000,
  }, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    for (const kind of KINDS) {
      const signals = []
      const client = createCloudflareApi({
        token: 'tok',
        accountId: 'acct',
        sleep: async () => {},
        log: () => {},
        fetch: async (_input, { signal }) => {
          signals.push(signal)
          const aborted = new Promise((_resolve, reject) =>
            signal.addEventListener('abort', () => reject(signal.reason)),
          )
          if (stage === 'response') {
            if (signals.length === 1) throw reset()
            return aborted
          }
          return { ok: true, status: 200, json: () => aborted }
        },
      })
      const failed = assert.rejects(client.list(kind), /请求超时/)
      const sends = stage === 'response' ? 3 : 1
      for (let i = 0; i < 3; i += 1) {
        await settle()
        t.mock.timers.tick(15_000)
      }
      await failed
      // 已经收到响应后读正文超时不重发
      assert.equal(signals.length, sends, kind)
    }
  })

test('a redirect is reported as the status received and is not followed or resent', async (t) => {
  const hits = []
  const server = createServer((request, response) => {
    hits.push(request.url)
    if (request.url === '/target') return request.socket.destroy()
    response.writeHead(302, { location: '/target' }).end()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const lines = []
  const client = createCloudflareApi({
    token: 'tok',
    accountId: 'acct',
    base: `http://127.0.0.1:${server.address().port}`,
    sleep: async () => {},
    log: (line) => lines.push(line),
  })
  for (const run of [() => client.currentDeployment('web'), () => client.list('kv')]) {
    hits.length = 0
    await assert.rejects(run(), /HTTP 302/)
    assert.equal(hits.length, 1)
  }
  assert.deepEqual(lines, [])
})

test('client-side error codes are sent once without a retry line', async () => {
  for (const code of ['UND_ERR_INVALID_ARG', 'UND_ERR_DESTROYED', 'EACCES']) {
    const { client, sent, waits, lines } = flaky(1, {
      error: () => new TypeError('fetch failed', { cause: { code } }),
    })
    await assert.rejects(client.list('kv'), new RegExp(code))
    assert.equal(sent.length, 1, code)
    assert.deepEqual([waits, lines], [[], []])
  }
})

test('HTTP statuses, bad bodies, writes and non-network errors are sent once', async () => {
  const denied = flaky(0, { fake: fakeCloudflare({}, { deny: { 'kv:list': 403 } }) })
  await assert.rejects(denied.client.list('kv'), /HTTP 403/)
  assert.equal(denied.sent.length, 1)

  for (const status of [404, 500, 200]) {
    let calls = 0
    const client = createCloudflareApi({
      token: 'tok',
      accountId: 'acct',
      fetch: async () => {
        calls += 1
        return new Response('not json', { status })
      },
    })
    await assert.rejects(client.currentDeployment('web'), CloudflareApiError)
    assert.equal(calls, 1)
  }

  for (const [kind, options] of [
    ['kv', {}],
    ['r2', {}],
    ['queue', {}],
    ['hyperdrive', { connectionString: SECRET_URL }],
  ]) {
    const write = flaky(1)
    await assert.rejects(write.client.create(kind, 'name', options), /ECONNRESET/)
    assert.deepEqual(write.sent, ['POST'])
    assert.deepEqual(write.lines, [])
  }

  const broken = flaky(1, { error: () => new TypeError('invalid header') })
  await assert.rejects(broken.client.list('kv'), /TypeError/)
  assert.equal(broken.sent.length, 1)
})

test('a valid body that arrives after the deadline counts as a timeout', async () => {
  let clock = 0
  let calls = 0
  const client = createCloudflareApi({
    token: 'tok',
    accountId: 'acct',
    now: () => clock,
    sleep: async () => {
      clock += 1_000
    },
    log: () => {},
    fetch: async () => {
      calls += 1
      if (calls === 1) throw reset()
      return {
        ok: true,
        status: 200,
        json: async () => {
          clock = 1_101
          return { success: true, result: { deployments: [] } }
        },
      }
    },
  })
  await assert.rejects(client.currentDeployment('web', { timeoutMs: 1_100 }), {
    message: 'Worker 部署 列表失败：请求超时',
  })
  assert.equal(calls, 2)
})

for (const [name, respond] of [
  ['a hanging body', (response) => response.write('{"errors":')],
  ['a body with a malformed error list', (response) => response.end('{"errors":{}}')],
])
  test(`a redirect with ${name} still reports its status`, { timeout: 5_000 }, async (t) => {
    let hits = 0
    const server = createServer((_request, response) => {
      hits += 1
      response.writeHead(302, { location: '/target' })
      respond(response)
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    t.after(() => {
      server.closeAllConnections()
      server.close()
    })
    const client = createCloudflareApi({
      token: 'tok',
      accountId: 'acct',
      base: `http://127.0.0.1:${server.address().port}`,
    })
    await assert.rejects(client.currentDeployment('web', { timeoutMs: 2_000 }), {
      message: 'Worker 部署 列表失败：HTTP 302',
    })
    assert.equal(hits, 1)
  })

const ok = (body) => async () => new Response(body, { status: 200 })
/** 正文发到一半连接断开 */
const cutBody = async () =>
  new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"success":true,"result":['))
        controller.error(new TypeError('terminated', { cause: { code: 'ECONNRESET' } }))
      },
    }),
    { status: 200 },
  )

for (const kind of KINDS)
  test(`${kind} list: only a valid empty array means nothing exists`, async () => {
    const wrap = (list) => JSON.stringify({ success: true, result: list })
    const shaped = (list) => wrap(kind === 'r2' ? { buckets: list } : list)
    const read = (fetch) =>
      createCloudflareApi({ token: 'tok', accountId: 'acct', fetch }).list(kind)
    assert.deepEqual(await read(ok(shaped([]))), [])
    for (const fetch of [
      cutBody,
      ok(''),
      ok('<html>'),
      ok('{"success":true}'),
      ok(wrap(null)),
      ok(wrap({})),
      ok(shaped([null])),
      ok(shaped([{}])),
    ]) {
      let calls = 0
      await assert.rejects(
        read((...args) => {
          calls += 1
          return fetch(...args)
        }),
        /列表失败：返回内容不完整或格式不对/,
      )
      assert.equal(calls, 1)
    }
  })

const named = (kind, name, id = name) =>
  ({
    kv: { id, title: name },
    r2: { name },
    queue: { queue_id: id, queue_name: name },
    hyperdrive: { id, name },
  })[kind]
const pageOf = (kind, names, info) =>
  JSON.stringify({
    success: true,
    result:
      kind === 'r2'
        ? { buckets: names.map((n) => named(kind, n)) }
        : names.map((n) => named(kind, n)),
    result_info: info,
  })

/** 依次返回 `pages`，记录实际发出的查询串。 */
function paged(pages) {
  const queries = []
  const client = createCloudflareApi({
    token: 'tok',
    accountId: 'acct',
    fetch: async (input) => {
      queries.push(new URL(input).search)
      return new Response(pages[queries.length - 1], { status: 200 })
    },
  })
  return { client, queries }
}

for (const kind of ['kv', 'queue', 'hyperdrive']) {
  const page = (names, total_count) => pageOf(kind, names, { per_page: 20, total_count })

  test(`${kind} list: short and empty pages are followed while the totals say more`, async () => {
    const short = paged([page(['a'], 2), page(['b'], 2)])
    assert.deepEqual(
      (await short.client.list(kind)).map((item) => item.name),
      ['a', 'b'],
    )
    assert.equal(short.queries.length, 2)

    for (const pages of [
      [page([], 1)],
      [page(['a'], 2), page([], 2)],
      // 后一页改口说没有了，仍以说过的总数为准
      [page(['a'], 3), page([], 1)],
      [page(['a', 'b'], 1)],
    ]) {
      const { client, queries } = paged(pages)
      await assert.rejects(client.list(kind), /列表失败：分页不完整/)
      assert.equal(queries.length, pages.length)
    }
  })
}

test('queue list: total_pages alone also keeps the walk going', async () => {
  const page = (names) => pageOf('queue', names, { per_page: 500, total_pages: 2 })
  const done = paged([page(['a']), page(['b'])])
  assert.equal((await done.client.list('queue')).length, 2)
  await assert.rejects(paged([page([])]).client.list('queue'), /分页不完整/)
})

test('r2 list follows the cursor through empty pages and ignores the bucket total', async () => {
  const page = (names, cursor) => pageOf('r2', names, { cursor, total_count: 9 })
  const { client, queries } = paged([page([], 'one'), page(['a'], 'two'), page(['b'])])
  assert.deepEqual(
    (await client.list('r2')).map((item) => item.name),
    ['a', 'b'],
  )
  assert.match(queries[1], /cursor=one/)
  assert.match(queries[2], /cursor=two/)

  for (const pages of [
    [page([], 'one'), page([], 'one')],
    [page([], 7)],
    [page([], 'one'), '{"success":true}'],
  ])
    await assert.rejects(paged(pages).client.list('r2'), /R2 列表失败/)
})

for (const kind of KINDS)
  test(`${kind} list: a blank name or id is unreadable, other spacing is kept`, async () => {
    const blank = [pageOf(kind, [' '])]
    if (kind !== 'r2') {
      const item = (name, id) => JSON.stringify({ success: true, result: [named(kind, name, id)] })
      blank.push(item('name', ' \t'), item('  ', 'id'))
    }
    for (const body of blank)
      await assert.rejects(paged([body]).client.list(kind), /返回内容不完整或格式不对/)
    const [kept] = await paged([pageOf(kind, [' spaced '])]).client.list(kind)
    assert.equal(kept.name, ' spaced ')
  })

for (const kind of ['kv', 'queue', 'hyperdrive']) {
  test(`${kind} list: a repeated page is not counted towards the total`, async () => {
    // 页码照抄第一页，或页码对但内容重复，或两页都没给页码
    for (const [first, second] of [
      [1, 1],
      [1, 2],
      [undefined, undefined],
    ]) {
      const page = (number) => pageOf(kind, ['a'], { page: number, total_count: 2 })
      const { client, queries } = paged([page(first), page(second)])
      await assert.rejects(client.list(kind), /列表失败：分页(内容重复|信息不对)/)
      assert.equal(queries.length, 2)
    }
    await assert.rejects(
      paged([pageOf(kind, ['a'], { page: 2 })]).client.list(kind),
      /分页信息不对/,
    )
  })

  test(`${kind} list: absent paging fields are fine, damaged ones are not`, async () => {
    for (const info of [undefined, null, {}, { page: 1 }, { per_page: 20 }, { total_count: 1 }])
      assert.equal((await paged([pageOf(kind, ['a'], info)]).client.list(kind)).length, 1)
    assert.deepEqual(
      await paged([pageOf(kind, [], { page: 1, per_page: 0, total_count: 0 })]).client.list(kind),
      [],
    )
    for (const info of [
      'x',
      [],
      { page: '1' },
      { per_page: '20' },
      { per_page: -1 },
      { total_count: '2' },
      { total_count: null },
      { total_count: -1 },
      { total_count: 0.5 },
      { total_pages: '1' },
      { total_pages: -1 },
    ])
      await assert.rejects(
        paged([pageOf(kind, [], info)]).client.list(kind),
        /分页信息不对/,
        JSON.stringify(info),
      )
    await assert.rejects(
      paged([pageOf(kind, ['a', 'b'], { per_page: 1 })]).client.list(kind),
      /分页信息不对/,
    )
  })
}

for (const [kind, limit] of [
  ['kv', 1000],
  ['queue', 500],
  ['hyperdrive', 100],
])
  test(`${kind} list: a page size above the requested one cannot make a full page look last`, async () => {
    const full = Array.from({ length: limit }, (_, i) => `n${i}`)
    const { client, queries } = paged([
      pageOf(kind, full, { page: 1, per_page: limit + 1 }),
      pageOf(kind, ['target'], { page: 2 }),
    ])
    await assert.rejects(client.list(kind), /列表失败：分页信息不对/)
    assert.equal(queries.length, 1)
    assert.match(queries[0], new RegExp(`per_page=${limit}$`))
    const same = paged([
      pageOf(kind, full, { page: 1, per_page: limit }),
      pageOf(kind, ['target'], { page: 2 }),
    ])
    assert.equal((await same.client.list(kind)).length, limit + 1)
  })

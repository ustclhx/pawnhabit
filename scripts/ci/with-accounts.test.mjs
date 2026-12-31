import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { withAccounts } from './with-accounts.mjs'

const config = (auth) =>
  `// auth: { enabled: false }\nexport default defineTemplateConfig({ billing: { enabled: false },${auth} })\n`

test('只改 auth.enabled，注释和别的 enabled 不动', () => {
  assert.equal(
    withAccounts(config(' auth: { enabled: false, twoFactor: false }')),
    config(' auth: { enabled: true, twoFactor: false }'),
  )
})

test('本来就带账号，或没写这一项：原样返回', () => {
  for (const auth of [' auth: { enabled: true }', ' auth: { twoFactor: false }', ''])
    assert.equal(withAccounts(config(auth)), config(auth))
})

test('本仓库的配置改完后是带账号的', () => {
  const source = readFileSync(join(import.meta.dirname, '../../template.config.ts'), 'utf8')
  assert.doesNotMatch(
    /\n {2}auth: \{[\s\S]*?\n {2}\}/.exec(withAccounts(source))[0],
    /\n {4}enabled: false/,
  )
})

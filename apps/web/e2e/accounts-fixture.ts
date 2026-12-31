import { fileURLToPath } from 'node:url'
import { normalizePath, type Plugin } from 'vite'

const configFile = normalizePath(
  fileURLToPath(new URL('../../../template.config.ts', import.meta.url)),
)

/**
 * 本地 e2e 都测带账号的站：只在开发服务器里把 template.config.ts 的 auth.enabled 打开（服务端与浏览器两份都改）。
 * 站点自己不带账号时，账号、工作区和后台的用例照样能跑；不带账号的行为由 accountless.spec.ts 测。
 */
export function accountsFixture(): Plugin {
  return {
    name: 'accounts-e2e',
    enforce: 'pre',
    apply: 'serve',
    transform(code, id) {
      if (normalizePath(id.split('?')[0] ?? '') !== configFile) return
      if (!/^export default /m.test(code)) throw new Error('template.config.ts 没有默认导出')
      return {
        code: `${code.replace(/^export default /m, 'const siteConfig = ')}
export default { ...siteConfig, auth: { ...siteConfig.auth, enabled: true } }`,
        map: null,
      }
    },
  }
}

import { fileURLToPath } from 'node:url'
import type { TemplateConfig } from '@pawnhabit/config'
import { normalizePath, type Plugin } from 'vite'

const loader = normalizePath(
  fileURLToPath(new URL('../src/features/app-shell/site-banners-loader.tsx', import.meta.url)),
)

/**
 * 不带账号的站（`auth.enabled: false`）没有公告与代登录，根布局不挂全站横幅。打包器认不出这个判断是固定值，
 * 仍会为横幅另出脚本，所以在浏览器生产构建里把加载入口换成空组件。做法同 client-pricing-mode.ts。
 */
export function clientAccounts(config: { auth: Pick<TemplateConfig['auth'], 'enabled'> }): Plugin {
  return {
    name: 'saas:client-accounts',
    apply: 'build',
    enforce: 'pre',
    applyToEnvironment: (environment) => environment.name === 'client',
    load(id) {
      if (!config.auth.enabled && normalizePath(id.split('?')[0] ?? '') === loader)
        return 'export const SiteBannersLoader = () => null'
    },
  }
}

import type { RequestMetadata } from '@pawnhabit/platform'
import {
  createCloudflareBackgroundTasks,
  createCloudflareRateLimiter,
  createCloudflareTurnQueues,
} from '@pawnhabit/platform/cloudflare'
import { prerenderRules } from '../../features/marketing/prerender.ts'
import type { FrontVersion } from '../front-version.ts'
import type { WebRuntime } from '../runtime.ts'
import { captureServerError, sentryEnabled } from './sentry.ts'

/** 不带账号的站没有的能力：一碰就报错并留下日志，不返回假数据。是程序错误，不对外说明原因 */
const missing = (name: string) => (): never => {
  throw new Error(`${name} is not available: auth.enabled is false in template.config.ts`)
}

function missingFacade<T extends object>(name: string): T {
  return new Proxy({} as T, {
    // `then` 与内部符号除外，让它能经过 await、日志与序列化
    get: (_, key) => (typeof key === 'symbol' || key === 'then' ? undefined : missing(name)()),
  })
}

/**
 * 不带账号的站（`auth.enabled: false`）的请求运行时：只装配公开页面与公开接口用到的部分，
 * 不读数据库、KV、R2、队列绑定与登录密钥。与本地演示（demo-runtime.ts）无关，那一套不能进正式构建。
 */
export function createAccountlessRuntime(
  env: Cloudflare.Env,
  requestMeta: RequestMetadata,
  ctx: ExecutionContext,
  front: FrontVersion | null,
): WebRuntime {
  const config = {
    APP_URL: env.APP_URL,
    PLAUSIBLE_DOMAIN: env.PLAUSIBLE_DOMAIN,
    PLAUSIBLE_HOST: env.PLAUSIBLE_HOST,
    PLAUSIBLE_SITES: env.PLAUSIBLE_SITES,
    PVUV_SITE: env.PVUV_SITE,
    PVUV_SITES: env.PVUV_SITES,
    INDEXNOW_KEY: env.INDEXNOW_KEY,
  }
  const background = createCloudflareBackgroundTasks(ctx)
  const db = missingFacade<WebRuntime['db']>('Database')
  return {
    accountless: true,
    // 登录与支付的变量这里没有，读它们的功能都已关闭
    config: config as unknown as WebRuntime['config'],
    background,
    rateLimiter: createCloudflareRateLimiter(env.RATE_LIMITER),
    importQueues: {
      available: true,
      value: createCloudflareTurnQueues(env.IMPORT_QUEUE, background),
    },
    requestMeta,
    observability: { enabled: sentryEnabled(env), captureError: captureServerError },
    authPageRules: prerenderRules('cloudflare'),
    ...(env.CF_VERSION_METADATA?.id && { workerVersionId: env.CF_VERSION_METADATA.id }),
    front,
    purchaseClosed: true,
    db,
    publicDb: db,
    auth: missingFacade<WebRuntime['auth']>('Auth'),
    cache: missingFacade<WebRuntime['cache']>('Cache'),
    emailQueue: { available: false },
    eventsQueue: { available: false },
    files: { available: false },
    ai: { available: false },
    shareCardRenderer: { available: false },
    shareCardCache: { available: false },
    createAuth: missing('Auth'),
    handleAuthRequest: async () => missing('Auth')(),
  }
}

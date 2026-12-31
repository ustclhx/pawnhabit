/**
 * 声明了公开读取（server/public-read.ts 的 publicRead）的 server function 登记表：文件（相对 apps/web）与导出名。
 * 构建时按它算出这些函数的默认函数 ID 集合并注入服务端（scripts/public-read-function-ids.ts），函数 ID 本身不改写；
 * 语言中间件对请求地址里的函数 ID 精确查表，确认目标确实是公开读取才跳过账号语言（features/i18n/request.server.ts）。
 * 客户端无法把受保护函数伪装成公开读取。与源码里实际挂 publicRead 的函数一一对应，
 * 由 public-read-functions.test.ts 按语法树检查。
 */
export const PUBLIC_READ_FUNCTIONS: Readonly<Record<string, readonly string[]>> = {
  'src/features/marketing/content.functions.ts': [
    'getBlogIndex',
    'getBlogPost',
    'getLegalPage',
    'getChangelog',
    'getDocsPage',
    'getGuideIndex',
    'getGuide',
  ],
  'src/features/marketing/pricing.functions.ts': ['getMarketingPricing'],
  'src/features/seo/origin.functions.ts': ['getSeoOrigin', 'getAnalyticsSites'],
  'src/features/share-cards/page.functions.ts': ['getSharePage'],
}

/** 要读业务库的公开读取：不带账号的站（`auth.enabled: false`）没有数据库，连同它们的页面一起关闭 */
const DATABASE_READS: readonly string[] = ['src/features/share-cards/page.functions.ts']

/** 不带账号的站放行的 server function；其余一律 404（accountless.ts） */
export const ACCOUNTLESS_READ_FUNCTIONS: typeof PUBLIC_READ_FUNCTIONS = Object.fromEntries(
  Object.entries(PUBLIC_READ_FUNCTIONS).filter(([file]) => !DATABASE_READS.includes(file)),
)

/** 构建时注入的公开读取函数 ID（scripts/public-read-function-ids.ts）；未注入时为空，没有函数被当成公开读取。 */
declare const __PUBLIC_READ_FUNCTION_IDS__: readonly string[] | undefined

/** 同上，只含不带账号的站放行的那些 */
declare const __ACCOUNTLESS_READ_FUNCTION_IDS__: readonly string[] | undefined

const ACCOUNTLESS_READ_FUNCTION_IDS: ReadonlySet<string> = new Set(
  typeof __ACCOUNTLESS_READ_FUNCTION_IDS__ === 'undefined' ? [] : __ACCOUNTLESS_READ_FUNCTION_IDS__,
)

const PUBLIC_READ_FUNCTION_IDS: ReadonlySet<string> = new Set(
  typeof __PUBLIC_READ_FUNCTION_IDS__ === 'undefined' ? [] : __PUBLIC_READ_FUNCTION_IDS__,
)

/** TanStack Start 给 createServerFn 生成的处理函数导出名是「变量名_createServerFn_handler」，重名时再带 _数字。 */
function exportName(functionName: string) {
  return functionName.replace(/_createServerFn_handler(?:_\d+)?$/, '')
}

export function isDeclaredPublicRead(
  filename: string,
  functionName: string,
  registry: typeof PUBLIC_READ_FUNCTIONS = PUBLIC_READ_FUNCTIONS,
) {
  const file = filename.replace(/\\/g, '/').replace(/^\.\//, '').split('?')[0] ?? ''
  return registry[file]?.includes(exportName(functionName)) ?? false
}

/**
 * 请求地址里的函数 ID 是否属于登记的公开读取函数。生产构建对构建时的 ID 集合精确查表；开发服务器的 ID 是
 * base64url 编码的 {file, export}（file 形如 /src/...?tss-serverfn-split），解码后查登记表。
 */
export function isPublicReadFunctionId(id: string) {
  return isListedFunctionId(id, PUBLIC_READ_FUNCTION_IDS, PUBLIC_READ_FUNCTIONS)
}

/** 请求地址里的函数 ID 是否在不带账号的站放行 */
export function isAccountlessReadFunctionId(id: string) {
  return isListedFunctionId(id, ACCOUNTLESS_READ_FUNCTION_IDS, ACCOUNTLESS_READ_FUNCTIONS)
}

function isListedFunctionId(
  id: string,
  ids: ReadonlySet<string>,
  registry: typeof PUBLIC_READ_FUNCTIONS,
) {
  if (ids.has(id)) return true
  if (!import.meta.env.DEV) return false
  try {
    const decoded = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(atob(id.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)),
      ),
    ) as { file?: unknown; export?: unknown }
    return (
      typeof decoded.file === 'string' &&
      typeof decoded.export === 'string' &&
      isDeclaredPublicRead(decoded.file.replace(/^\//, ''), decoded.export, registry)
    )
  } catch {
    return false
  }
}

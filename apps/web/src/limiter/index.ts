// 计数 Worker 入口（wrangler.limiter.jsonc）：只导出计数类与导入排队类，没有公开入口，请求一律 404。
export { ImportQueue } from '@pawnhabit/platform/cloudflare/import-queue'
export { RateLimitCounter } from '@pawnhabit/platform/cloudflare/rate-limit-counter'

export default {
  fetch: () => new Response(null, { status: 404 }),
} satisfies ExportedHandler

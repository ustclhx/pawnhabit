declare namespace Cloudflare {
  interface Env {
    CACHE: KVNamespace
    RATE_LIMITER: DurableObjectNamespace<
      import('../src/cloudflare/rate-limit-counter.ts').RateLimitCounter
    >
    IMPORT_QUEUE: DurableObjectNamespace<import('../src/cloudflare/import-queue.ts').ImportQueue>
  }
}

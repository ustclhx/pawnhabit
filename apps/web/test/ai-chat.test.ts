import { env } from 'cloudflare:workers'
import { createDb } from '@pawnhabit/db'
import { createCloudflareBackgroundTasks } from '@pawnhabit/platform/cloudflare'
import { registerAiChatSuite } from './fixtures/ai-chat.suite.ts'

registerAiChatSuite(createDb(env.HYPERDRIVE), {
  rateLimiter: { limit: async () => ({ success: true }) },
  background: () => {
    const promises: Promise<unknown>[] = []
    return {
      ...createCloudflareBackgroundTasks({
        waitUntil: (promise) => {
          promises.push(promise)
        },
      }),
      settled: () => Promise.all(promises),
    }
  },
})

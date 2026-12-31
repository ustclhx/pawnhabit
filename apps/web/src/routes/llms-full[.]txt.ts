import { createFileRoute } from '@tanstack/react-router'
import { getLlmsFull } from '../features/seo/llms-full.server.ts'
import { getWebRuntime } from '../server/runtime.ts'

export const Route = createFileRoute('/llms-full.txt')({
  server: {
    handlers: {
      GET: () =>
        new Response(getLlmsFull(getWebRuntime().config.APP_URL), {
          headers: {
            'content-type': 'text/plain; charset=utf-8',
            'cache-control': 'public, max-age=300',
          },
        }),
    },
  },
})

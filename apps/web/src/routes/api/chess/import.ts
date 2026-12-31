import { isAppError, toErrorResponse } from '@pawnhabit/shared'
import { log } from '@pawnhabit/shared/log'
import { createFileRoute } from '@tanstack/react-router'
import { importDeps, importGames } from '../../../features/chess/import/import.server.ts'
import { getWebRuntime } from '../../../server/runtime.ts'

// 导入代理：浏览器不直接访问对局平台，由这里按访客限次、全站排队、过滤后转给页面。不读数据库、不存结果
export const Route = createFileRoute('/api/chess/import')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { searchParams } = new URL(request.url)
        const headers = { 'cache-control': 'no-store' }
        try {
          return Response.json(
            await importGames(
              searchParams.get('platform'),
              searchParams.get('username') ?? '',
              importDeps(getWebRuntime()),
            ),
            { headers },
          )
        } catch (error) {
          if (!isAppError(error)) log.error('chess.import_failed', { error })
          const { status, body } = toErrorResponse(error)
          return Response.json(body, { status, headers })
        }
      },
    },
  },
})

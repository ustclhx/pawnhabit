// 不带账号的站（template.config.ts 的 `auth.enabled: false`）的入口拦截：只放行清单里的地址，其余一律 404。
// 在 server.ts 里排在后台自检、插件与后台守卫之前；带账号的站不经过这里。
import { getNormalizedURL } from '@tanstack/react-router/ssr/server'
import { NOT_FOUND_PATH } from '../features/admin/gate.ts'
import { routePath } from '../features/marketing/prerender.ts'
import { PUBLIC_ROUTES } from './accountless-routes.project.ts'
import { isAccountlessReadFunctionId } from './public-read-functions.ts'
import { templateConfig } from './template-config.ts'

const SERVER_FN_BASE: string = import.meta.env.TSS_SERVER_FN_BASE ?? '/_serverFn/'
const NO_STORE = { 'cache-control': 'no-store' }

const segments = (path: string) => path.split('/').filter(Boolean)
const publicRoutes = PUBLIC_ROUTES.map(segments)

/** 与路由器一样不分大小写、不看末尾斜杠；`$` 开头的一段匹配任意内容 */
export function isPublicRoute(pathname: string): boolean {
  const { enabled, locales } = templateConfig.i18n
  const path = segments(enabled ? routePath(pathname, locales) : pathname)
  return publicRoutes.some(
    (route) =>
      route.length === path.length &&
      route.every((part, i) => part.startsWith('$') || part === path[i]?.toLowerCase()),
  )
}

/** 框架实际用来匹配路由的路径（先解码、规范化），编码过的写法与它看到的一致 */
const pathOf = (request: Request) => getNormalizedURL(request.url).url.pathname

/** 未开放的接口与 server function 直接 404；页面与已开放的返回 null */
export function accountlessResponse(request: Request): Response | null {
  const pathname = pathOf(request)
  if (pathname.startsWith(SERVER_FN_BASE)) {
    const id = pathname.slice(SERVER_FN_BASE.length).split('/')[0] ?? ''
    return isAccountlessReadFunctionId(id)
      ? null
      : new Response('Not Found', {
          status: 404,
          headers: { ...NO_STORE, 'content-type': 'text/plain; charset=utf-8' },
        })
  }
  if (segments(pathname)[0]?.toLowerCase() !== 'api' || isPublicRoute(pathname)) return null
  return Response.json(
    { error: { code: 'NOT_FOUND', message: 'Not found' } },
    { status: 404, headers: NO_STORE },
  )
}

/**
 * 未开放的页面改写成不存在的地址，得到与其他不存在地址相同的 404 页。
 * 一律换成取 HTML 的 GET：框架对其他方法和不收 HTML 的请求会给 405、406。
 */
export function accountlessRequest(request: Request): Request {
  const pathname = pathOf(request)
  if (pathname.startsWith(SERVER_FN_BASE) || isPublicRoute(pathname)) return request
  const headers = new Headers(request.headers)
  headers.set('accept', 'text/html')
  for (const name of ['content-type', 'content-length']) headers.delete(name)
  return new Request(new URL(NOT_FOUND_PATH, request.url), {
    method: request.method === 'HEAD' ? 'HEAD' : 'GET',
    headers,
    signal: request.signal,
  })
}

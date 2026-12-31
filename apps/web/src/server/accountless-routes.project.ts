/**
 * 不带账号的站（template.config.ts 的 `auth.enabled: false`）每条路由归哪一类。本文件归项目所有，template-sync 不覆盖。
 * 新增路由时在这里加一行，否则线上是 404，cloudflare/accountless.test.ts 也会失败：
 * - 不登录、不读数据库就能用的，加到 PUBLIC_ROUTES；
 * - 要登录或要读数据库的，加到 CLOSED_ROUTES。
 * `auth.enabled: true` 时两份清单都不起作用。
 */

/** 对外开放的路由，写法与路由文件相同（`$slug` 匹配一段），末尾不带斜杠 */
export const PUBLIC_ROUTES: readonly string[] = [
  '/',
  '/chess-review',
  '/chess-weakness-report',
  '/blunder-puzzles',
  '/pricing',
  '/licenses',
  '/legal/$slug',
  '/privacy',
  '/terms',
  '/refund',
  '/changelog',
  '/robots.txt',
  '/sitemap.xml',
  '/llms.txt',
  '/llms-full.txt',
  '/indexnow.txt',
  '/api/health',
  '/api/chess/import',
  // 静态内容，开不开由各自的功能开关决定
  '/blog',
  '/blog/$slug',
  '/blog/page/$n',
  '/blog/tags/$tag',
  '/blog/tags/$tag/page/$n',
  '/docs',
  '/docs/$slug',
  '/guides',
  '/guides/$slug',
]

/** 关闭的路由：写前缀，连同下级一起关 */
export const CLOSED_ROUTES: readonly string[] = [
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/verify-email',
  '/accept-invitation',
  '/account',
  '/app',
  '/admin',
  '/s',
  '/share-card',
  '/newsletter',
  '/waitlist',
  '/dev',
  '/api/ai',
  '/api/auth',
  '/api/billing',
  '/api/dev',
  '/api/files',
  '/api/newsletter',
  '/api/v1',
  '/api/waitlist',
]

# pawnhabit 初始化清单

## 第一步：先看公开页

不建数据库、不填密钥，在项目根目录运行（用了 --skip-check 时先 pnpm install --frozen-lockfile）：

    pnpm dev:demo

终端会打印本地地址。登录和提交表单要接好数据库才能用。看构建后的样子用 pnpm preview:demo。

## 基础设施与账号

### 自动解析

- KV：按绑定名查找或创建，例如 `CACHE` 对应 `pawnhabit-cache-production`
- R2：查找或创建 `FILES` 绑定的私有桶，例如 `pawnhabit-files-production`
- Queues：按配置名称查找或创建邮件、事件与死信队列
- R2_ACCOUNT_ID 与 AI_GATEWAY_ACCOUNT_ID 为空时由 CLOUDFLARE_ACCOUNT_ID 补齐

在项目根目录运行只读计划：

    pnpm deploy:resources --env production

在当前进程环境提供 CLOUDFLARE_API_TOKEN 与 CLOUDFLARE_ACCOUNT_ID。plan 列出资源来源和缺项，资源齐全时生成部署配置。保留 wrangler.jsonc 中的占位 ID。生产发布流水线只查找不创建：首次正式发布前，在本机用有写权限的令牌运行 `pnpm deploy:resources --env production --apply --allow-production` 创建缺失的 KV、R2 桶和队列。

### 需要提供

- [ ] Postgres（app / migrator / readonly 账号；Neon TLS 直连或自建库的 Tunnel / Workers VPC）
- [ ] Workers：pawnhabit-web、pawnhabit-web-front（前置，公开域名在它上面）、pawnhabit-web-limiter（登录与 AI 等限流的计数、导入棋局的全站排队，没有公开入口）、pawnhabit-jobs（production 使用 -production 后缀）
- [ ] Hyperdrive：提供数据库 app 账号连接串，为 HYPERDRIVE（关缓存）和 HYPERDRIVE_CACHED（开缓存）准备计划列出的配置
- [ ] 邮件：本地 EMAIL_TRANSPORT=log 不需要凭据；线上二选一——cloudflare（wrangler email sending enable <域名>，不需要密钥，发给任意收件人需 Workers Paid，newsletter 不能走）或 resend（验证发件域名，配 RESEND_API_KEY）
- [ ] 域名 / DNS 与 Cloudflare 部署账号。核对 apps/web/wrangler.jsonc 的 APP_URL、apps/web/wrangler.front.jsonc 的 routes 和 CI 的 CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID
- [ ] 主 Worker 的放置地区：把 apps/web/wrangler.jsonc 生产段 placement 的 configure:database-region 改成离数据库最近的地区，按 scripts/deploy/placement-regions.json 的实测结果填；表里没有数据库所在地区时，先按 docs/07-infrastructure.md「主 Worker 的运行位置」实测；不填时发布会在迁移前停下
- [ ] Sentry：为 web / jobs 配置 DSN；CI 上传 source map 并使用部署提交 SHA 作为 release
- [ ] 法律页（apps/web/content/legal/）使用默认内容，发布前请按本站实际情况核对正文与更新日期（必要时请法律专业人士审阅），并确保 app.supportEmail 为可收信的真实地址（会直接显示在法律页中）。

## Worker Secrets

- BETTER_AUTH_SECRET
- BOOTSTRAP_ADMIN_EMAILS（可选，仅 web：逗号分隔邮箱名单；已验证且未封禁才提升，空值禁用）
- RESEND_API_KEY（仅 jobs，只在 EMAIL_TRANSPORT=resend 时需要；log 与 cloudflare 通道不需要）
- SENTRY_DSN

## 非敏感 Worker Vars

- APP_URL
- EMAIL_TRANSPORT
- EMAIL_FROM
- EMAIL_REPLY_TO
- SENTRY_ENVIRONMENT
- APP_VERSION

## GitHub production environment Secrets（不写入 Worker）

- CLOUDFLARE_API_TOKEN
- CLOUDFLARE_ACCOUNT_ID
- PRODUCTION_MIGRATION_DATABASE_URL
- SENTRY_DSN
- SENTRY_AUTH_TOKEN
- SENTRY_ORG
- SENTRY_PROJECT

部署资源与令牌权限见 docs/create-project.md 的 Cloudflare 部署章节。
本项目没有预发环境：上线前在本地演示里检查（docs/runbooks/launch-gate.md §0），首次正式发布在仓库变量 RELEASE_PHASE 为测试阶段时进行，按「正式环境首次上线核对」逐条核对后再切上线阶段。
上线前定好生产主域：核对 apps/web/wrangler.jsonc 生产段 vars.APP_URL 是 https://<生产主域>（生成时按 --domain 写入，主域不同就改）；把 apps/web/wrangler.front.jsonc 生产段 routes 的 configure-production-domain.invalid 改为生产主域并保留 custom_domain: true（裸域、www 或其他自有域名可以各加一条；apps/web/wrangler.jsonc 不写 routes）；把 .github/workflows/deploy-production.yml 的 PRODUCTION_URL 改为同一个 https://<生产主域>。两处地址都逐字写成 https://<小写主机名>，不带末尾斜杠、端口、路径、问号、井号或末尾点。生产发布第一步会检查，不合格会在迁移前失败并给出应写成的样子。
SENTRY_DSN 分别写入 web 与 jobs secrets，并写入 GitHub production environment（发布门禁检查）；SENTRY_ENVIRONMENT 设为 production 或临时验收专用 smoke。
APP_VERSION 使用同一个完整提交 SHA，CI 已负责注入。生产 live 阶段仍按发布门禁要求配齐。首发在 testing 阶段时：上传用的 SENTRY_AUTH_TOKEN、SENTRY_ORG、SENTRY_PROJECT 三项都不配会告警并跳过源码映射上传，配齐后在 testing 阶段重发一次 Sentry 才显示源码堆栈；三项只配一部分时上传步骤报错、发布失败；三项齐全只缺 GitHub 的 SENTRY_DSN 时照常上传，前置检查告警，切 live 前补上即可；手动部署按 docs/runbooks/sentry.md 操作。
复制 apps/web/.dev.vars.example 为 apps/web/.dev.vars 后填写，本地密钥不提交；线上 secrets 需分别写入 Worker。
自检只运行单元测试，集成测试需独立数据库与迁移配置；上线前在本地演示里验收，首次正式发布后按 docs/runbooks/launch-gate.md「正式环境首次上线核对」逐条核对。

## 首次运行

1. 应用现有数据库迁移；支付模块关闭。
2. 为 web 配置可选 Worker secret BOOTSTRAP_ADMIN_EMAILS（本地填 apps/web/.dev.vars，逗号分隔、忽略大小写与两侧空白），名单内账号必须先验证邮箱且未封禁。
3. 用名单账号登录；Google OAuth 返回已验证邮箱可直接提升，邮箱密码账号在账号设置验证后提升，已有账号重新登录也会检查。

移除名单不会自动撤销既有管理员；需要撤权时先移除名单，再由运维显式修改数据库中的平台角色（当前后台不提供角色修改入口），否则下次登录会再次提升。
线上通过 wrangler secret put BOOTSTRAP_ADMIN_EMAILS --env production 在 web Worker 配置；本地 .dev.vars 不上传。部署流水线不写入或替换此 secret；不要在模板、PR 或日志中保存真实邮箱。

## 页面与语言

- 营销页面已启用，/ 为营销首页。
- 仅编译所选默认语言 en；页面路径无语言前缀，其他语言前缀返回 404；不显示语言控件，忽略账号语言、cookie 与 Accept-Language。

## 首次部署后的增长接入

在本机项目根目录先运行 `pnpm growth:provision` 查看计划。核对目标和动作后，运行 `pnpm growth:provision --apply`。下列项目专用条目以 `pawnhabit` 为例，运行前核对命令显示的项目名。项目名以显式设置或 git origin 的仓库名优先。

- 将可建站的 pvuv 全站点令牌放入 `pvuv-provision-token`。
- 将 Google 桌面 OAuth 客户端 JSON 放入 `growth-google-oauth-client`，运行 `pnpm growth:provision login google` 生成 `growth-google-refresh-token`。External 应用须发布为 In production，否则刷新令牌 7 天后过期。
- 将 Cloudflare 通用 API 令牌放入 `cloudflare-api-token`，目标 zone 需要 Zone Read 与 DNS Edit。
- 将 Bing Webmaster API key 放入 `bing-webmaster-api-key`。

完成后审阅并提交 `docs/growth-sources.md`。凭据的环境变量覆盖与官方出处见 [接入手册](docs/runbooks/growth-provision.md#钥匙串与环境变量)。

自动接入不可用时，可按以下步骤手工处理。

- 在 Google Search Console 为本站注册域名添加网域资源，按提示添加 DNS TXT 验证所有权，再在「站点地图」提交 `https://pawnhabit.com/sitemap.xml`。 [手工验证](https://support.google.com/webmasters/answer/9008080?hl=en) · [站点地图](https://support.google.com/webmasters/answer/7451001?hl=en)（2026-12-02 核对）
- 在 Bing Webmaster 从 GSC 导入已验证站点，或手工添加 `https://pawnhabit.com` 并按提示验证。在 Sitemaps 确认已导入或提交 `https://pawnhabit.com/sitemap.xml`。 [添加与验证](https://www.bing.com/webmasters/help/add-and-verify-site-12184f8b)（2026-12-02 核对）
- 统计服务的后台操作见 [手工兜底](docs/runbooks/growth-provision.md#步骤与手工兜底)。

IndexNow 可选。先为 web 配置 `INDEXNOW_KEY`（8–128 位字母、数字或连字符，不能是 indexnow、llms-full、security）。Cloudflare 的生产发布流程也需要同值的 CI secret。用增长命令补交时，将该值提供给本机进程。 [IndexNow 文档](https://www.indexnow.org/documentation)（2026-12-23 核对）

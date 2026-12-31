## Context

访客请求先到前置程序：有静态页就直接返回，否则转给主程序。主程序入口先校验环境，再装配数据库、缓存、队列和登录，然后交给 TanStack Start。计数程序只提供 Durable Object。

读代码确认的事实：

- `apps/web/src/server/cloudflare/env.ts` 缺 `HYPERDRIVE`、`CACHE`、`EMAIL_QUEUE`、`BETTER_AUTH_SECRET` 任一项，动态请求全部 500，只有 `/pricing` 例外。
- `/login`、`/register`、`/forgot-password` 会被预渲染，由前置直接返回，主程序拦不到。
- `/api/admin/observability/sentry-test` 写在 `server.ts` 里，不在路由表中，会直接取数据库。只按路由表关接口会漏掉它。
- Start 对 `Accept` 不含 HTML 的未知地址返回 406，不是 404。所以不能只把路由去掉，入口要自己给出 404。
- `auth.enabled` 目前不存在；新增后，只有少数几处入口会读它，现有单元测试和集成测试直接调用业务函数，不经过入口。
- IndexNow 密钥文件的地址是动态的 `/<密钥>.txt`，由 `server.ts` 的 `indexNowKeyFile` 在路由之外返回，也不在路由表里。
- 404 页的按钮按浏览器真实地址判断：在 `/app`、`/account`、`/admin` 下指向 `/app`；服务端看到的是改写后的地址，指向 `/`，两边会不一致。
- 导入队列分支会给主程序加 `IMPORT_QUEUE`，类放在计数程序里，不增加第四个程序。

## Goals / Non-Goals

**Goals**

- 三个程序、零数据库即可正式运行，公开功能完整。
- 账号相关地址统一 404；以后加账号只改配置、补绑定，不改网址。
- 带账号的站，任何现有保护都不变松。

**Non-Goals**

- 自托管（Node）的零库运行。首版开关只作用于 Cloudflare（见决策 9）。
- 从产物里删掉账号代码。它们仍会编译进去，只是到不了。
- 收录、统计、法律页等其他上线事项。

## Decisions

### 1. 用 `template.config.ts` 的 `auth.enabled` 判断

类型和默认值在 `packages/config/src/template.ts`，默认 `true`，与 `billing.enabled`、`credits.enabled`、`marketing.enabled` 写法一致。它是编译期的值，进代码评审，线上改不了。

防误关：`auth.enabled: false` 时，`defineTemplateConfig` 要求下列各项同时关闭，否则构建失败并列出冲突项：`billing`、`credits`、`ai.text`、`ai.image`、`ai.video`、`tenancy.multiTenant`、`features.publicApi`、`features.waitlist`、`features.newsletter`、`marketing.aiEntry`、全部 `plugins`；并要求 `marketing.enabled: true`，否则首页会跳去 `/app`。

防误开、防不一致：`check-wrangler-envs.mjs` 双向核对（决策 5）。只改开关不改绑定，或只删绑定不改开关，都过不了合并前检查。

放弃的做法：

| 做法 | 放弃原因 |
|---|---|
| 缺绑定就当作不带账号 | 带账号的站漏配一个绑定，会悄悄变成没有登录的站，正是要防的事 |
| 环境变量开关 | 线上能改，构建出的静态页与运行时可能不一致 |
| 沿用本地演示模式 | 按设计禁止上线，产物检查会拦；放开就削弱现有保护 |
| 把登录方式全关来推断 | 语义含糊，且接口、后台、文件仍在 |
| 删掉账号代码 | 以后加回来是大改，模板同步处处冲突 |

### 2. 入口按清单放行，默认关闭

新增 `apps/web/src/server/accountless.ts`，在 `server.ts` 里位于错误上报自检、插件、后台守卫之前执行。`auth.enabled` 为 `true` 时它立即放行，后面的流程一行不变。

路径先用框架的 `getNormalizedURL` 规范化，再去掉语言前缀和末尾斜杠，忽略大小写与清单比较。清单只放行，任何比不上的写法都是 404，换编码或大小写绕不过去；公开页的大小写变体仍交给路由器按现状处理。

IndexNow 密钥文件在拦截之前判断：配了密钥且地址逐字相同就照常返回，其余 `.txt` 地址仍走清单。

放行清单在项目自有文件 `apps/web/src/server/accountless-routes.project.ts`：

- 页面：`/`、`/chess-review`、`/chess-weakness-report`、`/blunder-puzzles`、`/pricing`、`/licenses`、`/legal/*`
- 文件：`/robots.txt`、`/sitemap.xml`、`/llms.txt`、`/indexnow.txt`
- 接口：`/api/health`、`/api/chess/import`
- 由自己的功能开关管的静态内容：`/blog/*`、`/docs/*`、`/guides/*`（本站都关着，照旧 404）

server functions 按函数 ID 放行：复用 `PUBLIC_READ_FUNCTIONS` 登记表，去掉 `getSharePage`。

不在清单里的请求：

| 请求 | 响应 |
|---|---|
| `/api/*` | 404 JSON，`no-store` |
| `/_serverFn/*` | 404 文本，`no-store`，与现有未知函数一致 |
| 其余页面，任何方法 | 改写成对 `/__not-found` 的 HTML GET，得到与其他不存在地址相同的 404 页，`no-store`：以后开放时访客不会还看到旧的 404 |

被关闭的完整范围：

| 类别 | 地址 |
|---|---|
| 登录 | `/login`、`/register`、`/forgot-password`、`/reset-password`、`/verify-email`、`/accept-invitation`、`/api/auth/*` |
| 账号与工作区 | `/account`、`/app`、`/app/*` |
| 后台 | `/admin`、`/admin/*`（含 `/admin/export/*`）、`/api/admin/observability/sentry-test` |
| 分享 | `/s/*`、`/share-card/*` |
| 文件 | `/api/files/uploads`、`/api/files/:id`、`/api/files/:id/complete`、`/api/files/shared/*` |
| 邮件与候补 | `/newsletter`、`/waitlist`、`/api/newsletter`、`/api/newsletter/confirm`、`/api/newsletter/unsubscribe`、`/api/waitlist`、`/api/waitlist/invitation` |
| AI、公开接口、支付 | `/api/ai/*`、`/api/v1/*`、`/api/billing/webhooks/*` |
| 开发用 | `/dev/ui`、`/dev/ui/reader`、`/api/dev/*` |
| 插件 | 后台 MCP、agents、media、studio 的页面与接口：配置校验要求插件为空，本就不挂载，入口也会拦 |
| server functions | 登录、账号、工作区、后台、支付、AI、文件、通知、设置、分享、注销、组件预览等目录下的全部函数，以及插件里的函数 |

守住它的测试：列出生成的路由表，每条路由必须在放行清单或明确的关闭清单里，新增路由没归类就失败。报错写出这条路由、清单文件的完整路径，以及“对外公开加到 `PUBLIC_ROUTES`，需要账号或数据库加到 `CLOSED_ROUTES`”。后面要加的 `/changelog`、`/llms-full.txt`、`/privacy`、`/terms` 照此各加一行。

放弃从路由树过滤（`marketing.enabled` 的做法）：漏掉不在路由表里的接口，且非 HTML 请求会得到 406。放弃逐个路由加判断：要改几十个模板文件，新增的容易漏。

### 3. 登录类静态页和页面请求

- `prerender.ts`：`auth.enabled` 为 `false` 时登录类清单为空。构建和 `check-auth-html.mjs` 用同一份清单，多出一份就构建失败。
- 公告与代登录横幅在水合后空闲时加载。`__root.tsx` 按 `auth.enabled` 决定挂不挂，关闭时不加载模块、不发请求。打包器认不出这个判断是固定值，仍会另出横幅脚本，所以浏览器正式构建里由 `scripts/client-accounts.ts` 把加载入口换成空组件，做法同 `client-pricing-mode.ts`。
- 首页包检查按构建时写下的开关核对：带账号时必须找到横幅脚本并计入预算，不带账号时产物里有它就失败。
- 公开页指向 `/login`、`/register`、`/app` 的链接由现有链接检查按死链拦截（本站已是 `enforce`）。
- 404 页与兜底错误页在账号关闭时一律回首页，服务端和浏览器得到同一个地址，不产生水合错误。
- 多语言站点关账号时，`localizeRequest` 不读会话，只按地址定语言。

### 4. 环境校验、运行时与健康接口

`env.ts` 在账号打开时逻辑不变。关闭时要求 `APP_URL`、`RATE_LIMITER`，继续执行演示标记和 AI 故障注入校验，不要求登录密钥、人机验证 key 与其余绑定。`IMPORT_QUEUE` 沿用导入队列分支的规则：缺了只影响导入接口；是否漏配由配置检查拦。

另写 `server/cloudflare/accountless-runtime.ts`，只装配公开配置、限流、导入队列、后台任务、版本信息与错误上报。数据库、登录、缓存、文件、队列一被调用就抛错并记日志，不返回假数据。不引用 `demo-runtime.ts` 与 `demo-guard.ts`，演示产物检查保持原样。

健康接口返回：

```json
{ "status": "ok", "version": "<提交>", "workerVersionId": "…", "front": {}, "pricing": { "pages": [] }, "db": { "status": "disabled" } }
```

用 `disabled` 而不是 `up`：不谎报，也让发布工具能分清两种站。演示仍是 503。

### 5. 配置与检查脚本

`apps/web/wrangler.jsonc` 的 `env.production`：

- 去掉 `r2_buckets`、`kv_namespaces`、`hyperdrive`、`queues` 及 `R2_*` 变量。
- `placement` 写 `{ "mode": "off" }`，即不指定运行地区。
- 保留 `RATE_LIMITER`、`IMPORT_QUEUE`、`version_metadata`、`APP_URL` 与静态资源。

`IMPORT_QUEUE` 在两种构建里用同一份绑定，不加开关：

- 生产段的 `durable_objects.bindings` 恰好两条：`RATE_LIMITER` 与 `{ "name": "IMPORT_QUEUE", "class_name": "ImportQueue", "script_name": "pawnhabit-web-limiter-production" }`，都指向同环境的计数程序。`check-wrangler-envs.mjs` 要求 Durable Object 绑定与顶层一致，`check-front-worker.mjs` 逐项核对绑定与计数程序的迁移，合并前就会报错。
- 计数程序的配置与导入队列合并时一致：迁移在 `rate-limit-v1` 之后追加 `import-queue-v1`。先发计数程序再发主程序的顺序不变，新类先于绑定上线。
- 本机发布脚本在构建之后、部署之前再核对一次产物：主程序恰好绑定一条 `IMPORT_QUEUE`，计数程序的迁移里有 `ImportQueue`，缺一样就停，线上不变。不带账号的提交都在加入队伍之后，退回也不留例外。
- 生产段的 `observability` 带 `redact_query_string: true`，日志里不留棋手用户名。
- `accountless-runtime.ts` 的 `importQueues` 与带账号的运行时写法相同：`createCloudflareTurnQueues(env.IMPORT_QUEUE, background)`。
- `test:accountless` 保留这条绑定，用假平台实测：按用户名导入可用，同一访客第 11 次被限次，计数程序停掉时答 503，全部日志里没有用户名和访客 IP。

顶层是本地开发和测试用的，绑定全部保留；`apps/jobs/wrangler.jsonc` 不动。

| 脚本 | 账号关闭时 | 账号打开时 |
|---|---|---|
| `check-wrangler-envs.mjs` | web 生产段出现数据库、KV、R2、队列、工作流、AI 任一绑定即报错；其余绑定仍须与顶层一致；不比较 web 与 jobs 的站点变量 | 不变 |
| `resources.mjs` | 只解析 web；没有要查找的资源，不调用接口 | 不变 |
| `deploy-web.mjs` | 不核对 jobs 产物；健康检查等 `disabled` | 不变 |
| `wait-healthy.mjs` | 只认 `disabled` | 只认 `up` |
| `verify-activation.mjs` | 不接受 `--jobs`；健康只认 `disabled`；不统计查库耗时 | `--jobs` 仍必填 |

开关一律从**目标提交**的 `template.config.ts` 读，写法沿用 `oauth-secrets.mjs`（不带发布令牌的子进程）。没有该字段的旧提交按 `true` 处理；读不出就停止，不猜。

不用改：`check-front-worker.mjs`（已接受 `off`；由导入队列分支改）、`check-production-domain.mjs`、`check-site-isolation.mjs`、`check-pricing-html.mjs`、`check-worker-budget.mjs`、`wrangler.limiter.jsonc`、演示与支付检查。

前置的域名现在是占位值，继续由 `check-production-domain.mjs` 拦住发布；填真实域名属于上线步骤，不在本次。

### 6. 本机发布脚本

新增项目自有的 `scripts/deploy/manual-production.project.mjs`，结构参照同模板另一个项目已在用的脚本：外部动作都可注入，便于用假接口测试。

1. 核对凭据，把目标解析成完整提交号，拿到发布锁，再核对工作区干净。
2. 取回最新的 `origin/main`。目标提交（含退回的旧提交）必须在 `origin/main` 历史上，且有成功的 main CI 记录。直接调用 `release-policy.mjs` 的 `isOnMainViaGit` 与 `checkCi`，固定用上线后的规则，不读环境里的绕过变量，也没有绕过参数。
3. 目标提交的 `auth.enabled` 必须是 `false`，否则拒绝并提示改用带迁移的发布流程。
4. 核对生产域名，再读线上健康接口：数据库状态不是 `disabled`（`up` 或 `down`）就拒绝，说明带账号的版本已经上线，这个脚本会把登录关掉。没有可用回应时按首次上线或修复处理，照常继续。
5. 解析资源 → `deploy-web check`（域名归属）。
6. 构建 → 核对版本记录 → `check-build`。
7. `deploy-web deploy`：计数程序 → 主程序 → 前置，顺序和逐步健康检查沿用现有逻辑。
8. `verify-activation` → 站点隔离 → 逐页冒烟 → 关闭的地址抽查 404 → 价格页。

第 2 步通过后，不论有没有写 `--commit`，都按完整提交号新建临时检出，之后的安装、读配置、构建和部署全在里面，结束后删除。原工作区之后的改动进不了构建。发布工具自身取自当前检出，运行途中改它的情形不处理。

版本记录：主程序与前置构建时各自写下 `dist/server/version.json`、`dist/front/version.json`，内容与写进代码的版本同源。发布时不指定版本，由构建读临时检出的提交号，再与目标提交比对。`test:accountless` 核对记录与运行中的版本相同。

发布锁：`manual-production.lock` 放在各工作树共用的 git 目录，内容是进程号和提交，从预检之前拿到，到核对结束释放，失败也释放。持有者还在时立即停下，说明是哪个进程在发哪个提交；持有者已不在时接手。不协调不同机器，所以只从一台机器发。

冒烟与站点隔离只看状态码、地址归属和版本，不看是否可收录，所以整站带不收录标记时同样通过。错误追踪首版不接，脚本不上传源码映射，也不留可选分支。

任一步失败立即停止；部署开始后失败时，写明停在哪一步、线上可能是什么状态、怎么退回。凭据只读环境变量 `CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID`，不打印，也不传给安装和构建。

`deploy-production.yml` 不改。它在本站会因缺少迁移凭据在改动线上之前失败；加账号后直接可用。

### 7. 两种构建怎么同时测

| 检查 | 用哪种 | 怎么打开账号 |
|---|---|---|
| 单元、集成测试 | 不受影响；新逻辑两种取值都测 | 测试传入配置 |
| 本地 e2e、冒烟、Nightly 全量 | 带账号 | 新增 `e2e/accounts-fixture.ts`，与现有两步验证用例同法，只在本地开发服务器里替换配置；不能用于构建 |
| `test:front`（登录、限流、缺绑定 500） | 带账号的正式构建 | 新增 `scripts/ci/with-accounts.mjs <命令>`：临时改写配置，结束或中断后恢复，与 `without-plugins.mjs` 同法 |
| 链接、演示、体积、GEO | 不带账号，即真正要发布的配置 | 不需要 |
| 新增 `test:accountless` | 不带账号的正式构建 | 不需要 |
| 新增浏览器用例 | 不带账号 | 不需要 |

配置里的开关打开后，衍生项目自己就是带账号的站时，两个工具都是空操作。

`test:accountless` 启动三个构建产物，把主程序绑定裁成 `env.production` 声明的那些，不提供任何数据库地址和密钥，然后逐个地址核对：公开地址 200，决策 2 表中每个地址 404，变体（末尾斜杠、大小写、编码、不同 `Accept`、POST）同样 404；页面、接口、函数的 404 都是 `no-store`；日志里没有未处理异常；导入接口用假平台应答。另起一次缺 `RATE_LIMITER` 的，确认拒绝启动。

浏览器用例打开五个公开页，等到空闲后，断言没有发往任何接口或函数的请求；再打开 `/app`、`/admin`、`/account` 和 `/login`，断言状态 404、按钮指向首页、没有页面错误。

**耗时。** 2026-12-31 完整 CI 实测：

- 构建作业全程 5 分钟：不带账号构建 23 秒，`test:accountless` 13 秒，打开账号再构建并跑 `test:front` 共 71 秒，`test:front` 要用的 Chromium 安装 19 秒。
- 冒烟作业 2 分 20 秒，其中不带账号的浏览器用例 62 秒：每页都要等过横幅本来会加载的时间，才能断言没有请求。
- 两个作业都与 `test-web`（约 6 分钟）并行，整套 CI 仍由它决定，总时长没有变长。
- Nightly 只替换配置，不加轮次。

不新增 CI 作业，所以 `tested`、`result` 的依赖列表不用动。

### 8. 改动清单与同步冲突面

| 文件 | 改动 | 冲突 |
|---|---|---|
| `packages/config/src/template.ts` | 字段、默认值、跨项校验 | 低：各一处追加 |
| `apps/web/src/server.ts` | 选择运行时、调用拦截 | 中：入口常改，控制在十几行；导入队列分支也改它 |
| `apps/web/src/server/cloudflare/env.ts` | 关闭时用较小的校验 | 低 |
| `apps/web/src/server/health.ts`、`routes/api/health.ts` | `disabled` 返回 | 低 |
| `apps/web/src/features/marketing/prerender.ts` | 登录类清单为空 | 低 |
| `apps/web/src/features/i18n/request.server.ts` | 不读会话 | 低 |
| `apps/web/src/features/marketing/not-found.tsx` | 回首页 | 低 |
| `apps/web/src/routes/__root.tsx` | 横幅加载判断 | 中：等横幅分支合并后再改 |
| 决策 5 的五个脚本 | 按开关分支 | 中：发布脚本会随模板更新 |
| `e2e/*/vite.ts` 与 `e2e/*.vite.ts` | 各加一行替换配置 | 低 |
| `.github/workflows/ci.yml`、`docs/ci.md` | 构建、冒烟作业加步骤 | 低 |
| `scripts/template-sync/merge.mjs` | 登记项目自有的放行清单 | 低 |
| `apps/web/wrangler.jsonc`、`template.config.ts` | 本站的值 | 本就由项目维护 |

新文件不冲突：`accountless.ts`、`accountless-runtime.ts`、放行清单、发布脚本及各自测试。

建议上线稳定后把通用部分反馈给模板；合入模板后，本站只剩自己的配置、放行清单和发布脚本。反馈属于对外动作，由协调者另定。

### 9. 自托管保持原样

自托管的检查会在 main 上自动构建镜像并走登录验收。首版若让开关作用于它，要么这些检查失败，要么还得改一套镜像流程，而本站不用自托管。所以 `auth.enabled: false` 不影响自托管，只在文档写明：不带账号的站不支持自托管发布。

### 10. 以后加账号

1. `template.config.ts` 改 `auth.enabled: true`，按需打开登录方式。
2. `apps/web/wrangler.jsonc` 生产段补回 R2、KV、Hyperdrive、队列及 `R2_*` 变量，`placement` 填数据库所在地区。少补一项，合并前检查就报错。
3. 准备数据库、队列和密钥，发布 jobs，走 `deploy-production.yml`（含迁移）。
4. 接口、页面和网址都已存在，不用改。公开页要不要加登录入口，另做设计。

主程序、前置、计数程序沿用原名，是升级而不是新建。首次切换不能同时改运行地区的限制只针对没有前置的旧结构，这里不触发。

## Risks / Trade-offs

- [新公开页忘了登记，线上 404] → 路由归类测试在合并前失败，报错写明改哪个文件。
- [拦截漏掉某个读库的路径] → 默认关闭；零库逐地址检查；运行时取库即抛错并记日志，不会悄悄返回假数据。
- [带账号的站误设为关闭] → 生产段仍有数据库绑定，配置检查报错；收费、插件等开着，构建失败；本机脚本见到线上数据库为 `up` 也拒绝。
- [账号代码长期没人跑而失效] → 单元、集成、冒烟、`test:front` 和 Nightly 继续在带账号的配置下跑。
- [账号代码的静态脚本仍可下载] → 源码本就公开，不含密钥，服务端接口全部 404，接受。
- [临时改写配置时被强杀，留下改动] → 恢复逻辑覆盖正常退出与中断；强杀后 `git status` 能看出来，发布脚本拒绝在不干净的工作区运行。
- [计数程序成为导入接口的依赖] → 与带账号时相同；其余公开页不依赖它。

## Migration Plan

1. 等横幅与导入队列分支合并后合一次 main，再接 `__root.tsx` 与新绑定。
2. 合并本变更不影响线上，因为还没有上线。
3. 首次上线由协调者安排：填真实域名、准备凭据、运行本机脚本。

退回：

- 发布前失败：线上没有变化。
- 发布中途失败：脚本停下并说明停在哪，处理后重跑会按当时的域名归属继续。
- 发布后有问题：`--commit <上一个正常提交>` 重新发布旧版本；没有数据库，不涉及数据兼容。首次上线没有旧提交可退，只能修复后重发。
- 放弃本方案：改回 `auth.enabled: true` 并恢复生产绑定。

## 验收标准

1. 三个构建产物在没有数据库、KV、R2、队列、jobs 和登录密钥时启动，决策 2 的公开地址全部 200。
2. 决策 2 的关闭地址全部 404，没有 5xx；浏览器用例没有多余请求。
3. 账号打开时，逐个去掉 `HYPERDRIVE`、`CACHE`、`EMAIL_QUEUE`、`RATE_LIMITER`、`BETTER_AUTH_SECRET`，动态请求仍返回 500；生产段缺绑定时配置检查仍报错。
4. 占位域名、演示产物、支付与环境校验的现有测试全部通过，断言不放宽。
5. 发布脚本用假接口跑通正常、每一步失败即停、退回指定提交三类；失败点之后没有任何写入。
6. check、typecheck、依赖检查、完整测试、构建、体积、GEO 通过；首页脚本不超过 220,000 B；棋类用例 163/163 连续 3 轮。
7. 全程不访问线上 Cloudflare、域名和密钥。

## 已定事项

协调者 2026-12-31 同意以下六点：开关用 `auth.enabled`，默认 `true`；分享页与分享图一并关闭；两种构建都在合并前跑；健康接口返回 200 与 `disabled`；自托管首版不受开关影响；本机发布脚本单独新建，不改 `deploy-production.yml`。

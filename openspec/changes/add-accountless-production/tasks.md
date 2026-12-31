## 1. 开关与配置校验

- [x] 1.1 在 `packages/config` 增加 `auth.enabled`（默认 `true`）与跨项校验，测试默认值和每个冲突项
- [x] 1.2 `template.config.ts` 设为 `false`

## 2. 主程序

- [x] 2.1 增加放行清单与入口拦截，放在错误上报自检、插件和后台守卫之前；IndexNow 密钥文件照常返回；测试地址变体、函数 ID 与密钥文件
- [x] 2.2 增加路由归类测试，未归类即失败，报错写明文件与两份清单；放行清单登记为项目自有文件
- [x] 2.3 增加零库运行时，按开关调整 `env.ts`；测试账号打开时逐项缺失仍拒绝启动
- [x] 2.4 健康接口返回 `disabled`，带账号与演示的返回不变
- [x] 2.5 登录类预渲染清单为空；404 与错误页回首页；多语言处理不读会话
- [x] 2.6 横幅分支合并后，在根布局加载入口按开关跳过

## 3. 生产配置与检查脚本

- [x] 3.1 `wrangler.jsonc` 生产段去掉不用的绑定与变量，`placement` 写 `off`
- [x] 3.2 从目标提交读取开关的公用函数；旧提交按带账号处理，读不出即停止
- [x] 3.3 `check-wrangler-envs.mjs` 双向核对，测试多绑与漏绑
- [x] 3.4 `resources.mjs`、`deploy-web.mjs`、`wait-healthy.mjs`、`verify-activation.mjs` 按开关处理 jobs 与健康状态，带账号的现有断言不放宽

## 4. 本机发布脚本

- [x] 4.1 编写 `scripts/deploy/manual-production.project.mjs`，复用 `release-policy.mjs`，只发 main 上 CI 成功的提交，不提供绕过
- [x] 4.2 用假接口测试正常发布、每一步失败即停、退回指定提交、拒绝未验证的提交、拒绝带账号的提交、整站不收录时通过、拒绝线上数据库可用的站

## 5. 两种构建的检查

- [x] 5.1 增加 `with-accounts.mjs` 与 `accounts-fixture.ts`，接入全部本地 e2e 配置和 `test:front`
- [x] 5.2 增加 `test:accountless`：零绑定启动正式构建，逐地址核对状态码与日志
- [x] 5.3 增加浏览器用例，核对公开页没有账号请求，`/app` 与 `/admin` 的 404 按钮回首页且没有页面错误
- [x] 5.4 接入 `ci.yml` 的构建与冒烟作业；生产冒烟按开关断言健康状态

## 6. 文档

- [x] 6.1 更新项目结构、基础设施、CI 文档与发布手册，写明开关、本机发布、退回、加账号步骤，以及不支持自托管；搜索并改正“必须有数据库”一类旧说法

## 7. 验证与交付

- [ ] 7.1 协调者通知后合 origin/main：横幅与生产段（2.6、3.1）随 PR #4 接上，`IMPORT_QUEUE` 等导入队列合并后再接
- [ ] 7.2 运行 check、typecheck、check:deps、check:singletons、test、build、check:worker-budget、check:geo；首页脚本不超过 220,000 B
- [ ] 7.3 棋类用例 163/163 连续 3 轮
- [ ] 7.4 跑一遍带账号的 `test:front`、冒烟和本地全量 e2e
- [ ] 7.5 用实测耗时替换 design 中的估计
- [ ] 7.6 开合并请求并写交付报告

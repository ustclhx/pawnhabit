## MODIFIED Requirements

### Requirement: 环境变量启动校验
apps/web 与 apps/jobs SHALL 按所选目标的 schema 校验所需配置与能力。Cloudflare 在处理第一个请求/事件前校验 bindings；Node 在监听端口或启动处理器前校验。必需项缺失或非法 MUST 拒绝服务且仅报告字段名，不输出密钥值；校验 MUST 保留公开页面的可选集成降级策略。（R3）模板配置关闭账号的 Cloudflare 站点 SHALL 只要求该构建实际使用的配置与绑定；账号打开时的必需项 MUST 不变。

#### Scenario: 缺少必需项
- **WHEN** 部署的 Worker 缺少必需的 HYPERDRIVE 绑定
- **THEN** 任何请求返回 5xx，日志列出 HYPERDRIVE 名称，不含密钥或连接串值

#### Scenario: 配置齐全
- **WHEN** 所选目标的必需配置和能力齐全且合法
- **THEN** 服务正常处理请求，不要求另一目标的绑定

#### Scenario: Node 启动错误
- **WHEN** Node 缺少必需数据库配置、缓存配置或认证 secret
- **THEN** 在监听端口前以非零状态退出，错误只列字段名

#### Scenario: 不带账号的站
- **WHEN** 模板配置关闭账号，部署没有数据库、缓存、队列绑定和登录密钥
- **THEN** 校验通过，服务正常处理公开请求

## MODIFIED Requirements

### Requirement: 健康检查端点
系统 SHALL 提供无需认证的 GET /api/health，包含数据库耗时与构建期确定的版本。Cloudflare 保留数据库可达时 200、不可达时 503，CI 完整 SHA、本地短 SHA/无 Git 回退包版本的兼容行为；Node 本地/CI/镜像均 MUST 使用完整 git SHA，必需依赖不可用返回 503。所有响应 MUST 脱敏且包含 version。Cloudflare 响应 SHALL 另含当前 Worker 版本 ID（`workerVersionId`，来自 version_metadata 绑定），MUST NOT 包含版本 tag、时间等其他元数据。（O2）模板配置关闭账号的 Cloudflare 站点 SHALL 返回 200 且 db.status 为 disabled，MUST NOT 报告为 up；带账号的站 MUST NOT 返回 disabled。

#### Scenario: 数据库正常
- **WHEN** 探活请求 Cloudflare health 且数据库可达
- **THEN** 返回 200，包含 db.latencyMs 与 version

#### Scenario: 数据库不可达
- **WHEN** 数据库连接失败或超过 5 秒探测上限
- **THEN** 返回 503 并标明数据库不可用，不泄露连接串或主机名

#### Scenario: 区分部署版本
- **WHEN** CI 以完整 commit SHA 构建并部署 web
- **THEN** health 无论 200 或 503 的 version 都等于该完整 SHA

#### Scenario: Node 本地完整版本
- **WHEN** 在本地 Git checkout 构建 Node web 或从归档显式提供合法完整 APP_VERSION
- **THEN** health version 为完整 40 位 SHA，不能回退短 SHA 或包版本

#### Scenario: 不带账号的站
- **WHEN** 探活请求不带账号的正式站点
- **THEN** 返回 200，db.status 为 disabled，并包含 version、workerVersionId 与前置版本

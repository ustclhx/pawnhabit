import { resolveTestDatabase } from '@pawnhabit/db/test-database'
import { defineConfig } from 'vitest/config'

// 未配置数据库时只跑离线用例；配置了则必须是同一个隔离库（@pawnhabit/db/test-database）。
const database = resolveTestDatabase('@pawnhabit/entitlements')
if (database) {
  process.env.MIGRATION_DATABASE_URL = database.migratorUrl
  process.env.ENTITLEMENTS_TEST_DATABASE_URL = database.appUrl
}

export default defineConfig({
  test: {
    environment: 'node',
    ...(database ? { globalSetup: ['@pawnhabit/db/test/global-setup'] } : {}),
  },
})

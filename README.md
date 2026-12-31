# PawnHabit

[pawnhabit.com](https://pawnhabit.com)：面向 800–1600 分棋手的免费棋局复盘工具。导入下完的 Chess.com 或 Lichess 对局，
在浏览器里用 Stockfish 19 分析，再用英文白话讲清输在哪一步、为什么、下次先问自己什么。

PawnHabit 是独立工具，与 Chess.com、Lichess、FIDE、Stockfish 没有关联，也未获其认可。

## 页面

| 路径 | 内容 |
|---|---|
| `/` | 首页与导入入口 |
| `/chess-review` | 单局复盘 |
| `/chess-weakness-report` | 30 局弱点报告 |
| `/blunder-puzzles` | 自己棋局里的错题 |
| `/pricing` | 计划价格，只读，尚未收费 |
| `/licenses` | 引擎源码、许可全文与全部浏览器依赖 |
| `/legal/privacy`、`/legal/terms`、`/legal/refund` | 隐私、条款与退款 |

棋类代码都在 `apps/web/src/features/chess`。引擎在访客的设备上运行；服务端只有 `/api/chess/import`，按用户名排队取公开对局，不保存。

## 本地运行

需要 Node >=22 与根 `package.json` 声明的 pnpm 版本，不需要数据库和密钥：

```sh
pnpm install --frozen-lockfile
pnpm dev:demo      # 改代码即时生效
pnpm preview:demo  # 先构建，再看与正式产物相同的页面
```

启动后核对关掉脚本也读得到的内容：

```sh
node apps/web/scripts/chess-static-check.ts --base http://localhost:3000
pnpm --filter @pawnhabit/web check:geo http://localhost:3000
```

改规则卡或示例数据后，运行 `apps/web/scripts/chess-facts-report.ts` 与 `chess-prepare.ts`。升级浏览器依赖后，构建会要求用
`apps/web/scripts/browser-licenses.mjs` 更新许可清单。

## 项目约定

本项目由 `saas-template` 生成，来源版本记录在 `.template-base.json`。开发约定见 [AGENTS.md](AGENTS.md)，
上线准备见 [PROJECT_SETUP.md](PROJECT_SETUP.md)，架构见 [文档目录](docs/README.md)。

第三方组件各有许可，见 `/licenses` 与 `apps/web/public/licenses/`。Stockfish 按 GPLv3 分发，完整源码随站提供。

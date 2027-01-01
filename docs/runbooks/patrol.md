# 定时巡检

`scripts/patrol/patrol.project.mjs` 给 Orca 定时任务的 `--precheck` 用：网站正常时不唤醒模型，确实坏了才唤醒。
只读访问正式站，不用任何密钥。

## 两个入口

- `hourly`：首页、`/chess-review`、`/api/health`（状态码、页面大标题、自检结果、两部分程序版本一致）。
- `daily`：先做 `hourly` 的全部，再查其他公开页与关闭的地址、收录标记（按线上那一版的 `SITE_INDEXABLE`）、
  条款主体与法律、www 与 http 跳转、没有 Cloudflare 统计脚本、扫描路径返回 403，以及 Chess.com、Lichess 各导入一次。

## 退出码与判定

| 退出码 | 含义 | precheck 的结果 |
| --- | --- | --- |
| `0` | 网站有故障，或巡检脚本自己出错 | 唤醒 bot |
| `1` | 网站正常，或本机网络没查成 | 跳过 |

- 有项目没过时隔 1 分钟只重查这些项，**连续 3 轮没过才算故障**。
- 每轮没过时查对照站（Cloudflare、Google、Apple）。Cloudflare 不通，或另两个都不通，这一轮记为「没查成」。
- 对局平台限流或出故障，连续 3 轮同样算故障，摘要写明是对方的问题。
- `0` 和 `1` 只在脚本跑起来后有意义：Node 路径或脚本路径写错时 precheck 也会跳过，所以要偶尔看日志确认它在跑。

## 结果在哪

都在仓库目录下、已忽略的 `test-results/patrol/`：

- `report.md`：最近一次巡检的中文摘要（两个入口共用，每次覆盖）。
- `patrol.log`：每次一行（时间、入口、结果、没过的项），保留最近 200 行。

## 建立定时任务

限时：脚本自己的总时限是 `hourly` 240 秒、`daily` 420 秒，装得下 3 轮全部超时的最坏情况
（每轮分别最多 25 秒、70 秒，加两次 1 分钟间隔）。`--precheck-timeout` 要比它长，分别用 300 和 480
（Orca 默认 60 秒会在第 2 轮前就超时跳过，上限 600）。

`<node>` 用 `which node` 的绝对路径（24.5 以上，更早的版本不认代理变量），`<仓库>` 用一个保持在 main 最新的检出的绝对路径。
脚本有 `HTTP_PROXY`／`HTTPS_PROXY` 就走代理，没有就直连，不读系统代理设置。

```sh
orca automations create --name "PawnHabit 每小时巡检" --bot <bot> --agent claude --model <模型，常规用 Sonnet> \
  --trigger "7 * * * *" \
  --precheck "<node> <仓库>/scripts/patrol/patrol.project.mjs hourly" --precheck-timeout 300 \
  --prompt "PawnHabit 巡检发现问题。先读 <仓库>/test-results/patrol/report.md，按 <仓库>/docs/runbooks/patrol.md 的「被唤醒后」处理。"

orca automations create --name "PawnHabit 每日巡检" --bot <bot> --agent claude --model <模型，常规用 Sonnet> \
  --trigger "30 9 * * *" \
  --precheck "<node> <仓库>/scripts/patrol/patrol.project.mjs daily" --precheck-timeout 480 \
  --prompt "PawnHabit 巡检发现问题。先读 <仓库>/test-results/patrol/report.md，按 <仓库>/docs/runbooks/patrol.md 的「被唤醒后」处理。"
```

## 被唤醒后

1. 读 `test-results/patrol/report.md`。开头是「巡检脚本自己出错了」时，网站好坏未知，先排查脚本。
2. 复核：看摘要写的是哪个入口，再跑一次同一个入口（`node scripts/patrol/patrol.project.mjs hourly` 或 `daily`）。
   先读后跑，因为复核会覆盖摘要。`daily` 每轮导入两次，10 分钟内同一网络限 10 次，不要连着反复跑。
3. 复核为 `1` 且摘要是「网站正常」：已经恢复，说明时间和现象即可。复核为「没查成」：按原摘要提醒，并写明没能复核。
4. 复核仍为 `0`：把摘要里的哪里坏了、访客受什么影响、从几点开始告诉主人。摘要写着「更早的巡检……就在报故障」
   且同一问题已经提醒过时，不重复提醒。

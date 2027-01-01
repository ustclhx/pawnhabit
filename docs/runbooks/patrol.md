# 定时巡检

给 Orca 定时任务的 `--precheck` 用：网站正常时不唤醒模型，确实坏了或巡检本身出问题才唤醒。只读访问正式站，不用任何密钥。

入口是 `scripts/patrol/patrol.project.sh <hourly|daily> <node 绝对路径>`：它给 Node 脚本限时，并把结果换成
precheck 的退出码。

## 两个入口

- `hourly`：首页、`/chess-review`、`/api/health`（页面大标题、自检结果、两部分程序版本是同一个提交号）。
- `daily`：先做 `hourly` 的全部，再查其他公开页、给搜索引擎读的文件、关闭的地址、收录标记、条款主体与法律、
  www 与 http 跳转、www 静态文件、没有 Cloudflare 统计脚本、扫描路径返回 403，以及 Chess.com、Lichess 各导入一次。

收录标记按线上那次提交里的 `SITE_INDEXABLE` 判断（公开页查响应头和页面标签）；本地检出里没有那次提交时写
「这次没查」。登录、后台、接口和 www 静态文件不随开关，永远应当不被收录。

## 退出码与判定

| precheck 退出码 | 含义 |
| --- | --- |
| `0`（唤醒） | 网站故障；巡检超时没能确认；脚本没跑起来 |
| `1`（跳过） | 网站正常，或这次没查成 |

- 有项目没过时隔 1 分钟只重查这些项，**一项连续 3 轮都确认没过才算故障**。
- 拿到了本站的应答但不对：算本站没过，与对照站无关。
- 没连上本站：查对照站（Cloudflare、Google、Apple，明文 http 另查一个）。对照站通，算没过，摘要写
  「这台电脑连不上本站」；Cloudflare 不通或另两个都不通、代理明确拒绝，这一轮记没查成。
- 本站按访客限次拒绝导入：该项记没查成。样本棋手近期没有对局：不算没过，只注明。
- 时限内没跑完 3 轮：记「巡检超时」，唤醒。

## 结果在哪

都在仓库目录下、已忽略的 `test-results/patrol/`：

- `report-hourly.md`、`report-daily.md`：各入口最近一次的中文摘要，开头写着入口和时间。
- `patrol.log`：每次一行（时间、入口、结果、看到的现象和原始代码），保留最近 200 行。

## 建立定时任务

限时层层收紧：3 轮全部超时的最坏情况（每小时约 195 秒、每天约 345 秒）< 脚本自己的时限（240、420 秒）
< 启动器的限时（270、450 秒）< `--precheck-timeout`（300、480 秒；Orca 默认 60 秒，不够）。

`<node>` 用 `which node` 的绝对路径（Node 22.23 与 26.12 验证过认代理变量），`<仓库>` 用一个保持在 main
最新的检出的绝对路径。两个路径在命令里都要带引号。脚本有 `HTTP_PROXY`／`HTTPS_PROXY` 就走代理，没有就直连，
不读系统代理设置。

```sh
orca automations create --name "PawnHabit 每小时巡检" --bot <bot> --agent claude --model <模型，常规用 Sonnet> \
  --trigger "7 * * * *" \
  --precheck "/bin/sh '<仓库>/scripts/patrol/patrol.project.sh' hourly '<node>'" --precheck-timeout 300 \
  --prompt "PawnHabit 每小时巡检（hourly）唤醒了你。按 <仓库>/docs/runbooks/patrol.md 的「被唤醒后」处理。"

orca automations create --name "PawnHabit 每日巡检" --bot <bot> --agent claude --model <模型，常规用 Sonnet> \
  --trigger "30 9 * * *" \
  --precheck "/bin/sh '<仓库>/scripts/patrol/patrol.project.sh' daily '<node>'" --precheck-timeout 480 \
  --prompt "PawnHabit 每日巡检（daily）唤醒了你。按 <仓库>/docs/runbooks/patrol.md 的「被唤醒后」处理。"
```

启动器的路径本身写错时，precheck 拿到的是非 0 退出码，会一直静默跳过：建好后看一次 `patrol.log` 确认有新行。

## 被唤醒后

1. 读自己这个入口的摘要（`test-results/patrol/report-<入口>.md`）。先核对开头的入口和时间是不是这一次
   （时间应在唤醒前 10 分钟内）；不是、或文件不存在，按「巡检工具出错」处理。
2. 开头是「巡检脚本没跑起来」时，网站好坏未知：手动运行
   `<node> <仓库>/scripts/patrol/patrol.project.mjs <入口>` 看报错（退出码 10、11 是正常结束）。
3. 复核只查没过的那几项，用摘要里的「复核地址」（`curl -sS -D - '<地址>'`），不要重跑整套。
   - 复核导入接口前至少等 10 分钟（同一网络 10 分钟限 10 次，主人自己上网站导入也算在里面）。
   - 平台限流后，全站约 1 分钟内不能从那个平台导入，访客和复核共用，不要连着试。
4. 复核已经正常：说明时间和现象即可。仍不正常或没法复核：把摘要里的哪里坏了、访客受什么影响、从几点开始
   告诉主人，并照摘要的说法区分是本站、对局平台还是本机网络。摘要写着「更早的巡检……就在报故障」
   且同一问题已经提醒过时，不重复提醒。

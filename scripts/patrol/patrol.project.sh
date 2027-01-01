#!/bin/sh
# 定时任务 --precheck 的入口：退出码 1 = 不唤醒，0 = 唤醒。用法与限时见 docs/runbooks/patrol.md。
#   /bin/sh patrol.project.sh <hourly|daily> <node 绝对路径>
# 只有 Node 脚本返回 10（正常或没查成）才返回 1。返回 11 是它已写好摘要、需要唤醒。其余一切都是没跑起来，同样唤醒：
# Node 不存在或版本不行、语法错误、脚本出错、超时被结束。Node 出错时默认退出码是 1，不能直接交给 Orca。
case $1 in
  hourly) mode=hourly label=每小时巡检 limit=270 ;;
  daily) mode=daily label=每日巡检 limit=450 ;;
  *) mode=unknown label=入口名不对 limit=270 ;;
esac
here=$(cd "$(dirname "$0")" && pwd)
out=$here/../../test-results/patrol

# 限时短于 precheck 的限时：被 Orca 结束的话会当成跳过。exec 失败时 perl 默认以 0 退出，改成惯用的 127
/usr/bin/perl -e 'alarm shift; exec @ARGV; exit 127' "$limit" "$2" "$here/patrol.project.mjs" "$1"
code=$?
case $code in
  10) exit 1 ;;
  11) exit 0 ;;
esac

at=$(date '+%Y-%m-%d %H:%M:%S %z' | sed 's/..$/:&/')
text="# 巡检结果：巡检脚本没跑起来

入口：${label}（${mode}）
时间：${at}（本机时间）

这次没能查网站，网站好坏还不知道。需要人看一下巡检脚本（退出码 ${code}）。"
printf '%s\n' "$text"
# 下面写不进去也照样唤醒
{
  mkdir -p "$out"
  printf '%s\n' "$text" >"$out/report-$mode.md.$$.tmp" && mv -f "$out/report-$mode.md.$$.tmp" "$out/report-$mode.md"
  {
    tail -n 199 "$out/patrol.log"
    printf '%s\t%s\t脚本没跑起来\t退出码 %s\n' "$at" "$mode" "$code"
  } >"$out/patrol.log.$$.tmp" && mv -f "$out/patrol.log.$$.tmp" "$out/patrol.log"
} 2>/dev/null
exit 0

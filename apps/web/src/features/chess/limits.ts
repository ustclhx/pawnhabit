/**
 * 分析规则里的数字，代码与页面文字共用。首页也引用它：只放数字，不导入任何模块，
 * 否则棋规库与引擎客户端会跟着进首页脚本。
 */

/** 比最好的走法差这么多（百分点）以内都算好棋，超过才算失误。找失误与判题用同一条线 */
export const MISTAKE_LOSS = 5
/** 一盘最多讲几步。与 facts/coach.ts 的 MAX_LESSONS 相同，由 home-guide.test.tsx 核对 */
export const LESSONS = 8

/** 一份报告最多看几盘；按用户名一次也取这么多 */
export const REPORT_GAMES = 30
/** 按用户名取 Chess.com 的对局时，最多看几个有对局的月份 */
export const CHESS_COM_MONTHS = 2
/** 满这么多盘先给初判 */
export const FIRST_LOOK = 10
/** 走之前胜率低于这个值的不计：已经输定的局面里，怎么走都说明不了习惯 */
export const MIN_WIN = 15
/** 少于这么多盘出现就不下结论 */
export const MIN_GAMES = 4
/** 报告里最多列几盘证据 */
export const MAX_EVIDENCE = 5

export const PUZZLES = 5
/** 最好的走法要比第二好的强这么多，答案才唯一到能当题 */
export const PUZZLE_GAP = 15

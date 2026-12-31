/**
 * 用网站同一套引擎与规则批量跑公开对局，统计六类毛病的分布并核对每张短卡。
 * 单局精算与 30 局报告的轻扫各算各的，任何一边 UNCLEAR 超过 35%、任何一张卡有非法走法、错的格子或超长，都以失败退出。
 *
 *   node apps/web/scripts/chess-facts-report.ts [--cards <输出.md>] [--cache <引擎结果.json>] [--jobs 4]
 *
 * --cache 指定的文件存在就直接用，不存在则算完写入；规则改了不必重跑引擎。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import {
  ANALYSIS_VERSION,
  type AnalysisProgress,
  analyzeGame,
  EMPTY_PROGRESS,
  isMistake,
  MISTAKE_LOSS,
} from '../src/features/chess/analysis/analyze.ts'
import { type Card, countWords, explain } from '../src/features/chess/facts/card.ts'
import { cardOf } from '../src/features/chess/facts/coach.ts'
import { type MistakeFactsV1, mistakeFacts } from '../src/features/chess/facts/facts.ts'
import { cardProblems, JARGON } from '../src/features/chess/facts/verify.ts'
import { BANDS } from '../src/features/chess/game/bands.ts'
import { type ParsedGame, parseGame } from '../src/features/chess/game/pgn.ts'
import { conclusion, type SavedReport } from '../src/features/chess/report/report.ts'
import { createNodeEngine } from './chess-engine-node.ts'

const MAX_UNCLEAR = 0.35
const { values } = parseArgs({
  options: {
    cards: { type: 'string' },
    cache: { type: 'string' },
    jobs: { type: 'string', default: '4' },
  },
})
const data = (name: string) =>
  readFileSync(new URL(`../src/features/chess/data/${name}`, import.meta.url), 'utf8')

const samples = ['sample-1-800-1100', 'sample-2-1100-1400', 'sample-3-1400-1600'].map((name) =>
  data(`${name}.pgn`),
)
const pack = data('sample-30-games.pgn')
  .split(/\n(?=\[Event )/)
  .filter((text) => text.trim())
const games = [...samples, ...pack].map(parseGame)

interface Cache {
  readonly version: string
  readonly progress: Record<string, AnalysisProgress>
}
const saved: Cache | null =
  values.cache && existsSync(values.cache) ? JSON.parse(readFileSync(values.cache, 'utf8')) : null
const progress = saved?.version === ANALYSIS_VERSION ? saved.progress : {}
// 三盘示例直接用页面展示的那份结果：另算一遍，接近的着法可能选得不同，导出的卡就和页面对不上
const shown: { version: string; games: Record<string, AnalysisProgress> } = JSON.parse(
  data('prepared-games.json'),
)
if (shown.version !== ANALYSIS_VERSION) throw new Error('示例过期，先跑 chess-prepare.ts')
for (const [index, id] of ['800-1100', '1100-1400', '1400-1600'].entries()) {
  const hash = games[index]?.hash
  const known = shown.games[id]
  if (hash && known) progress[hash] = known
}
const waiting = games.filter(({ hash }) => !progress[hash])
if (waiting.length > 0) {
  const { signal } = new AbortController()
  await Promise.all(
    Array.from({ length: Number(values.jobs) }, async () => {
      const engine = createNodeEngine()
      for (let game = waiting.shift(); game; game = waiting.shift()) {
        let result = EMPTY_PROGRESS
        for (const side of ['white', 'black'] as const)
          result = await analyzeGame(game, side, result, engine, signal, () => {})
        progress[game.hash] = result
      }
      engine.release()
    }),
  )
  if (values.cache)
    writeFileSync(values.cache, JSON.stringify({ version: ANALYSIS_VERSION, progress }))
}

interface Entry {
  readonly game: ParsedGame
  readonly index: number
  readonly loss: number
  readonly facts: MistakeFactsV1
}
const entries: Entry[] = games.flatMap((game, index) =>
  Object.values(progress[game.hash]?.refined ?? {})
    .filter(({ loss }) => isMistake(loss))
    .sort((a, b) => a.ply - b.ply)
    .flatMap((refined) => {
      const facts = mistakeFacts(game, refined)
      return facts ? [{ game, index, loss: refined.loss, facts }] : []
    }),
)

const share = (part: number, whole: number) => `${((part / Math.max(1, whole)) * 100).toFixed(1)}%`
function distribution(title: string, list: readonly Entry[]): number {
  const counts = new Map<string, number>()
  for (const { facts } of list) counts.set(facts.habit, (counts.get(facts.habit) ?? 0) + 1)
  const unclear = counts.get('UNCLEAR') ?? 0
  const parts = ['REPLY', 'THREAT', 'LOOSE', 'CHANCE', 'KING', 'CONVERT', 'UNCLEAR'].map(
    (habit) => `${habit} ${counts.get(habit) ?? 0}`,
  )
  console.log(
    `${title}：${list.length} 步 | ${parts.join('，')} | UNCLEAR ${share(unclear, list.length)}`,
  )
  return unclear / Math.max(1, list.length)
}
const unclear = distribution(`3 盘示例 + 30 局包，损失超过 ${MISTAKE_LOSS} 点`, entries)
distribution(
  '　其中 3 盘示例',
  entries.filter(({ index }) => index < samples.length),
)
distribution(
  '　其中 30 局包',
  entries.filter(({ index }) => index >= samples.length),
)
distribution(
  '　其中损失 ≥ 12 点',
  entries.filter(({ loss }) => loss >= 12),
)

// 报告入口自己的比例：读提前算好的那份，不和上面的单局精算混在一起
const prepared: SavedReport = JSON.parse(data('prepared-report.json'))
const report = conclusion(prepared).verdict
const reportUnclear = (report?.unclear ?? 1) / Math.max(1, report?.mistakes ?? 0)
const clarified = Object.values(prepared.scans).reduce(
  (sum, { clarified: { asked, unclear, explained, dropped } }) => ({
    asked: sum.asked + asked,
    unclear: sum.unclear + unclear,
    explained: sum.explained + explained,
    dropped: sum.dropped + dropped,
  }),
  { asked: 0, unclear: 0, explained: 0, dropped: 0 },
)
console.log(
  `30 局报告轻扫：${report?.mistakes} 步 | UNCLEAR ${report?.unclear}（${share(report?.unclear ?? 0, report?.mistakes ?? 0)}）；复核 ${clarified.asked} 步（其中说不清 ${clarified.unclear} 步，说清了 ${clarified.explained} 步），其实不算失误 ${clarified.dropped} 步`,
)

const problems = entries.flatMap(({ facts, game }) =>
  BANDS.flatMap((band) =>
    [explain(facts, band), cardOf(facts, band).card].flatMap((card) => [
      ...cardProblems(facts, card),
      ...(band === '800–1100' && JARGON.test(Object.values(card).join(' ')) ? ['用了行话'] : []),
    ]),
  ).map((problem) => `${game.url} 第 ${facts.id.split(':')[1]} 个半回合：${problem}`),
)
const longest = Math.max(
  ...entries.flatMap(({ facts }) =>
    BANDS.map((band) => countWords(Object.values(explain(facts, band)).join(' '))),
  ),
)
const illegal = problems.filter((text) => /非法走法|对不上|不在已验证/.test(text)).length
console.log(
  `核对 ${entries.length * BANDS.length} 张规则卡：最长 ${longest} 词，非法或无出处的走法 ${illegal}，问题合计 ${problems.length}`,
)
for (const problem of problems.slice(0, 20)) console.log(`  ${problem}`)

const cardText = (card: Card) => [
  `> **${card.headline}**`,
  `> **What happened** ${card.happened}`,
  `> **Better** ${card.better}`,
  ...(card.ask ? [`> **Next time, ask** ${card.ask}`] : []),
]
if (values.cards) {
  const lines = [
    '# 3 盘示例：自动规则卡全文',
    '',
    '由 `apps/web/scripts/chess-facts-report.ts` 生成。这里全部是规则自动写出的文字，不含人工精校。',
    '「惩罚线」与「更好的线」是引擎结果，逐手经 chess.js 验证。',
  ]
  for (const [index, game] of games.slice(0, samples.length).entries()) {
    lines.push(
      '',
      `## 第 ${index + 1} 盘：${game.white.rating} vs ${game.black.rating}（${game.url}）`,
    )
    for (const { facts, loss } of entries.filter((entry) => entry.index === index)) {
      const number = facts.fenBefore.split(' ')[5]
      const san = (steps: readonly { san: string }[]) => steps.slice(0, 5).map((step) => step.san)
      lines.push(
        '',
        `### ${number}${facts.side === 'w' ? '.' : '...'} ${facts.played.san}（${facts.side === 'w' ? '白' : '黑'}，${facts.habit}，胜率 ${facts.winBefore.toFixed(0)}% → ${facts.winAfter.toFixed(0)}%，损失 ${loss.toFixed(0)} 点${cardOf(facts, '1100–1400').source === 'curated' ? '，页面上另有精校卡' : ''}）`,
        '',
        `- 走前局面：\`${facts.fenBefore}\``,
        `- 惩罚线：${san(facts.refutation).join(' ')}`,
        `- 更好的线：${san(facts.bestLine).join(' ')}`,
      )
      for (const band of BANDS) {
        const card = explain(facts, band)
        const words = countWords(Object.values(card).join(' '))
        lines.push('', `**${band}**（${words} 词）`, '', cardText(card).join('\n>\n'))
      }
    }
  }
  writeFileSync(values.cards, `${lines.join('\n')}\n`)
}

if (unclear > MAX_UNCLEAR || reportUnclear > MAX_UNCLEAR || problems.length > 0) {
  console.error('未通过：UNCLEAR 超过 35%，或有短卡没过核对')
  process.exitCode = 1
}

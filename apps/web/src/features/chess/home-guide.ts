import { ENGINE_RELEASE } from './engine/release.ts'
import { BANDS, HIGHEST, LOWEST } from './game/bands.ts'
import { HABITS } from './habits.ts'
import {
  CHESS_COM_MONTHS,
  FIRST_LOOK,
  LESSONS,
  MAX_EVIDENCE,
  MIN_GAMES,
  MIN_WIN,
  MISTAKE_LOSS,
  PUZZLE_GAP,
  PUZZLES,
  REPORT_GAMES,
} from './limits.ts'
import { IMPORT_LIMIT_NOTE } from './plans.ts'
import { ROOK_SAMPLE } from './samples.ts'

// 首页后半段的正文与常见问题：页面、FAQ 结构化数据与 /llms-full.txt 共用，所以每段都要能离开首页单独读懂。
// 数字一律从代码常量取值，不手写。只有段落能写链接：[文字](地址)，地址限站内公开页与 https。
// 以上都由 home-guide.test.tsx 核对。

export interface GuideList {
  /** 有先后顺序的步骤 */
  readonly ordered?: true
  readonly items: readonly { readonly lead: string; readonly text: string }[]
}

export interface GuideSection {
  readonly title: string
  readonly blocks: readonly (string | GuideList)[]
}

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
const word = (count: number) => WORDS[count] ?? String(count)

const [blunder, reply] = ROOK_SAMPLE.played
const levels = BANDS.join(', ').replace(/, ([^,]*)$/, ', and $1')
const engineMb = ((ENGINE_RELEASE.wasm.bytes + ENGINE_RELEASE.script.bytes) / 1e6).toFixed(1)
/** 固定到一次提交，行号不会漂 */
const LICHESS_FORMULA =
  'https://github.com/lichess-org/scalachess/blob/0c0c37f038aa4262741af1cef30653bedbc12dc3/core/src/main/scala/eval.scala#L101-L110'

export const HOME_GUIDE: readonly GuideSection[] = [
  {
    title: 'What this free chess analyzer does',
    blocks: [
      `PawnHabit is a free chess analyzer for players rated ${LOWEST}–${HIGHEST} who want to know why a move was bad, not just that it was bad. Give it a finished game and it picks out up to ${LESSONS} key mistakes on your side. Each one gets a short card in plain English: what happened, what to play instead, and, when the cause is clear, one question to ask next time.`,
      'Start with [game analysis](/chess-review) for one game, or use the [30-game report](/chess-weakness-report) to look for the habit that costs you the most.',
    ],
  },
  {
    title: 'More than an engine score',
    blocks: [
      `An engine gives you a score, such as +1.3, and a line of moves. Take [this public Lichess game](${ROOK_SAMPLE.gameUrl}), where White played ${blunder}. Our card shows the reply that ends the game (${reply.replace('#', '')}, checkmate), a better move (${ROOK_SAMPLE.better}), and the question to ask before you move.`,
      `We turn engine scores into a win chance from 0% to 100%, with a formula adapted from [Lichess’s open-source code](${LICHESS_FORMULA}). A move counts as a mistake when it leaves your win chance more than ${MISTAKE_LOSS} points below the best move’s.`,
      'Stockfish finds the moves. Most explanations are written by fixed rules, and a few, for positions in our sample games, were prepared in advance. Each one is checked against the position before you see it. If it does not pass, you see a better move without an explanation. The engine’s own moves and scores are under “Engine lines”.',
    ],
  },
  {
    title: 'How to review one game',
    blocks: [
      {
        ordered: true,
        items: [
          {
            lead: 'Open a game.',
            text: `Enter a Chess.com or Lichess username and choose from up to ${REPORT_GAMES} recent games, or paste one game’s PGN, the text record of its moves.`,
          },
          {
            lead: 'Check your side.',
            text: 'The first time you open a pasted game, you see it from White’s side. If you played Black, change it under “You played”.',
          },
          {
            lead: 'Look at the win chance chart.',
            text: 'Higher is better for White, lower is better for Black. Dashed lines mark your costly moves.',
          },
          {
            lead: 'Read the costliest mistake first.',
            text: 'Use “Play threat” or “Play better line” to watch the moves on the board.',
          },
          {
            lead: 'Find a better move yourself.',
            text: `Choose “Try this move” and play on the board. Your move passes if its win chance is no more than ${MISTAKE_LOSS} points below the recommended move’s.`,
          },
        ],
      },
      `Explanations come in ${word(BANDS.length)} levels: ${levels}. We start with the one closest to your rating in the PGN, or the middle one if there is no rating. You can change it. Your side and level are usually kept when you open that game again.`,
    ],
  },
  {
    title: 'What the 30-game report shows',
    blocks: [
      `The [30-game report](/chess-weakness-report) goes through up to ${REPORT_GAMES} finished games of standard chess and looks only at your own moves. Mistakes with a clear cause are sorted into ${word(Object.keys(HABITS).length)} habits, such as “${HABITS.REPLY.name}”. If you have more than ${FIRST_LOOK} games, you get a first look once ${FIRST_LOOK} are checked. It may change when the rest are done.`,
      {
        items: [
          {
            lead: 'Your top habit.',
            text: `We name one only if it shows up in at least ${MIN_GAMES} different games. Otherwise the report says there is no clear pattern yet.`,
          },
          {
            lead: 'Total win chance lost.',
            text: `For each habit, only the worst mistake in each game counts. Moves made when your win chance was already below ${MIN_WIN}% are left out.`,
          },
          {
            lead: 'Games that show it.',
            text: `Up to ${MAX_EVIDENCE} games with your top habit. Select one to go straight to the move that went wrong.`,
          },
          {
            lead: 'Results, openings, and time.',
            text: 'Your results as White and Black, your most played openings, and, if your games include clock times, the number of games where you rushed when low on time.',
          },
        ],
      },
    ],
  },
  {
    title: 'Where your practice puzzles come from',
    blocks: [
      `Your own [practice puzzles](/blunder-puzzles) come from your latest 30-game report. We pick up to ${PUZZLES} positions where your top habit cost you, no more than one per game. A position is used only if the best move is at least ${PUZZLE_GAP} win-chance points ahead of the second best.`,
      'When you have no puzzles from your own games, you will see examples from public Lichess games.',
    ],
  },
  {
    title: 'What PawnHabit cannot do',
    blocks: [
      {
        items: [
          {
            lead: 'Explain every mistake.',
            text: 'Some have no single clear cause. The card then says so and shows you a better move.',
          },
          {
            lead: 'Analyze as deeply as possible.',
            text: 'We limit the work on each move so it can run on your device. A deeper analysis elsewhere may prefer a different move.',
          },
          {
            lead: 'Analyze variants.',
            text: 'Only standard chess works, not Chess960.',
          },
          {
            lead: 'Move your games to another device.',
            text: 'There are no accounts, so saved games and reports stay in the browser you used.',
          },
        ],
      },
    ],
  },
]

export const HOME_FAQ_TITLE = 'Common questions'

export const HOME_FAQ: readonly { readonly q: string; readonly a: string }[] = [
  {
    q: 'Is this chess analyzer really free?',
    a: `Yes. Everything here is free today, with no signup and no limit on how many games you analyze. ${IMPORT_LIMIT_NOTE} PawnHabit takes no payments now.`,
  },
  {
    q: 'What device do I need?',
    a: `A phone, tablet, or computer with an up-to-date browser. There is nothing to install. Your browser loads the engine (about ${engineMb} MB) the first time it is needed. A running analysis pauses when you switch to another tab or app and continues when you come back.`,
  },
  {
    q: 'Where do my games go?',
    a: 'A PGN you paste stays in your browser. If you enter a username (no password needed), our server gets your recent public games from Chess.com or Lichess and passes them to your browser. We do not save the username or the games in a database. Games you open and your latest report are saved in your browser. To delete them, choose “Clear all saved games and report” or clear this site’s data in your browser settings.',
  },
  {
    q: `Do I need ${REPORT_GAMES} games for the report?`,
    a: `No. It uses up to ${REPORT_GAMES} games, with all time controls together. To name a top habit, it needs to see that habit in at least ${MIN_GAMES} of them. If you enter a Chess.com username, we look at no more than the last ${word(CHESS_COM_MONTHS)} months in which you played.`,
  },
]

const guideBlock = (block: string | GuideList) =>
  typeof block === 'string'
    ? block
    : block.items
        .map(({ lead, text }, index) => `${block.ordered ? `${index + 1}.` : '-'} ${lead} ${text}`)
        .join('\n')

/** 同一份正文的 Markdown 写法，给 /llms-full.txt 用 */
export const homeGuideMarkdown = (): string =>
  [
    ...HOME_GUIDE.flatMap(({ title, blocks }) => [`## ${title}`, ...blocks.map(guideBlock)]),
    `## ${HOME_FAQ_TITLE}`,
    ...HOME_FAQ.flatMap(({ q, a }) => [`### ${q}`, a]),
  ].join('\n\n')

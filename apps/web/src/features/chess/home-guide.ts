// 首页后半段的正文与常见问题：页面、FAQ 结构化数据与 /llms-full.txt 共用。
// 段落里的链接写成 [文字](地址)。数字都来自分析代码里的常量，改了那边要同步改这里（home-guide.test.ts 核对）。

export interface GuideList {
  /** 有先后顺序的步骤 */
  readonly ordered?: true
  readonly items: readonly { readonly lead: string; readonly text: string }[]
}

export interface GuideSection {
  readonly title: string
  readonly blocks: readonly (string | GuideList)[]
}

export const HOME_GUIDE: readonly GuideSection[] = [
  {
    title: 'What this free chess analyzer does',
    blocks: [
      'PawnHabit is a free chess analyzer for players rated 800–1600 who want to know why a move was bad, not just that it was bad. Give it a finished game and it picks out up to 8 key mistakes on your side. Each one gets a short card in plain English: what happened, what to play instead, and, when the cause is clear, one question to ask next time.',
      'There are three parts. [Game analysis](/chess-review) explains one game. The [30-game report](/chess-weakness-report) looks for the habit that costs you the most. [Practice puzzles](/blunder-puzzles) let you replay positions where that habit hurt you.',
    ],
  },
  {
    title: 'More than an engine score',
    blocks: [
      'An engine gives you a score, such as +1.3, and a line of moves. The rest is up to you. In the example above, the card shows the reply that ends the game (Rb1, checkmate), a better move (Rb5), and the question to ask before you move.',
      'We turn engine scores into a win chance from 0% to 100%, using the [formula in Lichess’s open-source code](https://github.com/lichess-org/scalachess/blob/master/core/src/main/scala/eval.scala). A move counts as a mistake when it leaves your win chance more than 5 points below the best move’s.',
      'The cards for your games are not written by an AI chatbot. Stockfish finds the moves, fixed rules write the explanation, and each card is checked against the position before you see it. If it does not pass, you see the better move without an explanation. The engine’s own moves and scores are still there under “Engine lines”.',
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
            text: 'Enter a Chess.com or Lichess username and choose from up to 30 recent games, or paste one game’s PGN, the text record of its moves. You can also try a sample game.',
          },
          {
            lead: 'Check your side.',
            text: 'A pasted game opens from White’s side. If you played Black, change it under “You played”.',
          },
          {
            lead: 'Look at the win chance chart.',
            text: 'Higher is better for White, so lower is better for you if you played Black. Dashed lines mark your costly moves. Select any point on the chart to jump to that move.',
          },
          {
            lead: 'Read the costliest mistake first.',
            text: 'Use “Play threat” or “Play better line” to watch the moves on the board.',
          },
          {
            lead: 'Find a better move yourself.',
            text: 'Choose “Try this move” and play on the board. Your move passes if its win chance is within 5 points of the best.',
          },
        ],
      },
      'Explanations come in three levels: 800–1100, 1100–1400, and 1400–1600. We pick one from your rating in the game, and you can change it at any time.',
    ],
  },
  {
    title: 'What the 30-game report shows',
    blocks: [
      'The [30-game report](/chess-weakness-report) goes through your last 30 games, looks only at your own moves, and sorts your mistakes into the six habits listed above. A first look appears once 10 games are checked and may change when all 30 are done.',
      {
        items: [
          {
            lead: 'Your top habit.',
            text: 'We name one only if it shows up in at least 4 different games. Otherwise the report says there is no clear pattern yet.',
          },
          {
            lead: 'Total win chance lost.',
            text: 'Only the worst case of each habit in each game counts, so one messy game cannot decide the result. Moves made when your win chance was already below 15% are left out.',
          },
          {
            lead: 'Games that show it.',
            text: 'Up to 5 games. Select one to go straight to the move that went wrong.',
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
      'Your [practice puzzles](/blunder-puzzles) come from your latest 30-game report, not from a general collection. Once the report finds your top habit, we pick up to 5 positions where it cost you, no more than one per game. A position is used only if the best move is at least 15 win-chance points ahead of the second best.',
      'There are two hints: first the question for that habit, then the piece to move. If you have no report yet, or it found no clear habit, you will see example puzzles from public Lichess games.',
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
            text: 'We limit the work on each move so the analysis can run on your own device. In a close position, a deeper analysis elsewhere may prefer a different move.',
          },
          {
            lead: 'Analyze variants.',
            text: 'Only standard chess works, not Chess960 or other variants.',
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
    a: 'Yes. Game analysis, explanations, the 30-game report, and practice puzzles are all free today, with no daily limit and no signup. The prices above are planned, and PawnHabit takes no payments now.',
  },
  {
    q: 'What device do I need?',
    a: 'A phone, tablet, or computer with an up-to-date browser. There is nothing to install. Your browser loads the engine (about 1.8 MB) when you run your first analysis. How long an analysis takes depends on your device. It pauses when you switch to another tab or app and continues when you come back.',
  },
  {
    q: 'Where do my games go?',
    a: 'A PGN you paste stays in your browser. If you enter a username, no password is needed. Our server gets your recent public games from Chess.com or Lichess and passes them to your browser. We do not save the username or the games in a database. Games you open and your latest report are saved in your browser until you choose “Clear all saved games and report”.',
  },
  {
    q: 'Do I need 30 games for the report?',
    a: 'No. It uses the games it finds, up to 30, with all time controls together. It needs the same habit in at least 4 games to name it. For Chess.com, we look only at the last two months in which you played.',
  },
  {
    q: 'What if I am rated below 800 or above 1600?',
    a: 'You can still use it. The analysis is the same, and the explanations use the closest of the three levels.',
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

import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js'
import { type Card, countWords, lossProblems, WORD_LIMITS } from './card.ts'
import { VALUE } from './exchange.ts'
import { type ClaimType, type Material, type MistakeFactsV1, openedBy } from './facts.ts'
import { originOf, type Step, whereAfter } from './material.ts'

const PIECES: Record<string, PieceSymbol | undefined> = {
  pawn: 'p',
  knight: 'n',
  bishop: 'b',
  rook: 'r',
  queen: 'q',
  king: 'k',
}
const MOVE =
  /\bO-O(?:-O)?[+#]?|\b[KQRBN][a-h]?[1-8]?x?[a-h][1-8][+#]?|\b[a-h]x[a-h][1-8](?:=[QRBN])?[+#]?|\b[a-h][18]=[QRBN][+#]?/g

/** 同一步失误的三档讲解都要过核对：走法合法性与讲到的局面只算一次 */
const checked = new WeakMap<
  MistakeFactsV1,
  {
    readonly illegal: readonly string[]
    readonly steps: readonly Step[]
    readonly boards: readonly Chess[]
  }
>()
function evidence(facts: MistakeFactsV1) {
  const known = checked.get(facts)
  if (known) return known
  const { played, refutation, bestLine, fenBefore } = facts
  const steps = told(facts)
  const found = {
    illegal: [
      ...illegal(fenBefore, [played, ...refutation]),
      ...illegal(fenBefore, bestLine),
      ...(facts.harm?.line
        ? proven(fenBefore, [played, ...facts.harm.line], facts.harm, facts.side)
        : []),
      ...(facts.gain?.line ? proven(fenBefore, facts.gain.line, facts.gain, facts.side) : []),
    ],
    steps,
    boards: [fenBefore, ...steps.map(({ after }) => after)].map((fen) => new Chess(fen)),
  }
  checked.set(facts, found)
  return found
}

/** 重新从起点逐手走一遍，不相信事实里存的局面 */
function illegal(fen: string, line: readonly Step[]): string[] {
  const chess = new Chess(fen)
  for (const { san, after } of line) {
    try {
      chess.move(san)
    } catch {
      return [`非法走法 ${san}`]
    }
    if (chess.fen() !== after) return [`走完 ${san} 后局面对不上`]
  }
  return []
}

/** 证据线要逐手合法，吃到的子抵掉等价互换后，和账目列的一个不差 */
function proven(fen: string, line: readonly Step[], material: Material, side: Color): string[] {
  const problems = illegal(fen, line)
  const chess = new Chess(fen)
  const taken: Record<'lost' | 'won', PieceSymbol[]> = { lost: [], won: [] }
  for (const { san } of problems.length === 0 ? line : []) {
    const move = chess.move(san)
    if (move.captured) taken[move.color === side ? 'won' : 'lost'].push(move.captured)
  }
  const worth = (pieces: readonly PieceSymbol[]) =>
    pieces.reduce((sum, piece) => sum + VALUE[piece], 0)
  const within = (part: readonly PieceSymbol[], whole: readonly PieceSymbol[]) =>
    part.every(
      (piece) =>
        part.filter((item) => item === piece).length <=
        whole.filter((item) => item === piece).length,
    )
  if (
    !within(material.lost, taken.lost) ||
    !within(material.won, taken.won) ||
    worth(taken.won) - worth(taken.lost) !== worth(material.won) - worth(material.lost)
  )
    problems.push('演示的线和账目列的得失对不上')
  return problems
}

/** 短卡讲到哪几步：只有这几步里的走法和棋子能写进正文，线再往后的不算数 */
function told({ played, refutation, bestLine, harm, gain, mateIn, claims }: MistakeFactsV1) {
  const opened = claims.find(({ type }) => type === 'KING_OPENED')?.step ?? 0
  const until = mateIn === null ? Math.max(4, harm?.step ?? 0, opened) : refutation.length
  return [
    played,
    ...refutation.slice(0, until + 1),
    ...bestLine.slice(0, Math.max(2, gain?.step ?? 0) + 1),
    ...(harm?.line ?? []),
    ...(gain?.line ?? []),
  ]
}

/** 说因果的句子要有对应的证明；每条在这里重新算一遍，不只看事实里有没有标记 */
function unproven(
  facts: MistakeFactsV1,
  text: string,
  happened: string,
  steps: readonly Step[],
): string[] {
  const { played, best, refutation, bestLine, claims, harm, side } = facts
  // 丢的那个子起初在哪一格：从吃掉它的那一步往回找，不用事实里记的
  const origin =
    harm &&
    !harm.promotion &&
    refutation[harm.step]?.capture?.square === harm.target.square &&
    refutation[harm.step]?.capture?.piece === harm.target.piece
      ? originOf([played, ...refutation.slice(0, harm.step)], harm.target.square)
      : null
  const claimed = (type: ClaimType) => claims.find((claim) => claim.type === type)
  const problems: string[] = []
  const opened = claimed('KING_OPENED')
  const check = opened && refutation[opened.step]
  if (/no longer covers your king/.test(text) && !(check?.check && openedBy(played, check)))
    problems.push('把兵放回去这一将照样成立，不能说是它打开了王')
  if (
    /you keep (?:your|both)|out of danger/.test(text) &&
    (origin === null || whereAfter(bestLine, origin) === null)
  )
    problems.push('更好的线里这个子还是会被吃')
  for (const [phrase, name, square] of text.matchAll(/It protects your (\w+) on ([a-h][1-8])/g)) {
    const [before, after] = [new Chess(best.before), new Chess(best.after)]
    const target = square as Square
    const piece = after.get(target)
    if (
      piece?.type !== PIECES[name ?? ''] ||
      piece?.color !== side ||
      whereAfter([best], target) !== target ||
      !after.attackers(target, side).includes(best.to) ||
      before.attackers(target, side).includes(best.from)
    )
      problems.push(`这个子不在原格，或不是这一步护住的：${phrase}`)
  }
  // 「同时攻击 A 和 B」：两个都要真的被刚走的这个子攻击到
  const first = refutation[0]
  const pair =
    /(?:attack(?:s|ing)|fork(?:s|ing)) your \w+(?: on ([a-h][1-8]))? and (?:your )?\w+ on ([a-h][1-8])/g
  for (const [phrase, ...squares] of happened.matchAll(pair)) {
    const after = first && new Chess(first.after)
    if (
      !after ||
      squares.some(
        (square) => square && !after.attackers(square as Square, first.color).includes(first.to),
      )
    )
      problems.push(`没有同时攻击到这两个：${phrase}`)
  }
  if (
    /You take back, but/.test(happened) &&
    !refutation.some(
      (step, index) =>
        step.color !== side &&
        step.capture &&
        refutation[index + 1]?.capture?.square === step.to &&
        refutation[index + 2]?.capture?.square === step.to,
    )
  )
    problems.push('线里没有「吃回来又被吃掉」')
  if (/keep both (\w+)s/.test(text)) {
    const name = /keep both (\w+)s/.exec(text)?.[1] ?? ''
    const all = new Chess(best.before).findPiece({ type: PIECES[name] ?? 'k', color: side })
    if (all.length !== 2 || all.some((square) => whereAfter(bestLine, square) === null))
      problems.push('更好的线里不是两个都保住了')
  }
  if (
    /already (?:possible|threatening)|threat was already/.test(text) &&
    !claimed('ALREADY_THREATENED')
  )
    problems.push('没有证明走之前就有这个威胁')
  for (const [phrase, san, name] of text.matchAll(/(\S+) wins (?:the|your) (?:second )?(\w+)/g))
    if (
      name !== undefined &&
      PIECES[name] &&
      san !== undefined &&
      /\d/.test(san) &&
      !steps.some((step) => step.san === san && step.capture?.piece === PIECES[name])
    )
      problems.push(`这一步没有吃到：${phrase}`)
  return problems
}

/**
 * 出口核对：短卡里的每个走法、棋子与格子都要在讲到的那几步里找得到，因果要能重新证明，字数与用词合规。
 * 规则卡与人工精校卡走同一套，返回发现的问题；空数组才能展示。
 */
export function cardProblems(facts: MistakeFactsV1, card: Card): string[] {
  const { refutation, side } = facts
  const { illegal: broken, steps, boards } = evidence(facts)
  const problems = [...broken]
  const text = [card.headline, card.happened, card.better].join('\n')
  for (const [move] of text.matchAll(MOVE))
    if (!steps.some(({ san }) => san === move || san.replace(/[+#]$/, '') === move))
      problems.push(`走法不在已验证的线里：${move}`)

  // 带回合数的走法要正好是那一步
  for (const [phrase, number, dots, move] of text.matchAll(
    /\b(\d+)(\.\.\.|\.) (\S*[a-hO][^\s,;:]*?)(?=[\s,;:]|\.?(?:\s|$))/g,
  ))
    if (
      !steps.some(
        ({ san, before, color }) =>
          san === move?.replace(/\.$/, '') &&
          before.split(' ')[5] === number &&
          color === (dots === '.' ? 'w' : 'b'),
      )
    )
      problems.push(`回合数对不上：${phrase}`)

  const them: Color = side === 'w' ? 'b' : 'w'
  const stands =
    /\b(your|White’s|Black’s|the|a) (pawn|knight|bishop|rook|queen|king) (?:on|from) ([a-h][1-8])/g
  for (const [phrase, owner, name, square] of text.matchAll(stands)) {
    const color =
      owner === 'your' ? side : owner === 'White’s' ? 'w' : owner === 'Black’s' ? 'b' : null
    const found = boards.some((chess) => {
      const piece = chess.get(square as Square)
      return (
        piece !== undefined &&
        piece.type === PIECES[name ?? ''] &&
        (color === null || piece.color === color)
      )
    })
    if (!found) problems.push(`棋子或格子不对：${phrase}`)
  }
  // `your f7 pawn` 这种说法同样要对得上
  for (const [phrase, square, name] of text.matchAll(
    /\b[Yy]our ([a-h][1-8]) (pawn|knight|bishop|rook|queen|king)/g,
  ))
    if (
      !boards.some((chess) => {
        const piece = chess.get(square as Square)
        return piece?.type === PIECES[name ?? ''] && piece?.color === side
      })
    )
      problems.push(`棋子或格子不对：${phrase}`)
  const acts = /\b(White|Black)’s (\w+) (?:takes your (\w+) on|moves to) ([a-h][1-8])/g
  for (const [phrase, , name, taken, square] of text.matchAll(acts))
    if (
      !refutation.some(
        (step) =>
          step.color === them &&
          step.piece === PIECES[name ?? ''] &&
          (taken
            ? step.capture !== null &&
              step.capture.piece === PIECES[taken] &&
              step.capture.square === square
            : step.to === square),
      )
    )
      problems.push(`对手没有这样走：${phrase}`)

  if (/[-+−–]\d|\d\.\d|\bdepth\b|\bcentipawns?\b|%|\beval/i.test(text))
    problems.push('正文出现引擎分数')
  problems.push(...unproven(facts, text, card.happened, steps), ...lossProblems(facts, card))
  const lines = { headline: 0, happened: 0, better: 0, ask: 0 }
  for (const key of Object.keys(lines) as (keyof typeof lines)[]) {
    lines[key] = countWords(card[key])
    if (lines[key] > WORD_LIMITS[key]) problems.push(`${key} 超过 ${WORD_LIMITS[key]} 词`)
  }
  if (Object.values(lines).reduce((sum, count) => sum + count, 0) > WORD_LIMITS.total)
    problems.push(`整卡超过 ${WORD_LIMITS.total} 词`)
  return problems
}

/** 800–1100 档不用的行话 */
export const JARGON =
  /\b(?:forks?|pins?|pinned|skewers?|discovered|tempo|initiative|prophylaxis|outpost|compensation|zugzwang|back rank|exchange|material)\b/i

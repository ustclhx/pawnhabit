import { Chess } from 'chess.js'
import type { Step } from '../facts/material.ts'
import type { GameMove } from '../game/pgn.ts'

/** `14. exd5`、`14... Bxb2+` */
export const moveLabel = ({ before, side, san }: GameMove) =>
  `${before.split(' ')[5]}${side === 'white' ? '.' : '...'} ${san}`

/** 已验证的一步，同样的写法 */
export const stepLabel = ({ before, color, san }: Step) =>
  `${before.split(' ')[5]}${color === 'w' ? '.' : '...'} ${san}`

/** 从 fen 起的一串着法加上回合数：`14... Bxb2+ 15. Kd1 Bxa1` */
export function lineLabel(fen: string, san: readonly string[]): string {
  let number = Number(fen.split(' ')[5])
  let white = fen.split(' ')[1] === 'w'
  return san
    .map((move, index) => {
      const prefix = white ? `${number}. ` : index === 0 ? `${number}... ` : ''
      if (!white) number += 1
      white = !white
      return prefix + move
    })
    .join(' ')
}

/** `8:21`、`1:02:03` */
export function clockLabel(seconds: number): string {
  const whole = Math.floor(seconds)
  const two = (value: number) => String(value).padStart(2, '0')
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor(whole / 60) % 60
  return hours > 0 ? `${hours}:${two(minutes)}:${two(whole % 60)}` : `${minutes}:${two(whole % 60)}`
}

/** 局面的一句话说明 */
export function positionStatus(fen: string): string {
  const chess = new Chess(fen)
  const [mover, other] = chess.turn() === 'w' ? ['White', 'Black'] : ['Black', 'White']
  if (chess.isCheckmate()) return `Checkmate. ${other} wins.`
  if (chess.isDraw()) return 'This position is a draw.'
  return `${mover} to move${chess.isCheck() ? ', in check' : ''}.`
}

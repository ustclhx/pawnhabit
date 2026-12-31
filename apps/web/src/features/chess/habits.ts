import type { Habit } from './facts/facts.ts'

/** 六类毛病名与固定问句的唯一来源：单局讲解、30 局体检与错题共用，不现场编 */
export const HABITS: Readonly<Record<Habit, { readonly name: string; readonly ask: string }>> = {
  REPLY: {
    name: 'Missing your opponent’s reply',
    ask: 'What checks and captures will my opponent have after this move?',
  },
  THREAT: {
    name: 'Missing a threat already on the board',
    ask: 'What was my opponent’s last move trying to do?',
  },
  LOOSE: {
    name: 'Leaving pieces unprotected',
    ask: 'Is every piece I own protected after this move?',
  },
  CHANCE: {
    name: 'Missing your own winning moves',
    ask: 'Do I have a check or capture that wins something?',
  },
  KING: {
    name: 'Leaving your king short of cover',
    ask: 'If a rook or queen checks my king, can I block or run?',
  },
  CONVERT: {
    name: 'Letting won games slip',
    ask: 'I am ahead. What is the safest way to stay ahead?',
  },
}

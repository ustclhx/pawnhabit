import type { Band } from '../game/bands.ts'

/** 按这个更好的走法写的：设备快慢会让引擎偶尔选到别的走法，那时退回规则卡 */
interface CuratedCard {
  readonly best: string
  readonly headline: string
  readonly happened: Readonly<Record<Band, string>>
  readonly better: Readonly<Record<Band, string>>
}

/**
 * 三盘示例里的精校讲解，键是「棋谱指纹:第几个半回合」（MistakeFactsV1.id）。
 * 只改说法，不加事实：展示前与规则卡过同一套出口核对，facts.test.ts 逐张检查。
 */
export const CURATED: Readonly<Record<string, CuratedCard>> = {
  // 第 1 盘：9. Nxe5
  '17ab72067e8dcd:17': {
    best: 'Qc4',
    headline: 'Nxe5 loses a knight for two pawns',
    happened: {
      '800–1100':
        'Only your queen on b5 protects the knight on e5. Black’s pawn moves to c6 and attacks the queen, so you lose the knight for two pawns.',
      '1100–1400':
        'Only your queen protects the knight on e5. Black plays c6, attacking your queen on b5. The queen must move, and you lose the knight for two pawns.',
      '1400–1600':
        '9... c6 hits your queen on b5, the only guard of the knight on e5. The best you get is Nxf7, two pawns for the knight.',
    },
    better: {
      '800–1100':
        'Move your queen to c4 (Qc4). Leave the e5 pawn alone for now, and your knight on f3 stays safe.',
      '1100–1400': 'Play Qc4. Leave the e5 pawn alone for now, and your knight on f3 stays safe.',
      '1400–1600': 'Play 9. Qc4. The e5 pawn can wait, and the knight on f3 stays safe.',
    },
  },
  // 第 1 盘：10. d3
  '17ab72067e8dcd:19': {
    best: 'Nc4',
    headline: 'd3 does not save your knight',
    happened: {
      '800–1100':
        'Black’s bishop on d6 and queen on e8 both attack your knight on e5. d3 does nothing about it, so Black’s bishop takes your knight on e5.',
      '1100–1400':
        'Your knight on e5 is attacked twice, by the bishop on d6 and the queen on e8, and protected once. After d3, Black plays Bxe5.',
      '1400–1600':
        'The knight on e5 has two attackers, the bishop on d6 and the queen on e8, against one defender. 10... Bxe5 simply wins it.',
    },
    better: {
      '800–1100':
        'Move your knight from e5 to c4 (Nc4). It is out of danger there, and it attacks the bishop on d6.',
      '1100–1400': 'Play Nc4. The knight gets out of danger and attacks the bishop on d6.',
      '1400–1600': 'Play 10. Nc4. The knight escapes with tempo, hitting the bishop on d6.',
    },
  },
  // 第 1 盘：14. exd5
  '17ab72067e8dcd:27': {
    best: 'h3',
    headline: 'exd5 opens the line to your king',
    happened: {
      '800–1100':
        'Your pawn on e4 was shielding your king. Now Black’s bishop moves to c3: the queen on e8 checks your king, and the bishop takes your queen next.',
      '1100–1400':
        'Your e-pawn was shielding your king. Bc3+ is a discovered check: the queen on e8 hits your king while the bishop attacks your queen on b4.',
      '1400–1600':
        'The e-file opens onto your uncastled king. 14... Bc3+ is a discovered check from the queen on e8, and Bxb4 wins your queen next.',
    },
    better: {
      '800–1100':
        'Move your pawn from h2 to h3 (h3). Your pawn on e4 stays in front of your king and keeps the line closed.',
      '1100–1400':
        'Play h3. The pawn on e4 stays put and keeps the e-file closed in front of your king.',
      '1400–1600': 'Play 14. h3. It asks the knight on g4 to move and keeps the e-file closed.',
    },
  },
  // 第 2 盘：14. N4f3
  '0e31353f5eb4c6:27': {
    best: 'Nxe6',
    headline: 'N4f3 misses a winning capture',
    happened: {
      '800–1100':
        'Nothing protects the pawn on e6, and your knight on d4 could take it. N4f3 moves that knight away instead, and the game is about even again.',
      '1100–1400':
        'Black’s pawn on e6 had no protection left, and your knight on d4 could take it. N4f3 retreats, and the game is about even again.',
      '1400–1600':
        'Black’s last move left the pawn on e6 without a guard. N4f3 retreats from it, and a clearly better position becomes about even.',
    },
    better: {
      '800–1100':
        'Take the pawn on e6 with your knight (Nxe6). It then attacks the queen on d8 and the rook on f8 at once.',
      '1100–1400':
        'Play Nxe6. It is a fork: the knight attacks the queen on d8 and the rook on f8, and Black cannot take it.',
      '1400–1600':
        'Play 14. Nxe6. It forks the queen on d8 and the rook on f8, and Black cannot take it.',
    },
  },
  // 第 2 盘：21. gxf3
  '0e31353f5eb4c6:41': {
    best: 'g3',
    headline: 'gxf3 opens the line to your king',
    happened: {
      '800–1100':
        'Black’s pawn takes your pawn on f3. The line in front of your king on g1 is now open, and Black’s queen can soon check on g5.',
      '1100–1400':
        'After Black takes back with gxf3, the g-file in front of your king on g1 is open. Black can soon check with Qg5+.',
      '1400–1600':
        'After 21... gxf3 the g-file is open, straight to your king on g1. Ne4 and Qg5+ follow quickly.',
    },
    better: {
      '800–1100':
        'Move your pawn from g2 to g3 (g3). Do not take: a pawn stays between your king and Black’s pieces.',
      '1100–1400': 'Play g3. Do not take on f3: the g-file stays closed in front of your king.',
      '1400–1600': 'Play 21. g3. Declining the pawn keeps the g-file closed.',
    },
  },
  // 第 2 盘：27. Nc6
  '0e31353f5eb4c6:53': {
    best: 'Qe2',
    headline: 'Nc6 loses the knight to a check',
    happened: {
      '800–1100':
        'Black’s queen moves to d5. It checks your king and attacks your knight on c6 at once. You save the king and lose the knight.',
      '1100–1400':
        'Black plays Qd5+, a fork: the queen checks your king and attacks your knight on c6. You must answer the check, so the knight is lost.',
      '1400–1600':
        '27... Qd5+ forks the king and the unprotected knight on c6. You must answer the check, then Qxc6 wins the knight.',
    },
    better: {
      '800–1100':
        'Move your queen from d1 to e2 (Qe2). Your knight on b4 stays where it guards d5, so that check does not work.',
      '1100–1400':
        'Play Qe2. The knight on b4 keeps guarding d5, so Black’s queen cannot safely check there.',
      '1400–1600': 'Play 27. Qe2. The knight on b4 already guards d5, so leave it there.',
    },
  },
  // 第 2 盘：31. h3
  '0e31353f5eb4c6:61': {
    best: 'd5',
    headline: 'h3 misses the move that wins a rook',
    happened: {
      '800–1100':
        'Your pawn on f3 cannot take the rook on g4: that would open the line from Black’s queen on c6 to your king. h3 does not change that.',
      '1100–1400':
        'Your pawn on f3 is pinned: if it takes the rook on g4, the queen on c6 hits your king. h3 leaves that pin in place.',
      '1400–1600':
        'The pawn on f3 is pinned to your king by the queen on c6, so the rook on g4 is safe. h3 leaves the pin in place.',
    },
    better: {
      '800–1100':
        'Move your pawn from d4 to d5 (d5). It blocks the queen’s line, so your pawn on f3 can take the rook next.',
      '1100–1400':
        'Play d5. It blocks the queen’s line and ends the pin, so fxg4 wins the rook next.',
      '1400–1600': 'Play 31. d5. It breaks the pin: after exd5, fxg4 wins the rook.',
    },
  },
  // 第 3 盘：24. Nc2
  '115cc44c5503a4:47': {
    best: 'g3',
    headline: 'Nc2 loses a rook for a bishop',
    happened: {
      '800–1100':
        'Black’s bishop moves to h4 and attacks your rook on f2. Your rook on e1 stands behind it on the same line, so you lose one of them.',
      '1100–1400':
        'Black plays Bh4, a skewer: the bishop attacks your rook on f2, and your rook on e1 stands right behind it. One of them falls.',
      '1400–1600':
        '24... Bh4 skewers your rook on f2 and your rook on e1. You end up with a bishop for a rook.',
    },
    better: {
      '800–1100':
        'Move your pawn from g2 to g3 (g3). Your pawn then guards h4, so the bishop cannot use that square.',
      '1100–1400': 'Play g3. The pawn guards h4 and takes that square away from the bishop.',
      '1400–1600': 'Play 24. g3. It takes h4 away from the bishop before the skewer appears.',
    },
  },
  // 第 3 盘：36. Rh2
  '115cc44c5503a4:71': {
    best: 'Kg2',
    headline: 'Rh2 gives away your g3 pawn',
    happened: {
      '800–1100':
        'Black’s rook on g7 was already attacking your pawn on g3, and nothing protects it. Black’s rook takes your pawn on g3 with check.',
      '1100–1400':
        'The rook on g7 was already attacking your pawn on g3, and nothing protects it. Black takes it with check: Rxg3+.',
      '1400–1600':
        'Your pawn on g3 was already under attack by the rook on g7 and had no guard. 36... Rxg3+ takes it with check, and your lead is gone.',
    },
    better: {
      '800–1100': 'Move your king from g1 to g2 (Kg2). Your king then protects the pawn on g3.',
      '1100–1400': 'Play Kg2. The king protects the pawn on g3, and you stay clearly better.',
      '1400–1600': 'Play 36. Kg2. The king covers g3 first; the rooks can get active later.',
    },
  },
}

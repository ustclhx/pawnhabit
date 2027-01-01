import type { ReactNode } from 'react'
import exampleBoard from './board/example-board.webp?no-inline'
import { ROOK_SAMPLE } from './samples.ts'

export function HomeSection({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <section className="grid gap-6">
      <h2 className="text-balance font-semibold text-heading-lg">{title}</h2>
      {children}
    </section>
  )
}

/** 一步失误的示例：棋盘是普通图片，关掉脚本也看得到。首页与价格页共用 */
export function Example() {
  return (
    <HomeSection title="Example explanation">
      <div className="grid items-start gap-6 md:grid-cols-2 lg:gap-12">
        <figure className="grid max-w-md gap-2">
          <img
            src={exampleBoard}
            alt={ROOK_SAMPLE.label}
            width={800}
            height={800}
            className="h-auto w-full rounded-md"
          />
          <figcaption className="text-caption text-muted-foreground">
            White to move, from a{' '}
            <a href={ROOK_SAMPLE.gameUrl} className="underline underline-offset-4">
              public Lichess game
            </a>
            .
          </figcaption>
        </figure>
        <div className="grid gap-4">
          <h3 className="font-semibold text-heading">Rd5 allows checkmate on the next move</h3>
          <p className="text-body">
            <strong className="text-(--move-mistake)">What happened:</strong> On e5, your rook was
            blocking Black’s bishop. Once it moves, the bishop covers h2, the only square your king
            could run to. Rb1 is checkmate.
          </p>
          <p className="text-body">
            <strong className="text-(--move-better)">Better:</strong> Rb5. Your a4 pawn protects
            your rook, and your rook stops Black’s rook from reaching b1.
          </p>
          <p className="text-body">
            <strong>Next time, ask:</strong> What checks and captures will my opponent have after
            this move?
          </p>
        </div>
      </div>
    </HomeSection>
  )
}

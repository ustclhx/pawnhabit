import { Button, Input, Label, Textarea } from '@pawnhabit/ui'
import { Link } from '@tanstack/react-router'
import { type FormEvent, type ReactNode, useEffect, useState } from 'react'
import { SAMPLE_GAMES } from '../data/samples.ts'
import { REPORT_GAMES } from '../limits.ts'
import { isPlatform, PLATFORM_NAMES } from './games.ts'
import type { GameRequest } from './handoff.ts'

const PLATFORMS = ['chess.com', 'lichess'] as const

const COPY = {
  game: {
    title: 'Analyze a finished game',
    paste: 'Or paste the game’s moves (PGN)',
    submit: 'Analyze this game',
    delay:
      'New Chess.com games can take up to 12 hours to appear. To analyze one sooner, paste its PGN.',
  },
  report: {
    title: `Check up to ${REPORT_GAMES} games`,
    paste: `Or paste up to ${REPORT_GAMES} games (PGN)`,
    submit: 'Check these games',
    delay:
      'New Chess.com games can take up to 12 hours to appear. To include newer games, paste their PGN.',
  },
} as const

/** 交来对局的两种方式：用户名、粘贴棋谱。首页、复盘页与 30 局报告共用，不加载棋规库与引擎 */
export function GameImport({
  onRequest,
  busy = false,
  kind = 'game',
  children,
}: {
  onRequest: (request: GameRequest) => void
  busy?: boolean
  kind?: keyof typeof COPY
  children?: ReactNode
}) {
  const copy = COPY[kind]
  // 水合前点提交会按普通表单跳转、丢掉棋谱，等能处理了再放开
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])

  const onUser = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const { submitter } = event.nativeEvent as SubmitEvent
    const platform = submitter instanceof HTMLButtonElement ? submitter.value : undefined
    const username = String(new FormData(event.currentTarget).get('username') ?? '').trim()
    if (isPlatform(platform) && username) onRequest({ kind: 'user', platform, username })
  }
  const onPgn = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const pgn = String(new FormData(event.currentTarget).get('pgn') ?? '')
    if (pgn.trim()) onRequest({ kind: 'pgn', pgn })
  }

  return (
    <div className="grid content-start gap-6 rounded-lg border bg-card p-4 md:p-6">
      <h2 className="font-semibold text-heading">{copy.title}</h2>
      <form onSubmit={onUser} className="grid gap-2">
        <Label htmlFor="import-username">Chess.com or Lichess username</Label>
        <Input
          id="import-username"
          name="username"
          placeholder="Username"
          required
          maxLength={30}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-describedby="import-delay"
        />
        <div className="flex flex-wrap gap-2">
          {PLATFORMS.map((platform) => (
            <Button
              key={platform}
              type="submit"
              name="platform"
              value={platform}
              variant="outline"
              disabled={!ready || busy}
            >
              Get {PLATFORM_NAMES[platform]} games
            </Button>
          ))}
        </div>
        <p id="import-delay" className="text-caption text-muted-foreground">
          {copy.delay}
        </p>
      </form>
      <form onSubmit={onPgn} className="grid gap-2">
        <Label htmlFor="import-pgn">{copy.paste}</Label>
        <Textarea
          id="import-pgn"
          name="pgn"
          rows={3}
          required
          spellCheck={false}
          placeholder="1. e4 e5 2. Nf3 Nc6..."
        />
        <div>
          <Button type="submit" disabled={!ready || busy}>
            {copy.submit}
          </Button>
        </div>
      </form>
      {children}
    </div>
  )
}

/** 三盘示例的入口 */
export function SampleGames() {
  return (
    <div className="grid gap-2">
      <p className="font-medium text-body">Or open a sample game</p>
      <ul className="grid gap-2">
        {SAMPLE_GAMES.map((sample) => (
          <li key={sample.id}>
            <Link
              to="/chess-review"
              search={{ sample: sample.id }}
              className="grid rounded-md border px-3 py-2 text-body transition-colors hover:bg-muted"
            >
              <span className="font-medium">Rated {sample.band}</span>
              <span className="text-caption text-muted-foreground">
                {sample.players}. {sample.summary}.
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

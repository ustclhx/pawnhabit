import { Alert, AlertDescription } from '@pawnhabit/ui'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { findSample, loadSample } from '../data/samples.ts'
import { bandFor } from '../game/bands.ts'
import { PgnError, parseGame, type Side } from '../game/pgn.ts'
import { fetchGames, NETWORK_ERROR } from '../import/fetch-games.ts'
import { GameImport, SampleGames } from '../import/game-import.tsx'
import { type ImportedGame, type ImportResponse, PLATFORM_NAMES } from '../import/games.ts'
import { type GameRequest, takeRequest } from '../import/handoff.ts'
import { useWorking } from '../page-frame.tsx'
import { GameView } from './game-view.tsx'
import { findGame, latestGame } from './session-store.ts'
import { useAnalysis } from './use-analysis.ts'

const SAMPLE_ERROR = 'We could not load this sample. Check your connection and try again.'
const MISSING_ERROR =
  'We could not find this game on this device. Paste its PGN, or run your 30-game report again.'

export default function ReviewWorkspace() {
  const analysis = useAnalysis()
  const { open, openGame, restore } = analysis
  const { sample: sampleId, game: gameHash, move: startPly } = useSearch({ from: '/chess-review' })
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const [list, setList] = useState<ImportResponse | null>(null)
  const [loading, setLoading] = useState<string | null>(null)
  const [choosing, setChoosing] = useState(false)
  const importing = useRef<AbortController | null>(null)
  const started = useRef(false)

  const openPgn = useCallback(
    async (pgn: string, side?: Side, known?: Parameters<typeof openGame>[3]) => {
      try {
        const game = parseGame(pgn)
        const mine = side ?? 'white'
        await openGame(game, pgn, { side: mine, band: bandFor(game[mine].rating) }, known)
        setError(null)
        setList(null)
        setChoosing(false)
      } catch (cause) {
        if (!(cause instanceof PgnError)) throw cause
        setError(cause.message)
      }
    },
    [openGame],
  )

  const onRequest = useCallback(
    async (request: GameRequest) => {
      importing.current?.abort()
      setError(null)
      // 地址里的示例编号不再代表当前这盘棋
      void navigate({ to: '/chess-review', search: {}, replace: true, resetScroll: false })
      if (request.kind === 'pgn') return openPgn(request.pgn)
      const controller = new AbortController()
      importing.current = controller
      setList(null)
      setChoosing(true)
      setLoading(`Getting games from ${PLATFORM_NAMES[request.platform]}…`)
      try {
        const found = await fetchGames(request, controller.signal)
        if (!controller.signal.aborted) setList(found)
      } catch (cause) {
        if (!controller.signal.aborted)
          setError(cause instanceof PgnError ? cause.message : NETWORK_ERROR)
      } finally {
        if (importing.current === controller) setLoading(null)
      }
    },
    [navigate, openPgn],
  )

  // 点了示例链接：换到那一盘
  useEffect(() => {
    const sample = findSample(sampleId)
    if (!sample) return
    started.current = true
    let current = true
    loadSample(sample.id).then(
      ({ pgn, prepared }) => {
        if (current) void openPgn(pgn, sample.side, { prepared })
      },
      () => {
        if (current) setError(SAMPLE_ERROR)
      },
    )
    return () => {
      current = false
    }
  }, [sampleId, openPgn])

  // 从 30 局报告或练习点进来：打开那一盘
  useEffect(() => {
    if (!gameHash) return
    started.current = true
    let current = true
    findGame(gameHash, startPly).then(
      (found) => {
        if (!current) return
        if (found) void openPgn(found.pgn, found.side, { refined: found.refined })
        else setError(MISSING_ERROR)
      },
      () => {
        if (current) setError(MISSING_ERROR)
      },
    )
    return () => {
      current = false
    }
  }, [gameHash, startPly, openPgn])

  // 首次进入：先看首页交过来的对局，再恢复上次没看完的
  useEffect(() => {
    if (started.current) return
    started.current = true
    const request = takeRequest()
    if (request) {
      void onRequest(request)
      return
    }
    latestGame()
      .then((saved) => saved && restore(parseGame(saved.pgn), saved))
      .catch(() => undefined)
  }, [onRequest, restore])

  useEffect(() => () => importing.current?.abort(), [])

  const picking = !open || choosing
  useWorking(!picking || (!open && !error && Boolean(sampleId ?? gameHash)))
  return (
    <div className="grid gap-8">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {picking && (
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <GameImport onRequest={(request) => void onRequest(request)} busy={loading !== null}>
            <SampleGames />
          </GameImport>
          <div aria-live="polite">
            {loading && <p className="text-body">{loading}</p>}
            {list && <GameList list={list} onOpen={(game) => void openPgn(game.pgn, game.side)} />}
          </div>
        </div>
      )}
      {open && (
        <GameView
          key={open.saved.hash}
          open={open}
          startPly={open.saved.hash === gameHash ? startPly : undefined}
          analysis={analysis}
          choosing={choosing}
          onChoose={() => setChoosing((value) => !value)}
          onClear={() => {
            importing.current?.abort()
            setError(null)
            setList(null)
            setLoading(null)
            setChoosing(false)
            void navigate({ to: '/chess-review', search: {}, replace: true, resetScroll: false })
            void analysis.clear()
          }}
        />
      )}
    </div>
  )
}

const OUTCOMES = { win: 'Won against', loss: 'Lost to', draw: 'Drew with' } as const

function GameList({
  list,
  onOpen,
}: {
  list: ImportResponse
  onOpen: (game: ImportedGame) => void
}) {
  return (
    <section className="grid gap-3">
      <h2 className="font-semibold text-heading">
        Recent games for {list.username} on {PLATFORM_NAMES[list.platform]}
      </h2>
      <ul className="grid gap-2">
        {list.games.map((game) => (
          <li key={game.id}>
            <button
              type="button"
              onClick={() => onOpen(game)}
              className="grid w-full cursor-pointer rounded-md border bg-card px-3 py-2 text-left text-body transition-colors hover:bg-muted"
            >
              <span className="font-medium">
                {OUTCOMES[game.outcome]} {game.opponent}
              </span>
              <span className="text-caption text-muted-foreground">
                {new Date(game.endedAt).toLocaleDateString('en-US', { dateStyle: 'medium' })},{' '}
                {game.speed}, as {game.side === 'white' ? 'White' : 'Black'}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

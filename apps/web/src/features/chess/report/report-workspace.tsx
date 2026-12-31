import { Alert, AlertDescription, Button } from '@pawnhabit/ui'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { loadExampleReport } from '../data/samples.ts'
import { PgnError } from '../game/pgn.ts'
import { fetchGames, NETWORK_ERROR } from '../import/fetch-games.ts'
import { GameImport } from '../import/game-import.tsx'
import { PLATFORM_NAMES } from '../import/games.ts'
import type { GameRequest } from '../import/handoff.ts'
import { useWorking } from '../page-frame.tsx'
import { loadReport } from '../workspace/session-store.ts'
import {
  pastedGames,
  REPORT_GAMES,
  type ReportGame,
  reportGame,
  sideOf,
  uniqueGames,
} from './games.ts'
import { freshReport, type SavedReport } from './report.ts'
import { ReportView } from './report-view.tsx'
import { useReport } from './use-report.ts'

/** 逐盘读，每盘之间让出主线程，手机上页面不卡住。没读成的都是同一个原因时，reason 是它的说明 */
async function readGames(
  list: readonly { readonly pgn: string; readonly side: ReportGame['side'] | null }[],
  signal: AbortSignal,
): Promise<{ games: ReportGame[]; skipped: number; reason: string | null }> {
  const games: ReportGame[] = []
  let skipped = 0
  const reasons = new Set<string | null>()
  for (const { pgn, side } of list.slice(0, REPORT_GAMES)) {
    await new Promise((resolve) => setTimeout(resolve))
    signal.throwIfAborted()
    try {
      const game = side && reportGame(pgn, side)
      if (game) games.push(game)
      else {
        skipped += 1
        reasons.add(null)
      }
    } catch (cause) {
      if (!(cause instanceof PgnError)) throw cause
      skipped += 1
      reasons.add(cause.message)
    }
  }
  const [reason = null, ...others] = reasons
  return { games: uniqueGames(games), skipped, reason: others.length === 0 ? reason : null }
}

export default function ReportWorkspace() {
  const own = useReport()
  const { open, start, clear } = own
  const { example: wanted } = useSearch({ from: '/chess-weakness-report' })
  const navigate = useNavigate()
  const [example, setExample] = useState<SavedReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState<string | null>(null)
  const [picking, setChoosing] = useState(false)
  const [failed, setFailed] = useState(false)
  /** 粘贴的对局里有两个人每盘都在：要用户说是哪一个 */
  const [asking, setAsking] = useState<ReturnType<typeof pastedGames> | null>(null)
  const reading = useRef<AbortController | null>(null)

  useEffect(() => {
    let current = true
    loadExampleReport().then(
      (report) => current && setExample(report),
      () => current && setFailed(true),
    )
    loadReport().then((report) => {
      if (current && report && !reading.current) start(report)
    })
    return () => {
      current = false
      reading.current?.abort()
    }
  }, [start])

  /** 取来对局、读完、开始算；失败时给一句能照着做的话 */
  const read = useCallback(
    async (
      message: string,
      load: (signal: AbortSignal) => Promise<{
        player: string
        list: Parameters<typeof readGames>[0]
      }>,
    ) => {
      reading.current?.abort()
      const controller = new AbortController()
      reading.current = controller
      setError(null)
      setAsking(null)
      setLoading(message)
      try {
        const { player, list } = await load(controller.signal)
        const { games, skipped, reason } = await readGames(list, controller.signal)
        if (games.length === 0)
          throw new PgnError(
            reason ?? 'We could not read any finished games here. Check the text and try again.',
          )
        setChoosing(false)
        void navigate({
          to: '/chess-weakness-report',
          search: {},
          replace: true,
          resetScroll: false,
        })
        start(freshReport({ player, games, skipped }))
      } catch (cause) {
        if (!controller.signal.aborted)
          setError(cause instanceof PgnError ? cause.message : NETWORK_ERROR)
      } finally {
        if (reading.current === controller) setLoading(null)
      }
    },
    [navigate, start],
  )

  const readPasted = (pgns: readonly string[], player: string) =>
    void read('Reading your games…', async () => ({
      player,
      list: pgns.map((pgn) => ({ pgn, side: sideOf(pgn, player) })),
    }))

  const onRequest = (request: GameRequest) => {
    if (request.kind === 'user')
      return void read(
        `Getting games from ${PLATFORM_NAMES[request.platform]}…`,
        async (signal) => {
          const { username, games } = await fetchGames(request, signal)
          return { player: username, list: games }
        },
      )
    const pasted = pastedGames(request.pgn)
    const [player, ...others] = pasted.players
    setAsking(null)
    if (!player) {
      setError(
        pasted.named
          ? 'We could not tell which player you are. Every game must include the same player name.'
          : 'We could not find any games in this text. Copy the full PGN, including the player names.',
      )
    } else if (others.length > 0) {
      setError(null)
      setAsking(pasted)
    } else readPasted(pasted.pgns, player)
  }

  const showOwn = open !== null && !wanted
  const shown = showOwn ? open.report : example
  // 示例读不出来时没有报告可放按钮，直接给导入表单
  const choosing = picking || (failed && !showOwn)
  useWorking(shown !== null || Boolean(wanted && !failed))
  return (
    <div className="grid gap-4 md:gap-8">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {choosing && (
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <GameImport kind="report" onRequest={onRequest} busy={loading !== null} />
          <div aria-live="polite" className="grid gap-3">
            {loading && <p className="text-body">{loading}</p>}
            {asking && (
              <>
                <p className="font-medium text-body">Which player are you?</p>
                <div className="flex flex-wrap gap-2">
                  {asking.players.map((player) => (
                    <Button
                      key={player}
                      variant="outline"
                      onClick={() => readPasted(asking.pgns, player)}
                    >
                      {player}
                    </Button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {open && wanted && (
        <p>
          <Link to="/chess-weakness-report" className="text-body underline underline-offset-4">
            Go to your own report
          </Link>
        </p>
      )}
      {shown && (
        <ReportView
          key={showOwn ? 'own' : 'example'}
          report={shown}
          own={showOwn ? own : null}
          actions={
            <>
              <Button
                variant={showOwn ? 'outline' : 'default'}
                data-testid="check-other-games"
                onClick={() => setChoosing((value) => !value)}
              >
                {choosing ? 'Cancel' : 'Check other games'}
              </Button>
              {showOwn && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    reading.current?.abort()
                    setChoosing(false)
                    setError(null)
                    void clear()
                  }}
                >
                  Clear all saved games and report
                </Button>
              )}
            </>
          }
        />
      )}
    </div>
  )
}

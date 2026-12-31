// 主 Worker 副本的入口：产品代码原样执行，只把对局平台换成固定的回应，别的地址一律不许访问（run.mjs 会查日志）
const GAME = {
  id: 'game0001',
  variant: 'standard',
  speed: 'blitz',
  status: 'mate',
  lastMoveAt: 1_790_000_000_000,
  moves: 'e4 e5',
  pgn: '[White "Zqxplayer"]\n[Black "Other"]\n\n1. e4 e5 1-0',
  winner: 'white',
  players: {
    white: { user: { id: 'zqxplayer', name: 'Zqxplayer' } },
    black: { user: { id: 'other', name: 'Other' } },
  },
}
globalThis.fetch = async (input) => {
  const { hostname } = new URL(input instanceof Request ? input.url : input)
  if (hostname === 'lichess.org') return new Response(`${JSON.stringify(GAME)}\n`)
  console.error(`accountless-test: unexpected fetch ${hostname}`)
  return new Response(null, { status: 599 })
}

export * from './index.js'
export { default } from './index.js'

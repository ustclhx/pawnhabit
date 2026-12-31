import type { AnalysisProgress } from '../analysis/analyze.ts'
import prepared from './prepared-games.json'
import first from './sample-1-800-1100.pgn?raw'
import second from './sample-2-1100-1400.pgn?raw'
import third from './sample-3-1400-1600.pgn?raw'
import type { SampleId } from './samples.ts'

const TEXT: Record<SampleId, string> = {
  '800-1100': first,
  '1100-1400': second,
  '1400-1600': third,
}

/** 棋谱与提前算好的结果（scripts/chess-prepare.ts 生成），点开就能看 */
export const samplePack = (id: SampleId) => ({
  version: prepared.version,
  pgn: TEXT[id],
  prepared: prepared.games[id] as unknown as AnalysisProgress,
})

/** 三盘示例：Lichess 公开对局，按分段各一盘。说明文字随页面输出，棋谱在复盘页打开时才下载 */
export const SAMPLE_GAMES = [
  {
    id: '800-1100',
    band: '800–1100',
    players: '958 vs 970',
    summary: 'White is checkmated on move 31',
    side: 'white',
  },
  {
    id: '1100-1400',
    band: '1100–1400',
    players: '1116 vs 1141',
    summary: 'White is checkmated on move 35',
    side: 'white',
  },
  {
    id: '1400-1600',
    band: '1400–1600',
    players: '1556 vs 1547',
    summary: 'White loses on time',
    side: 'white',
  },
] as const

export type SampleId = (typeof SAMPLE_GAMES)[number]['id']

export const findSample = (id: unknown) => SAMPLE_GAMES.find((sample) => sample.id === id)

export const loadSample = async (id: SampleId) => (await import('./sample-text.ts')).samplePack(id)

export const loadExampleReport = async () => (await import('./prepared-report.ts')).PREPARED_REPORT

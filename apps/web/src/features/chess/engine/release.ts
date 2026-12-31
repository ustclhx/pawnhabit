/**
 * 随站分发的引擎文件（GPLv3，未修改）。文件放在带版本号的目录里并缓存一年：升级时换新目录，不能原地覆盖。
 * 升级要同时换：下面全部字段、public/engine 里的两个引擎文件、COPYING.txt、AUTHORS.txt 与对应源码包；
 * release.test.ts 按这里的数值核对文件，少换一样就失败。
 */
const DIRECTORY = '/engine/sf19-lite-single/19.0.2'

export const ENGINE_RELEASE = {
  name: 'Stockfish.js 19.0.2',
  build: 'Stockfish 19, lite single-threaded',
  version: '19.0.2',
  upstream: 'https://github.com/nmrugg/stockfish.js/releases/tag/v19.0.2',
  commit: '55241285442a62f7bc60760b9c845298f539e63b',
  network: 'nn-61e7af4bb97d.nnue',
  script: {
    url: `${DIRECTORY}/stockfish-19-lite-single.js`,
    bytes: 28_360,
    sha256: '2ecba87750dc4dbd47085c1975610980f0cedba87ebab2e47a91f43ba5c3404c',
  },
  /** 引擎脚本按自己的地址找同名 .wasm，两个文件必须放在一起 */
  wasm: {
    url: `${DIRECTORY}/stockfish-19-lite-single.wasm`,
    bytes: 1_845_971,
    sha256: 'ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de',
  },
  source: {
    url: `${DIRECTORY}/stockfish.js-19.0.2-source.tar.gz`,
    bytes: 1_567_018,
    sha256: '11590e3e5b8cb98d532b68641e06a9bc407b874f0a9b6032f802d698f754a602',
  },
  licenseUrl: `${DIRECTORY}/COPYING.txt`,
  authorsUrl: `${DIRECTORY}/AUTHORS.txt`,
} as const

const PRIVACY = ['PawnHabit', 'support@pawnhabit.com', 'not uploaded', 'Lucinum LLC']
const TERMS = ['PawnHabit', 'support@pawnhabit.com', 'free', 'Lucinum LLC', 'State of Wyoming']
const REFUND = ['PawnHabit', 'support@pawnhabit.com', 'does not sell anything']

/**
 * 上线检查（check-geo.mjs）要在页面源码里找到的文字：产品定位、关键数字、对比表里的要点、每个套餐的价格。
 * 键是页面路径（非默认语言带前缀），值是必须原样出现的文字，空格多少与大小写不计，例如：
 *
 *   '/': ['Resize images in your browser', 'up to 50 MB per file'],
 *   '/pricing': ['Pro', '$19', '2,000 credits'],
 *   '/zh': ['在浏览器里直接改图片尺寸'],
 *
 * 一个部署服务多个站点时，用 template.config.ts 的 seo.linking.sites 里的域名（或 previewHost）分开登记，
 * 每个站点一份；没有单独登记的站点用上面这种直接按路径写的：
 *
 *   'example.cn': { '/': ['在浏览器里直接改图片尺寸'] },
 *
 * 本文件归项目所有，template-sync 不覆盖。留空时上线检查不通过：没有登记就等于没有核对。
 * @type {import('./check-geo.mjs').GeoFacts}
 */
export const PROJECT_GEO_FACTS = {
  '/': [
    'Free Chess Analyzer',
    'Analyze finished Chess.com and Lichess games in your browser with Stockfish 19 and get plain-English mistake cards for players rated 800–1600, free and with no signup.',
    'PawnHabit is a free chess analyzer for players rated 800–1600',
    'up to 8 key mistakes',
    'more than 5 points below the best move’s',
    'at least 4 different games',
    'pick up to 5 positions',
    'Only standard chess works',
    'about 1.9 MB',
    'A PGN you paste stays in your browser',
    'free today, with no signup and no limit on how many games you analyze',
    'Getting games by username has a short-term request limit',
    'Stockfish 19 runs inside your browser',
    '$0',
    '$6.99',
    '$49',
    'Not affiliated with or endorsed by Chess.com, Lichess, FIDE, or Stockfish',
  ],
  '/chess-review': ['Game Analysis'],
  '/chess-weakness-report': ['30-Game Report'],
  '/blunder-puzzles': ['Practice Puzzles'],
  '/pricing': [
    'Free',
    '$0',
    'Monthly',
    '$6.99',
    'Annual',
    '$49',
    'PawnHabit is free today. No signup required.',
    'For now, you can analyze as many games as you want.',
    'Getting games by username has a short-term request limit',
  ],
  '/licenses': ['Stockfish 19', 'GNU General Public License', 'public domain'],
  '/changelog': ['First release', 'Game analysis', '30-game report', 'Import by username'],
  '/legal/privacy': PRIVACY,
  '/privacy': PRIVACY,
  '/legal/terms': TERMS,
  '/terms': TERMS,
  '/legal/refund': REFUND,
  '/refund': REFUND,
}

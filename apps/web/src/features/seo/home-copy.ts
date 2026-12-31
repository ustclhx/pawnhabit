// 首页 SEO 文案（标题、描述）：staticPage('/') 与分享卡片默认分享图副标题共用。
// 独立成小模块，分享卡片版式只依赖这里，不把 metadata.ts 拉进分享卡片的服务端模块图。
export function homePageCopy(locale: string): [title: string, description: string] {
  return locale === 'zh'
    ? ['棋局分析', '免费分析棋局，用白话讲清输在哪一步。']
    : [
        'Free Chess Analyzer in Plain English',
        'Free chess analyzer for 800–1600 players. See the move that cost you the game, why it failed, and what to check next time. Runs on your own device.',
      ]
}

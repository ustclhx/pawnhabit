import { Link } from '@tanstack/react-router'
import { HomeSection } from './example.tsx'
import { type GuideList, HOME_FAQ, HOME_FAQ_TITLE, HOME_GUIDE } from './home-guide.ts'

/** 段落里的链接：只认站内公开页与 https；别的写法照原样显示，home-guide.test.tsx 会拦下 */
const LINK = /\[([^\]]+)\]\((\/[a-z0-9-]+|https:\/\/[^)\s]+)\)/

/** 800–1100 这样的分数段和 30-game 不从中间断行 */
function Plain({ text }: { text: string }) {
  return text.split(/(\d+–\d+|\d+-game)/).map((part, index) =>
    index % 2 === 0 ? (
      part
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: 固定文字切开的片段，顺序不变
      <span key={index} className="whitespace-nowrap">
        {part}
      </span>
    ),
  )
}

function Linked({ text }: { text: string }) {
  // 两个捕获组也留在结果里：普通文字、链接文字、地址轮流出现
  const parts = text.split(LINK)
  return parts.map((part, index) => {
    if (index % 3 === 2) return null
    const href = parts[index + 1]
    // biome-ignore lint/suspicious/noArrayIndexKey: 固定文字切开的片段，顺序不变
    if (index % 3 === 0 || href === undefined) return <Plain key={index} text={part} />
    const className = 'underline underline-offset-4'
    return href.startsWith('/') ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: 同上
      <Link key={index} to={href as '/'} className={className}>
        {part}
      </Link>
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: 同上
      <a key={index} href={href} className={className}>
        {part}
      </a>
    )
  })
}

function Items({ ordered, items }: GuideList) {
  const List = ordered ? 'ol' : 'ul'
  return (
    <List className={`grid gap-2 pl-6 ${ordered ? 'list-decimal' : 'list-disc'}`}>
      {items.map(({ lead, text }) => (
        <li key={lead}>
          <strong>{lead}</strong> <Plain text={text} />
        </li>
      ))}
    </List>
  )
}

/** 首页后半段：正文各节与常见问题。全部直接显示，关掉脚本也看得到 */
export function HomeGuide() {
  return (
    <>
      {HOME_GUIDE.map(({ title, blocks }) => (
        <HomeSection key={title} title={<Plain text={title} />}>
          <div className="grid max-w-3xl gap-4 text-body">
            {blocks.map((block) =>
              typeof block === 'string' ? (
                <p key={block}>
                  <Linked text={block} />
                </p>
              ) : (
                <Items key={block.items[0]?.lead} {...block} />
              ),
            )}
          </div>
        </HomeSection>
      ))}
      <HomeSection title={HOME_FAQ_TITLE}>
        <div className="grid max-w-3xl gap-6">
          {HOME_FAQ.map(({ q, a }) => (
            <div key={q} className="grid gap-2">
              <h3 className="font-semibold text-title">{q}</h3>
              <p className="text-body">
                <Plain text={a} />
              </p>
            </div>
          ))}
        </div>
      </HomeSection>
    </>
  )
}

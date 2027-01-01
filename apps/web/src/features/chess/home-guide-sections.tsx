import { Link } from '@tanstack/react-router'
import { Fragment } from 'react'
import { HomeSection } from './example.tsx'
import { type GuideList, HOME_FAQ, HOME_FAQ_TITLE, HOME_GUIDE } from './home-guide.ts'

/** split 会按每一处匹配切开，不需要 g */
const LINK = /\[([^\]]+)\]\(([^)]+)\)/

/** 把文字里的 [文字](地址) 变成链接；站内地址走路由 */
function Linked({ text }: { text: string }) {
  // 两个捕获组也留在结果里：普通文字、链接文字、地址轮流出现
  const parts = text.split(LINK)
  return parts.map((part, index) => {
    if (index % 3 === 2) return null
    const href = parts[index + 1]
    if (index % 3 === 0 || href === undefined) return part
    const className = 'underline underline-offset-4'
    return (
      <Fragment key={href}>
        {href.startsWith('/') ? (
          <Link to={href as '/'} className={className}>
            {part}
          </Link>
        ) : (
          <a href={href} className={className}>
            {part}
          </a>
        )}
      </Fragment>
    )
  })
}

function Items({ ordered, items }: GuideList) {
  const List = ordered ? 'ol' : 'ul'
  return (
    <List className={`grid gap-2 pl-6 ${ordered ? 'list-decimal' : 'list-disc'}`}>
      {items.map(({ lead, text }) => (
        <li key={lead}>
          <strong>{lead}</strong> {text}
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
        <HomeSection key={title} title={title}>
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
              <p className="text-body">{a}</p>
            </div>
          ))}
        </div>
      </HomeSection>
    </>
  )
}

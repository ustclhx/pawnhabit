import {
  createContext,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useContext,
  useEffect,
  useState,
} from 'react'
import { MarketingShell } from '../marketing/marketing-shell.tsx'
import { PageBreadcrumb } from '../marketing/page-links.tsx'
import { CHESS_PAGES, type ChessPageKey } from './pages.ts'

const FrameContext = createContext<Dispatch<SetStateAction<boolean>>>(() => {})

/** 已经打开对局、练习或报告时收起页面介绍，把首屏留给棋盘和结论 */
export function useWorking(working: boolean): void {
  const setWorking = useContext(FrameContext)
  useEffect(() => {
    setWorking(working)
  }, [setWorking, working])
}

/** 内页的统一外框：面包屑、唯一的一级标题与首段。working 时标题缩小、首段挪到内容后面 */
export function ChessPageFrame({
  page,
  intro,
  opening = false,
  children,
}: {
  page: ChessPageKey
  intro: ReactNode
  /** 地址里已经指明要打开什么：一开始就按打开后的样子排，加载完不跳动 */
  opening?: boolean
  children: ReactNode
}) {
  const { h1, titleMain } = CHESS_PAGES[page]
  const [working, setWorking] = useState(opening)
  return (
    <MarketingShell>
      <div
        className={
          working
            ? 'mx-auto grid max-w-6xl gap-3 px-4 py-3 md:gap-6 md:px-8 md:py-8'
            : 'mx-auto grid max-w-6xl gap-8 px-4 py-8 md:px-8 md:py-12'
        }
      >
        {working ? (
          <h1 className="font-semibold text-caption text-muted-foreground md:text-title">{h1}</h1>
        ) : (
          <div className="grid gap-4">
            <PageBreadcrumb trail={[{ href: '/', label: 'Home' }]} current={titleMain} />
            <h1 className="font-bold text-display tracking-tight">{h1}</h1>
            <p className="max-w-3xl text-title">{intro}</p>
          </div>
        )}
        <FrameContext.Provider value={setWorking}>{children}</FrameContext.Provider>
        {working && <p className="max-w-3xl pt-4 text-body text-muted-foreground">{intro}</p>}
      </div>
    </MarketingShell>
  )
}

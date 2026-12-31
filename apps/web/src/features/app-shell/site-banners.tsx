import { AnnouncementBanner } from './announcement-banner.tsx'
import { ImpersonationBanner } from './impersonation-banner.tsx'

/**
 * 全站横幅：代登录提示与站点公告，直接用模板的两个组件。只由 site-banners-loader.tsx 按需加载，
 * 其他模块不要静态导入本文件，否则横幅连同按钮样式会进入首页的水合脚本。
 * 外层只让长网址、长邮箱换行，不撑宽手机页面；用 contents 不生成盒子，否则吸顶的代登录提示会随外层滚走。
 * 根布局不读公告（initial 为 null 即「未读到」），横幅挂载后自己读取。
 */
export function SiteBanners({ poll }: { poll: boolean }) {
  return (
    <div className="contents wrap-anywhere">
      <ImpersonationBanner />
      <AnnouncementBanner initial={null} poll={poll} />
    </div>
  )
}

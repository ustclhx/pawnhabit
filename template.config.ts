import { defineTemplateConfig } from '@pawnhabit/config'

/**
 * 模板配置：功能开关与产品形态，改代码、重新部署才生效（docs/02-project-structure.md §3）。
 * 省略的项取 `@pawnhabit/config` 中的默认值；密钥与可在后台修改的运行时设置不放在这里。
 * apps/web 经 `apps/web/src/server/template-config.ts` 读取。
 */
export default defineTemplateConfig({
  // sameAs：本站官方社媒、GitHub 等主页的完整 https 网址，写进首页的 Organization 结构化数据；空数组不输出
  app: {
    name: 'PawnHabit',
    url: 'https://pawnhabit.com',
    supportEmail: 'support@pawnhabit.com',
    sameAs: ['https://github.com/ustclhx/pawnhabit'],
  },
  shareCards: { defaultTtlDays: 90 },
  i18n: { enabled: false, locales: ['en', 'zh'], defaultLocale: 'en' },
  tenancy: {
    multiTenant: false, // false = 仅个人空间；true = 允许团队 workspace
    maxWorkspacesPerUser: 5,
  },
  auth: {
    // 首发不带账号：登录、账号、工作区、后台及接口一律 404，正式部署只要前置、主程序、计数三个程序。
    // 以后加账号：改为 true，补齐 apps/web/wrangler.jsonc 生产段的绑定（docs/02-project-structure.md §7）
    enabled: false,
    emailPassword: true,
    requireEmailVerification: false, // 邮箱密码注册是否必须先验证邮箱才能登录；默认否，注册赠送积分要验证后才发
    emailOtp: true, // 邮箱验证码登录（emailOTP 插件）
    magicLink: false, // 魔法链接登录（magicLink 插件）
    oauth: [],
    twoFactor: false,
    turnstile: false,
    sessionDays: 30, // 登录保持天数：期间内访问过就自动续期；登录页同期标出上次使用的登录方式
  },
  billing: {
    enabled: false, // 计费依赖积分；关闭计费时同时关闭 AI
    // 写入 Stripe 结账元数据，并用来忽略同账户下别的项目的付款通知。同一 Stripe 账户下各项目使用不同标识，上线后保持固定
    appId: 'pawnhabit',
    // 订阅付款卡账单上的站名（只用于 Stripe 新建的订阅商品）：多个站共用一个 Stripe 账户时设成本站名，如 'GANJIDAY'；独立账户保持 null
    statementSuffix: null,
    providers: [], // 结账页展示顺序
    currency: 'usd',
    signupBonusCredits: 100, // 邮箱已验证的新用户登录后自动发放；0 为不送
    pastDueGraceDays: 7, // past_due 期间保留权益的天数
    subscriptionCreditGraceHours: 24, // 订阅积分批次在周期末之后的额外有效期
    overage: {
      // 实际消耗超出预扣时平台承担的上限，超出部分从余额补扣 / 记欠费
      maxRatio: 0.2, // 单次最多承担预扣额的 20%
      maxCredits: 50, // 单次最多承担 50 积分
      dailyBudgetPerWorkspace: 200, // 每个空间每天最多承担 200 积分
    },
    refundWindowDays: 30, // 可申请退款的付款时间范围；退款需人工审核，默认不主动退
  },
  credits: { enabled: false, dailyEnabled: false },
  // 后台时间显示的时区（IANA 名称）：列表、详情与导出按它显示；每日汇总仍按 UTC 日切分
  admin: { timeZone: 'Asia/Shanghai' },
  marketing: {
    enabled: true,
    // 还没开收费时，在 /pricing 公开只读的预告价格表：先填 apps/web/src/features/marketing/pricing-preview.project.ts。
    // 与 billing.enabled 二选一，同时打开会报错
    pricingPreview: true,
    // 预渲染营销页的首屏关键路径（docs/02-project-structure.md §3）：
    // after-paint 首帧后再加载水合脚本；used 只内联本页用到的样式；预算为首页自动下载的全部脚本 gzip 合计上限（字节），
    // 含水合脚本与水合后空闲时加载的全站横幅
    performance: { hydration: 'after-paint', criticalCss: 'used', homeScriptGzipBudget: 220000 },
    // 数据背书：只填真实可查的数值与来源，模板不提供示例数字；items 为空时区块不渲染。例如
    // items: [{ value: '12,000+', label: { en: 'Registered users', zh: '注册用户' } }],
    // source: { en: 'Platform data as of 2026-10', zh: '平台统计，截至 2026-10' },
    stats: { items: [], source: null },
    // 首页是项目自己的（routes/index.tsx），不用模板的流程与产品矩阵
    steps: [],
    products: [],
    // 右下角悬浮 AI 入口：点击跳转 href（未登录先到登录页），不内嵌对话
    aiEntry: { enabled: false, href: '/app' },
  },
  // 站内链接规范（docs/seo-internal-linking.md）：模板自身以 enforce 运行构建后链接图检查；
  // 衍生项目未配置时为 report（只报告），修正孤岛与死链后再改为 enforce
  seo: { linking: { mode: 'enforce' } },
  // 界面主题：preset 'neutral' | 'blue' | 'violet' | 'green'；shape 'sharp' | 'rounded' | 'pill'；
  // density 'default'（36px 控件）| 'compact'（28px）。品牌色写在 apps/web/src/styles/brand.css
  // appLayout：App 区布局，'sidebar' 工作台侧边栏 | 'topbar' 原有顶部布局
  ui: { preset: 'neutral', shape: 'rounded', density: 'default', appLayout: 'sidebar' },
  ai: {
    text: {
      enabled: false,
      thinking: { default: 'off', userToggle: false },
      reasoning: { display: false },
      failedReplyRefund: 'no-visible-output',
    },
    image: false,
    video: false,
    // 新建模型时的默认计费方式，后台可逐个模型修改：'per_call' 按次 | 'token' 按 token | 'per_unit' 按张/秒
    defaultPricingMode: { text: 'token', image: 'per_call', video: 'per_call' },
  },
  plugins: {},
  features: {
    // 只开 pvuv 页面统计：不用 Cookie，不记首触来源，不发产品事件（docs/analytics.md §8）
    analytics: 'pvuv',
    publicApi: false,
    blog: false,
    docs: false,
    waitlist: false,
    newsletter: false,
    guides: false,
  },
  analytics: {
    plausibleDomain: '',
    plausibleHost: '',
    plausibleSites: '',
    pvuvSites: 'pawnhabit.com=x72RADX2',
  },
})

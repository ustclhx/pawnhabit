import { describe, expect, it } from 'vitest'
import templateConfig from '../../../template.config.ts'
import { assertPublicPages, browserPublicPages } from './public-pages.ts'

const config = {
  ...templateConfig,
  features: { ...templateConfig.features, analytics: 'pvuv' as const },
}

describe('浏览器统计用的公开页面清单', () => {
  it('列出真实的法律页，没有占位路由、接口与关闭的功能', () => {
    const pages = browserPublicPages(config).map(({ path }) => path)
    expect(pages).toEqual(expect.arrayContaining(['/', '/pricing', '/legal/privacy', '/privacy']))
    expect(pages.filter((page) => /\$|^\/(?:api|login|indexnow)/.test(page))).toEqual([])
    const off = { ...config, features: { ...config.features, blog: false } }
    expect(browserPublicPages(off).filter(({ path }) => path.startsWith('/blog'))).toEqual([])
  })

  it('与前置的清单差一页就停下', () => {
    const pages = browserPublicPages(config)
    expect(() => assertPublicPages(config, pages)).not.toThrow()
    expect(() => assertPublicPages(config, [...pages, { path: '/new', caseless: 4 }])).toThrow(
      '缺 /new',
    )
    expect(() =>
      assertPublicPages(
        config,
        pages.filter((page) => page.path !== '/pricing'),
      ),
    ).toThrow('多 /pricing')
  })
})

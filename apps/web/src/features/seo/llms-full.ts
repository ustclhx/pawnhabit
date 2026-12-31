import { templateConfig } from '../../server/template-config.ts'
import { absoluteUrl, localizedPath, type SeoPage } from './metadata.ts'

/**
 * /llms-full.txt：默认语言每个可收录页面的正文，纯文本，给 AI 助手一次读完。`bodies` 按页面地址给出正文，
 * 由 llms-full.server.ts 从页面自己的数据取；没有正文的页面只列标题、地址与描述。
 */
export function llmsFullTxt(
  pages: readonly SeoPage[],
  bodies: Readonly<Record<string, string>>,
  appUrl: string,
): string {
  const sections = pages.map((page) => {
    const url = absoluteUrl(appUrl, localizedPath(page.path, page.locale))
    // 正文里的站内链接补成完整地址，标题降一级，每一页仍是一个二级标题
    const body = (bodies[page.path] ?? '')
      .replace(/\]\((?=\/)/g, `](${new URL(appUrl).origin}`)
      .replace(/^#(?=#* )/gm, '##')
      .trim()
    return [`## ${page.title}`, `URL: ${url}`, page.description, ...(body ? [body] : [])].join(
      '\n\n',
    )
  })
  return `${[`# ${templateConfig.app.name}`, ...sections].join('\n\n')}\n`
}

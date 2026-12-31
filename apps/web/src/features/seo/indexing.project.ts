/**
 * 整站收录开关，全站只在这里写。`false` 时搜索引擎不收录任何页面：
 * - 经前置的每个响应带 `X-Robots-Tag: noindex, nofollow`（front/project.ts），每个页面带同样的 robots 标签（metadata.ts），
 *   静态目录写在 public/_headers；
 * - 不向 Google、Bing、IndexNow 提交网址（scripts/production/submit-indexnow.mjs、scripts/growth/steps）；
 * - robots.txt 照常允许抓取：禁止抓取的话，爬虫看不到不收录标记，网址仍可能出现在搜索结果里。
 *   https://developers.google.com/search/docs/crawling-indexing/block-indexing （2026-12-31 核对）
 *
 * 放开收录：改成 `true` 并发布，再按 docs/runbooks/launch-gate.md §1 首次提交网址。上线检查 check:geo 与发布后的
 * scripts/deploy/check-site-isolation.mjs 核对线上状态与这里一致，两种状态都要求一致。
 * 本文件不引用任何模块：前置、主程序与检查脚本都用它。
 */
export const SITE_INDEXABLE: boolean = false

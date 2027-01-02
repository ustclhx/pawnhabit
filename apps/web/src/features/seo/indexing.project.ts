/**
 * 整站收录开关，全站只在这里写。本站已放开收录（`true`）。
 *
 * `true` 时搜索引擎可以收录公开页面：
 * - 公开页的响应和页面标签不带 noindex，构建时去掉 public/_headers 里随本开关的行（scripts/build-front.ts）；
 * - 可以向 Google、Bing、IndexNow 提交网址（scripts/production/submit-indexnow.mjs、scripts/growth/steps）；
 * - 应用与登录类页面、接口（private-paths.ts）、www、分享页与分享图等单独标了 noindex 的地址仍不收录。
 *
 * `false` 时搜索引擎不收录任何页面：
 * - 经前置的每个响应带 `X-Robots-Tag: noindex, nofollow`（front/project.ts），每个页面带同样的 robots 标签（metadata.ts），
 *   静态目录写在 public/_headers；
 * - 不向 Google、Bing、IndexNow 提交网址；
 * - robots.txt 照常允许抓取：禁止抓取的话，爬虫看不到不收录标记，网址仍可能出现在搜索结果里。
 *   https://developers.google.com/search/docs/crawling-indexing/block-indexing （2026-12-31 核对）
 *
 * 改动发布后才生效。从 `false` 改成 `true` 的那次发布之后，按 docs/runbooks/launch-gate.md §1 首次提交网址。
 * 上线检查 check:geo 与发布后的 scripts/deploy/check-site-isolation.mjs 核对线上状态与这里一致，两种状态都要求一致。
 * 本文件不引用任何模块：前置、主程序与检查脚本都用它。
 */
export const SITE_INDEXABLE: boolean = true

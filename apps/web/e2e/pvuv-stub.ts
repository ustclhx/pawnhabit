import { readFileSync } from 'node:fs'
import type { BrowserContext } from '@playwright/test'

/** 开发服务器用的假站点编号，不是真实站点 */
export const PVUV_E2E_SITE = 'site_e2e'
/** 浏览器启动参数：拦截漏掉时请求也只到本机的无效端口 */
export const PVUV_OFFLINE =
  '--host-resolver-rules=MAP pvuv.ai 127.0.0.1:9, MAP *.pvuv.ai 127.0.0.1:9'

/**
 * 与 f.js（2026-12-25 版）相同的收集方式与字段：页面地址与来源、表单标识、点击摘要（按钮或链接文字）、报错原文、外链地址，
 * 没有 data-cookieless="always" 时写 Cookie 与本机存储；地址带 #pvuv-ignore 时不论这个开关都存退出标记，此后不上报；
 * 服务端出错时重发一次。真实脚本攒批发送，这里每条立即发出。
 */
const SCRIPT = `(() => {
  const script = document.currentScript
  const api = script.getAttribute('data-api') + '/in'
  if (script.getAttribute('data-cookieless') !== 'always') {
    document.cookie = '_pv_id=1; Path=/'
    localStorage.setItem('_pv_id', '1')
  }
  let page = location.href, from = document.referrer, counted = true
  const check = () => {
    if (location.hash === '#pvuv-ignore') localStorage.setItem('pvuv_ignore', 'true')
    if (location.hash === '#pvuv-track') localStorage.removeItem('pvuv_ignore')
    counted = localStorage.getItem('pvuv_ignore') !== 'true'
  }
  const event = (e, p) => JSON.stringify({ s: script.getAttribute('data-site'), e, u: page, r: from || undefined, cl: 1, vid: 'cl-' + crypto.randomUUID(), ts: Date.now(), ...(p ? { p } : {}) })
  const post = (body) => fetch(api, { method: 'POST', body }).catch(() => ({ status: 0 }))
  const send = (e, p) => {
    const body = event(e, p)
    if (counted) post(body).then(({ status }) => status >= 500 && setTimeout(post, 500, body))
  }
  const form = (f) => ({ form: f.id ? '#' + f.id : 'form@' + location.pathname })
  addEventListener('focusin', (e) => { if (e.target.form) send('form_start', form(e.target.form)) }, true)
  addEventListener('submit', (e) => send('form_submit', form(e.target)), true)
  addEventListener('click', (e) => {
    const link = e.target.closest('a[href], button')
    if (!link) return
    send('page_pulse', { ck: [{ s: link.tagName.toLowerCase() + '|' + (link.innerText || link.value || '').slice(0, 24), n: 1 }] })
    if (link.href && new URL(link.href).hostname !== location.hostname) send('outbound_click', { href: link.href })
  }, true)
  addEventListener('error', (e) => send('page_pulse', { err: [{ m: String(e.message).slice(0, 200), n: 1 }] }), true)
  addEventListener('pagehide', () => counted && navigator.sendBeacon(api, event('page_leave')))
  const moved = () => {
    if (new URL(page).pathname === location.pathname) return
    from = page
    page = location.href
    check()
    send('pageview')
  }
  for (const name of ['pushState', 'replaceState']) {
    const original = history[name].bind(history)
    history[name] = (...args) => { original(...args); moved() }
  }
  addEventListener('popstate', moved)
  check()
  send('pageview')
})()`

export type PvuvReport = Record<string, unknown> & { e: string; u: string }

/**
 * 拦下脚本与上报，不向真实 pvuv 发送任何数据。默认给替身脚本；PVUV_FJS 指向事先下载的真实 f.js 时改用它。
 * failFirst 让第一次上报返回 503，脚本会重发。装在浏览器上下文上：页面关闭时用 sendBeacon 发出的也会截到。
 */
export async function interceptPvuv(context: BrowserContext, { failFirst = false } = {}) {
  const bodies: string[] = []
  let scripts = 0
  const file = process.env.PVUV_FJS
  const body = file ? readFileSync(file, 'utf8') : SCRIPT
  await context.route(/^https:\/\/(?:[^/]+\.)?pvuv\.ai\//, async (route) => {
    const url = route.request().url()
    if (url === 'https://www.pvuv.ai/f.js') {
      scripts += 1
      return route.fulfill({ contentType: 'text/javascript', body })
    }
    bodies.push(route.request().postData() ?? '')
    const status = failFirst && bodies.length === 1 ? 503 : 204
    return route.fulfill({ status, headers: { 'access-control-allow-origin': '*' } })
  })
  return {
    bodies,
    scripts: () => scripts,
    reports: () => bodies.flatMap((text) => [JSON.parse(text)].flat() as PvuvReport[]),
  }
}

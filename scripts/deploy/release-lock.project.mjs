/**
 * 本机发布互斥：同一台机器上，同一仓库的各个工作树共用一把锁，同时只有一次发布。不协调不同机器。
 * 锁是仓库共用 git 目录里的一个文件，记着持有者的进程号和要发布的提交。
 */
import { linkSync, mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'

export class ReleaseLocked extends Error {}

const read = (path) => {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
}

function parse(text) {
  try {
    const { pid, sha } = JSON.parse(text)
    return Number.isInteger(pid) && pid > 0 ? { pid, sha } : undefined
  } catch {
    return undefined
  }
}

function running(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // 进程在、但属于别的用户时是 EPERM
    return error.code !== 'ESRCH'
  }
}

/** 持有者还在（或内容认不出）就停下；返回有没有遗留的锁 */
function refuseHeld(path) {
  const text = read(path)
  if (text === undefined) return false
  const holder = parse(text)
  if (!holder)
    throw new ReleaseLocked(`发布锁 ${path} 的内容认不出：确认没有人在发布后删掉它再重跑`)
  if (running(holder.pid))
    throw new ReleaseLocked(
      `进程 ${holder.pid} 正在发布 ${holder.sha}，等它结束再发；如果这个进程不是在发布，删掉 ${path} 再重跑`,
    )
  return true
}

/** 拿到锁，返回释放它的函数；已有发布在进行时抛出 ReleaseLocked */
export function acquireReleaseLock(path, sha, pid = process.pid) {
  // 先写好再放到锁的位置：别人看到的锁总是完整的
  const draft = `${path}.${pid}.${crypto.randomUUID()}`
  const content = JSON.stringify({ pid, sha })
  writeFileSync(draft, content)
  try {
    if (!place(draft, path)) takeOver(draft, path)
  } finally {
    rmSync(draft, { force: true })
  }
  return () => {
    if (read(path) === content) rmSync(path)
  }
}

/** 位置空着才放得进去 */
function place(draft, path) {
  try {
    linkSync(draft, path)
    return true
  } catch (error) {
    if (error.code === 'EEXIST') return false
    throw error
  }
}

/** 接手遗留的锁。几个进程可能同时来接手：先占住接手的位置再看一次锁，后来的会看到新的持有者 */
function takeOver(draft, path) {
  refuseHeld(path)
  const claim = `${path}.takeover`
  try {
    mkdirSync(claim)
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    throw new ReleaseLocked(`另一次发布正在接手遗留的锁；如果没有人在发布，删掉 ${claim} 再重跑`)
  }
  try {
    if (refuseHeld(path)) rmSync(path)
    if (!place(draft, path)) throw new ReleaseLocked('另一次发布刚刚开始，等它结束再发')
  } finally {
    rmdirSync(claim)
  }
}

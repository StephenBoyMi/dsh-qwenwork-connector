/**
 * 插件的文案表。
 *
 * 只做中英两套，key 用扁平命名。DSH 的 locale 服务会按 namespace 注册，
 * 页面里通过 `text()` 读。
 *
 * @module src/client/i18n.ts
 */

import { useSyncExternalStore } from 'react'

/** locale namespace，和插件 id 区分开（避免与其他插件撞）。 */
export const NS = 'dsh-qwenwork-connector'

type Dict = Record<string, string>

export const ZH: Dict = {
  nav: '千问办公',
  title: '千问办公',
  intro: '用你的千问办公订阅，在 DSH 里直接调用它提供的模型。登录一次即可，不需要安装千问办公客户端。',

  accountSection: '账号',
  login: '登录',
  loggingIn: '等待授权…',
  loginPending: '已生成授权链接，请在浏览器里完成登录并授权。',
  openLink: '打开授权页面',
  copyLink: '复制链接',
  copied: '已复制',
  loginWaiting: '正在等待浏览器授权（最多 15 分钟）…',
  loginSuccess: '登录成功',
  loginFailed: '登录失败',
  noAccount: '还没有登录账号。',
  noAccountHint: '点「登录」后会生成一个授权链接，在浏览器里打开并授权即可。',
  logout: '移除',
  logoutConfirm: '确定要移除这个账号吗？',
  refresh: '刷新',
  expiresAt: '有效期至',
  plan: '套餐',
  balance: '余额',
  renewsAt: '下次续费',
  syncedAt: '同步于',
  refreshed: '已同步（额度与模型列表）',
  refreshedLocal: '已同步（模型列表未更新）',
  exceeded: '额度已用尽',

  modelSection: '可用模型',
  refreshModels: '刷新列表',
  modelHint: '这些是千问办公当前提供的模型，登录后即可在模型选择器里选到。倍率是相对标准价的倍数，越低越便宜。',
  free: '免费',
  vision: '可看图',
  thinking: '会思考',
  maxInput: '最大输入',
  contextWindow: '上下文',
  contextAuto: '自动',
  contextFixed: '固定',
  pickerSection: '在选择器里显示',
  pickerShown: '显示中',
  pickerHidden: '已隐藏',
  pickerHint: '关掉后这个模型不出现在输入框下方的选择器里；已经选过它的会话照常能发，重新打开即可恢复。注意：若某会话当前正用着被隐藏的模型，那个输入框会显示「选择模型」而不是模型名——把开关打开就回来了。',
  shownCount: '显示 {shown} / {total} 个',

  cancel: '取消',
  error: '出错了',
  retry: '重试',
  loading: '加载中…',
}

export const EN: Dict = {
  nav: 'QwenWork',
  title: 'QwenWork',
  intro: 'Use your QwenWork subscription to call its models from DSH. Sign in once — no QwenWork desktop app needed.',

  accountSection: 'Account',
  login: 'Sign in',
  loggingIn: 'Waiting for authorization…',
  loginPending: 'Authorization link created. Finish signing in in your browser.',
  openLink: 'Open authorization page',
  copyLink: 'Copy link',
  copied: 'Copied',
  loginWaiting: 'Waiting for browser authorization (up to 15 minutes)…',
  loginSuccess: 'Signed in',
  loginFailed: 'Sign-in failed',
  noAccount: 'No account signed in yet.',
  noAccountHint: 'Press "Sign in" to get an authorization link, then open it in your browser.',
  logout: 'Remove',
  logoutConfirm: 'Remove this account?',
  refresh: 'Refresh',
  expiresAt: 'Expires',
  plan: 'Plan',
  balance: 'Balance',
  renewsAt: 'Renews',
  syncedAt: 'Synced',
  refreshed: 'Synced (balance & models)',
  refreshedLocal: 'Synced (model list unchanged)',
  exceeded: 'Quota exhausted',

  modelSection: 'Available models',
  refreshModels: 'Refresh list',
  modelHint: 'Models QwenWork offers right now. The multiplier is relative to standard pricing — lower is cheaper.',
  free: 'free',
  vision: 'vision',
  thinking: 'thinking',
  maxInput: 'max input',
  contextWindow: 'Context',
  contextAuto: 'Auto',
  contextFixed: 'fixed',
  pickerSection: 'Show in picker',
  pickerShown: 'Shown',
  pickerHidden: 'Hidden',
  pickerHint: 'Turn this off to drop the model from the picker under the input box. Sessions already using it keep working; turn it back on to restore. Note: a session currently on a hidden model shows "Select model" instead of its name until you turn it back on.',
  shownCount: 'Showing {shown} of {total}',

  cancel: 'Cancel',
  error: 'Error',
  retry: 'Retry',
  loading: 'Loading…',
}

/** locale 服务的最小面（不 import 宿主包）。 */
export interface LocaleRuntime {
  register(ns: string, dicts: { zh: Dict; en: Dict }): unknown
  subscribe?(listener: () => void): () => void
  getSnapshot?(): { active?: string; revision?: number }
}

let runtime: LocaleRuntime | undefined

/** 记下 locale 服务，供 `text()` 判当前语言。 */
export function setLocaleRuntime(next: LocaleRuntime | undefined): void {
  runtime = next
}

/** 当前是否中文。判不出来就按中文（本插件主要面向中文用户）。 */
function isZh(): boolean {
  try {
    const active = runtime?.getSnapshot?.()?.active ?? ''
    if (active === '') return true
    return /^zh/i.test(active)
  } catch {
    return true
  }
}

/**
 * 取一条文案。
 * @param key 文案 key
 * @param params 替换 `{name}` 形式的占位
 */
export function text(key: string, params?: Record<string, string | number>): string {
  const dict = isZh() ? ZH : EN
  let value = dict[key] ?? ZH[key] ?? key
  if (params) {
    for (const [k, v] of Object.entries(params)) value = value.replaceAll(`{${k}}`, String(v))
  }
  return value
}

/** 语言变化时触发重渲染，避免切语言后页面还显示旧文案。 */
export function useLocaleRevision(): number {
  return useSyncExternalStore<number>(
    (listener: () => void) => {
      try {
        return runtime?.subscribe?.(listener) ?? (() => {})
      } catch {
        return () => {}
      }
    },
    () => {
      try {
        return runtime?.getSnapshot?.()?.revision ?? 0
      } catch {
        return 0
      }
    },
    () => 0,
  )
}

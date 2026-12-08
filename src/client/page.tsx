/**
 * 千问办公设置页。
 *
 * 侧边栏入口由 `settings.section` 注册，这个组件就是那个入口打开的内容。
 * 三件事：登录（设备码）、看已登录账号、看可用模型。
 *
 * 不 import 宿主的 `@deepseek-ai/*` 组件库——只用一个受控的 button/div 组合，
 * 样式走 DSH 的 CSS 变量（`--dsw-alias-*`），这样不会因为宿主版本升级而崩。
 *
 * @module src/client/page.tsx
 */

import { useCallback, useEffect, useRef, useState } from 'react'

import { text, useLocaleRevision } from './i18n.ts'

/** 后端给的状态。 */
interface StatusPayload {
  ok: boolean
  providerId: string
  displayName: string
  models: Array<{
    id: string
    name: string
    description?: string
    rate?: number
    rateWas?: number
    free?: boolean
    vision?: boolean
    reasoning?: boolean
    efforts?: string[]
    maxInputTokens?: number
    windows?: number[]
    defaultWindow?: number
    window?: number
    /** 是否被用户从模型选择器里隐藏。设置页列的是全量目录，所以这里必须带回来。 */
    hidden?: boolean
  }>
  accounts: Array<{
    uid: string
    label: string
    plan?: string
    balance?: string
    expires?: number
    quota?: { total?: number; used?: number; remaining?: number; exceeded?: boolean }
    renewsAt?: number
    period?: string
    syncedAt?: number
  }>
}

/** 账号同步（刷新额度 + 模型列表）的响应。 */
interface SyncPayload {
  ok: boolean
  accounts: StatusPayload['accounts']
  /** 顺带回源后的模型目录。 */
  models?: StatusPayload['models']
  /** 这次是否真的打了上游拉目录。 */
  modelsRefreshed?: boolean
  errors: string[]
}

/** 后端返回的登录响应。 */
interface LoginPayload {
  ok: boolean
  url?: string
  instructions?: string
  error?: string
}

/** 一次请求的超时，避免卡死在「等待中」。 */
const REQUEST_TIMEOUT_MS = 30_000
/** 登录后轮询状态的间隔。 */
const POLL_INTERVAL_MS = 2000
/** 登录等待上限（与后端一致）。 */
const LOGIN_WAIT_MS = 15 * 60 * 1000

/** 倍率显示成 `0.1×` / `1.8×`。 */
function formatRate(rate: number | undefined): string {
  if (rate === undefined || !Number.isFinite(rate) || rate <= 0) return ''
  return `${Number(rate.toFixed(2))}×`
}

/** token 数显示成 `1M` / `400K` / `200K`。 */
function formatTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return ''
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000
    return `${Number(m.toFixed(1))}M`
  }
  if (tokens >= 1000) {
    const k = tokens / 1000
    return `${Number(k.toFixed(0))}K`
  }
  return String(tokens)
}

const css = {
  section: { display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 780, paddingBottom: 32 } as const,
  title: { margin: 0, fontSize: 22, lineHeight: '30px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } as const,
  intro: { margin: 0, fontSize: 14, lineHeight: '22px', color: 'var(--dsw-alias-label-secondary)' } as const,
  card: {
    display: 'flex',
    flexDirection: 'column',
    gap: 14,
    padding: 18,
    border: '1px solid var(--dsw-alias-border-l2)',
    borderRadius: 12,
    background: 'var(--dsw-alias-bg-layer-1)',
  } as const,
  cardTitle: { margin: 0, fontSize: 15, lineHeight: '22px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } as const,
  row: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } as const,
  hint: { margin: 0, fontSize: 13, lineHeight: '20px', color: 'var(--dsw-alias-label-tertiary)' } as const,
  error: { margin: 0, whiteSpace: 'pre-wrap', color: 'var(--dsw-alias-state-danger-label, var(--dsw-alias-label-error))' } as const,
  ok: { margin: 0, fontSize: 13, lineHeight: '20px', color: 'var(--dsw-alias-state-success-label, var(--dsw-alias-label-primary))' } as const,
  mono: {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontSize: 12,
    wordBreak: 'break-all' as const,
    color: 'var(--dsw-alias-label-secondary)',
  },
  account: {
    display: 'flex',
    flexDirection: 'column' as const,
    gap: 6,
    padding: '12px 14px',
    border: '1px solid var(--dsw-alias-border-l2)',
    borderRadius: 10,
    background: 'var(--dsw-alias-bg-layer-2, transparent)',
  },
  models: { display: 'flex', flexWrap: 'wrap' as const, gap: 8 },
  modelRow: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 12,
    padding: '10px 12px',
    border: '1px solid var(--dsw-alias-border-l2)',
    borderRadius: 10,
  } as const,
  select: {
    padding: '4px 8px',
    borderRadius: 6,
    fontSize: 12,
    border: '1px solid var(--dsw-alias-border-l2)',
    background: 'var(--dsw-alias-bg-layer-2, transparent)',
    color: 'var(--dsw-alias-label-primary)',
  } as const,
  chip: {
    padding: '4px 10px',
    borderRadius: 999,
    fontSize: 12,
    border: '1px solid var(--dsw-alias-border-l2)',
    color: 'var(--dsw-alias-label-secondary)',
  },
  /**
   * 右侧控件列：固定宽度，每张卡都占。
   *
   * 上游只给一档上下文的模型不渲染「上下文」下拉框，若这一列按内容自适应，
   * 有下拉框的卡片和没有的卡片里，「在选择器里显示」会左右错位，
   * 看着像「隐藏了的模型才没有上下文」。给死宽度 + 右对齐，两列永远对齐。
   */
  controlColumn: {
    display: 'flex',
    flexDirection: 'column' as const,
    gap: 4,
    alignItems: 'flex-end' as const,
    flex: 'none',
    width: 104,
  },
  /**
   * 上游只给一档上下文时的只读档位。
   *
   * 不给下拉框（只有一个选项的菜单没有意义），但也不留空白：
   * 空白会让用户以为「这个模型没有上下文信息」，而不是「它只有一档」。
   * 尺寸与 `select` 对齐，卡片之间仍然齐平。
   */
  fixedValue: {
    padding: '4px 8px',
    borderRadius: 6,
    fontSize: 12,
    border: '1px dashed var(--dsw-alias-border-l2)',
    color: 'var(--dsw-alias-label-secondary)',
    boxSizing: 'border-box' as const,
    textAlign: 'center' as const,
    minWidth: 72,
  },
  /**
   * 上游连一档都没给时，「上下文」那一列仍要占位。
   *
   * 开关列在它左边：这一列若整个消失，开关就会右移一个列宽，卡片之间对不齐。
   * 用透明占位（不画边框、不放文字）——只补布局，不新增「这里坏了」的观感。
   */
  windowSpacer: {
    display: 'block',
    flex: 'none',
    width: 104,
  },

} as const

/** 带超时的 JSON 请求。 */
async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      credentials: 'same-origin',
    })
    const raw = (await res.json().catch(() => ({}))) as T & { error?: string }
    if (!res.ok) throw new Error(raw?.error ?? `HTTP ${res.status}`)
    return raw
  } finally {
    clearTimeout(timer)
  }
}

/** 一个简单的按钮（不依赖宿主组件库）。 */
function Btn(props: {
  children: React.ReactNode
  onClick?: () => void
  disabled?: boolean
  primary?: boolean
}): React.ReactElement {
  const { children, onClick, disabled, primary } = props
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      style={{
        padding: '6px 14px',
        borderRadius: 8,
        fontSize: 13,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        border: primary ? 'none' : '1px solid var(--dsw-alias-border-l2)',
        background: primary ? 'var(--dsw-alias-label-primary)' : 'transparent',
        color: primary ? 'var(--dsw-alias-bg-layer-1)' : 'var(--dsw-alias-label-primary)',
      }}
    >
      {children}
    </button>
  )
}

/**
 * 一个小开关（不依赖宿主组件库，纯 div/button + CSS 变量）。
 *
 * 用 `role="switch"` + `aria-checked`：读屏能念出开/关，键盘 Tab+Space 可切换，
 * 和宿主自己的开关行为一致。
 */
function Switch(props: {
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
  label: string
}): React.ReactElement {
  const { checked, onChange, disabled, label } = props
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      style={{
        width: 38,
        height: 22,
        flex: 'none',
        padding: 2,
        borderRadius: 999,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: checked ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-bg-layer-2, transparent)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: checked ? 'flex-end' : 'flex-start',
      }}
    >
      <span
        style={{
          width: 16,
          height: 16,
          borderRadius: 999,
          background: checked ? 'var(--dsw-alias-bg-layer-1)' : 'var(--dsw-alias-label-tertiary)',
        }}
      />
    </button>
  )
}

/** 设置页主体。 */
export function QwenWorkSettings(): React.ReactElement {
  useLocaleRevision()

  const [status, setStatus] = useState<StatusPayload | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [loginUrl, setLoginUrl] = useState('')
  const [waiting, setWaiting] = useState(false)
  const [copied, setCopied] = useState(false)
  /** 上次同步成功的时刻（仅本次会话，用来给用户一点确认感）。 */
  const [syncedAt, setSyncedAt] = useState('')
  /** 上次刷新是否连模型列表一起回源了（用于文案区分）。 */
  const [modelsSynced, setModelsSynced] = useState(true)
  /** 登录开始时的账号数：用来判断有没有新账号进来。 */
  const baseline = useRef(0)
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null)
  const loginDeadline = useRef(0)

  const load = useCallback(async () => {
    try {
      const data = await request<StatusPayload>('/api/qwenwork/status')
      setStatus(data)
      setError('')
      return data
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return null
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  /** 停掉轮询。 */
  const stopPolling = useCallback(() => {
    if (pollTimer.current !== null) {
      clearInterval(pollTimer.current)
      pollTimer.current = null
    }
    setWaiting(false)
  }, [])

  useEffect(() => stopPolling, [stopPolling])

  /** 开始登录：拿授权地址，然后轮询账号是否出现。 */
  const startLogin = useCallback(async () => {
    setBusy(true)
    setError('')
    setCopied(false)
    try {
      const current = await load()
      baseline.current = current?.accounts.length ?? 0

      const data = await request<LoginPayload>('/api/qwenwork/login', 'POST')
      if (!data.ok || !data.url) throw new Error(data.error ?? text('loginFailed'))
      setLoginUrl(data.url)
      setWaiting(true)
      loginDeadline.current = Date.now() + LOGIN_WAIT_MS

      if (pollTimer.current !== null) clearInterval(pollTimer.current)
      pollTimer.current = setInterval(async () => {
        if (Date.now() > loginDeadline.current) {
          stopPolling()
          setError(text('loginFailed'))
          return
        }
        const next = await load()
        if (next && next.accounts.length > baseline.current) {
          stopPolling()
          setLoginUrl('')
          setBusy(false)
        }
      }, POLL_INTERVAL_MS)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }, [load, stopPolling])

  /** 复制授权链接。 */
  const copyUrl = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(loginUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setError('复制失败，请手动选中链接复制')
    }
  }, [loginUrl])

  /** 移除一个账号。 */
  const removeAccount = useCallback(
    async (uid: string) => {
      if (!window.confirm(text('logoutConfirm'))) return
      setBusy(true)
      try {
        await request('/api/qwenwork/logout', 'POST', { uid })
        await load()
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy(false)
      }
    },
    [load],
  )

  /**
   * 显示 / 隐藏某个模型（只影响输入框下方那个选择器）。
   *
   * 后端改完会广播 models-updated，宿主的选择器立刻重载，不用重启 DSH。
   */
  const setVisibility = useCallback(
    async (model: string, hidden: boolean) => {
      setBusy(true)
      try {
        await request('/api/qwenwork/visibility', 'POST', { model, hidden })
        await load()
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy(false)
      }
    },
    [load],
  )

  /** 改某个模型的上下文档位；0 表示自动。 */
  const setWindow = useCallback(
    async (model: string, tokens: number) => {
      setBusy(true)
      try {
        await request('/api/qwenwork/window', 'POST', { model, window: tokens })
        await load()
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy(false)
      }
    },
    [load],
  )

  /**
   * 刷新：额度/套餐/续期 与 模型列表一起重拉。
   *
   * 必须打 sync 路由——只 load() 读的是本地快照，额度那个数字从登录
   * 那刻起就不会再变了。模型列表同理：后端会把这次回源的结果一起带回来，
   * 所以这里直接用它更新，不再多打一次 /status。
   */
  const syncAccounts = useCallback(async () => {
    setBusy(true)
    setSyncedAt('')
    try {
      const data = await request<SyncPayload>('/api/qwenwork/account/sync', 'POST', {})
      setStatus(prev => {
        if (prev === null) return prev
        return {
          ...prev,
          accounts: data.accounts,
          // 没带回目录就沿用旧的，别把模型卡片清空
          models: data.models ?? prev.models,
        }
      })
      if (data.errors.length > 0) setError(data.errors.join('\n'))
      else {
        setError('')
        setSyncedAt(new Date().toLocaleTimeString())
        setModelsSynced(data.modelsRefreshed !== false)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }, [])

  const accounts = status?.accounts ?? []
  const models = status?.models ?? []

  return (
    <div style={css.section}>
      <h2 style={css.title}>{text('title')}</h2>
      <p style={css.intro}>{text('intro')}</p>

      {error !== '' && <p style={css.error}>{error}</p>}

      {/* 登录卡片 */}
      <div style={css.card}>
        <h3 style={css.cardTitle}>{text('accountSection')}</h3>

        {waiting ? (
          <>
            <p style={css.hint}>{text('loginPending')}</p>
            <p style={css.mono}>{loginUrl}</p>
            <div style={css.row}>
              <Btn
                primary
                onClick={() => {
                  window.open(loginUrl, '_blank', 'noopener,noreferrer')
                }}
              >
                {text('openLink')}
              </Btn>
              <Btn onClick={copyUrl}>{copied ? text('copied') : text('copyLink')}</Btn>
              <Btn onClick={stopPolling}>{text('cancel')}</Btn>
            </div>
            <p style={css.hint}>{text('loginWaiting')}</p>
          </>
        ) : accounts.length === 0 ? (
          <>
            <p style={css.hint}>{text('noAccount')}</p>
            <p style={css.hint}>{text('noAccountHint')}</p>
            <div style={css.row}>
              <Btn primary onClick={startLogin} disabled={busy}>
                {busy ? text('loggingIn') : text('login')}
              </Btn>
            </div>
          </>
        ) : (
          <>
            {accounts.map(a => (
              <div key={a.uid} style={css.account}>
                <div style={css.row}>
                  <strong style={{ fontSize: 13, color: 'var(--dsw-alias-label-primary)' }}>{a.label}</strong>
                  {a.plan !== undefined && (
                    <span style={css.chip}>
                      {text('plan')}: {a.plan}
                    </span>
                  )}
                  {a.balance !== undefined && (
                    <span style={css.chip}>
                      {text('balance')}: {a.balance}
                    </span>
                  )}
                  {a.quota?.exceeded === true && (
                    <span style={{ ...css.chip, color: 'var(--dsw-alias-label-error)' }}>{text('exceeded')}</span>
                  )}
                </div>
                <div style={css.row}>
                  <span style={css.hint}>
                    {a.expires ? `${text('expiresAt')} ${new Date(a.expires).toLocaleString()}` : ''}
                  </span>
                  {a.renewsAt !== undefined && (
                    <span style={css.hint}>
                      {text('renewsAt')} {new Date(a.renewsAt).toLocaleDateString()}
                    </span>
                  )}
                  <Btn onClick={() => void removeAccount(a.uid)} disabled={busy}>
                    {text('logout')}
                  </Btn>
                </div>
                {a.syncedAt !== undefined && (
                  <span style={css.mono}>
                    {text('syncedAt')} {new Date(a.syncedAt).toLocaleString()}
                  </span>
                )}
              </div>
            ))}
            <div style={css.row}>
              <Btn onClick={startLogin} disabled={busy}>
                {busy ? text('loggingIn') : text('login')}
              </Btn>
              <Btn onClick={() => void syncAccounts()} disabled={busy}>
                {text('refresh')}
              </Btn>
              {syncedAt !== '' && (
                <span style={css.ok}>
                  {text(modelsSynced ? 'refreshed' : 'refreshedLocal')} {syncedAt}
                </span>
              )}
            </div>
          </>
        )}
      </div>

      {/* 模型卡片 */}
      <div style={css.card}>
        <div style={css.row}>
          <h3 style={{ ...css.cardTitle, flex: 1 }}>{text('modelSection')}</h3>
          {/* 与账号卡片同一个刷新：一次上游往返，额度和模型列表都重新拉 */}
          <Btn onClick={() => void syncAccounts()} disabled={busy}>
            {text('refreshModels')}
          </Btn>
        </div>
        <p style={css.hint}>{text('modelHint')}</p>
        <p style={css.hint}>{text('pickerHint')}</p>
        {models.length > 0 && (
          <p style={css.hint}>
            {text('shownCount', {
              shown: models.filter(m => m.hidden !== true).length,
              total: models.length,
            })}
          </p>
        )}
        {status === null ? (
          <p style={css.hint}>{text('loading')}</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {models.map(m => (
              <div
                key={m.id}
                style={{
                  ...css.modelRow,
                  // 隐藏的模型压暗一点，一眼能看出它不在选择器里
                  opacity: m.hidden === true ? 0.55 : 1,
                }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0, flex: 1 }}>
                  <div style={css.row}>
                    <strong style={{ fontSize: 13, color: 'var(--dsw-alias-label-primary)' }}>{m.name}</strong>
                    {m.rate !== undefined && m.rate > 0 && (
                      <span style={css.chip}>
                        {m.rateWas !== undefined && m.rateWas > m.rate && (
                          <s style={{ opacity: 0.6, marginRight: 4 }}>{formatRate(m.rateWas)}</s>
                        )}
                        {formatRate(m.rate)}
                      </span>
                    )}
                    {m.free === true && <span style={css.chip}>{text('free')}</span>}
                    {m.vision === true && <span style={css.chip}>{text('vision')}</span>}
                    {m.reasoning === true && <span style={css.chip}>{text('thinking')}</span>}
                  </div>
                  {m.description !== undefined && m.description !== '' && (
                    <span style={css.hint}>{m.description}</span>
                  )}
                  <span style={css.hint}>
                    {m.id}
                    {m.maxInputTokens !== undefined && m.maxInputTokens > 0
                      ? ` · ${text('maxInput')} ${formatTokens(m.maxInputTokens)}`
                      : ''}
                  </span>
                </div>
                <label style={css.controlColumn}>
                  <span style={css.hint}>{text('pickerSection')}</span>
                  <Switch
                    checked={m.hidden !== true}
                    disabled={busy}
                    label={text('pickerSection')}
                    onChange={next => void setVisibility(m.id, !next)}
                  />
                  <span style={css.hint}>{text(m.hidden === true ? 'pickerHidden' : 'pickerShown')}</span>
                </label>
                {(m.windows ?? []).length > 1 ? (
                  <label style={css.controlColumn}>
                    <span style={css.hint}>{text('contextWindow')}</span>
                    <select
                      value={String(m.window ?? 0)}
                      disabled={busy}
                      onChange={e => void setWindow(m.id, Number(e.target.value))}
                      style={css.select}
                    >
                      <option value="0">{text('contextAuto')}</option>
                      {(m.windows ?? []).map(w => (
                        <option key={w} value={String(w)}>
                          {formatTokens(w)}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (m.windows ?? []).length === 1 ? (
                  // 只有一档：没有可选项，不画下拉框；但写出来是哪一档，
                  // 免得空着一列让人以为「这个模型没有上下文信息」。
                  <div style={css.controlColumn}>
                    <span style={css.hint}>{text('contextWindow')}</span>
                    <span style={css.fixedValue}>{formatTokens((m.windows ?? [])[0]!)}</span>
                    <span style={css.hint}>{text('contextFixed')}</span>
                  </div>
                ) : (
                  // 连档位都没给：只占列宽，开关才不会左右错位
                  <span style={css.windowSpacer} />
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

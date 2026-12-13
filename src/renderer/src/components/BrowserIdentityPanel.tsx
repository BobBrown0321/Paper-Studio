import React, { useCallback, useEffect, useState } from 'react'
import { Check, Copy, Laptop, Loader2, ShieldOff, Smartphone, Tablet } from 'lucide-react'
import type {
  BrowserIdentity,
  BrowserIdentityId,
  WebAiTarget,
  WebBrowserIdentityState
} from '@shared/types'
import { useAppStore } from '../store/useAppStore'

const TARGETS: Array<{ id: WebAiTarget; label: string }> = [
  { id: 'gemini', label: 'Gemini' },
  { id: 'deepseek', label: 'DeepSeek' },
  { id: 'claude', label: 'Claude' },
  { id: 'chatgpt', label: 'ChatGPT' }
]

const DEVICE_ICONS: Record<BrowserIdentityId, React.ReactNode> = {
  'ipad-safari': <Tablet size={16} />,
  'iphone-safari': <Smartphone size={16} />,
  'chrome-desktop': <Laptop size={16} />,
  default: <ShieldOff size={16} />
}

const SHORT_LABELS: Record<BrowserIdentityId, string> = {
  'ipad-safari': 'iPad Mini',
  'iphone-safari': 'iPhone',
  'chrome-desktop': 'Chrome',
  default: '本机原样'
}

const GROUP_CLASS = 'rounded-2xl border border-obsidian-border bg-obsidian-secondary shadow-sm'

function findIdentity(
  state: WebBrowserIdentityState | null,
  id: BrowserIdentityId
): BrowserIdentity | undefined {
  return state?.identities.find((identity) => identity.id === id)
}

function metaOf(identity: BrowserIdentity): string {
  if (!identity.userAgent) return '沿用 Electron 默认 UA · 客户端提示原样'
  const parts: string[] = []
  if (identity.platform) parts.push(identity.platform)
  const touchPoints = identity.maxTouchPoints ?? 0
  parts.push(touchPoints > 0 ? `触屏 ×${touchPoints}` : '无触屏')
  parts.push(identity.clientHints === 'strip' ? '不发送客户端提示' : 'Chromium 客户端提示')
  return parts.join(' · ')
}

export const BrowserIdentityPanel: React.FC = () => {
  const showToast = useAppStore((s) => s.showToast)

  const [state, setState] = useState<WebBrowserIdentityState | null>(null)
  const [loading, setLoading] = useState(true)
  const [scope, setScope] = useState<WebAiTarget | 'all'>('all')
  const [selectedId, setSelectedId] = useState<BrowserIdentityId>('ipad-safari')
  const [applying, setApplying] = useState(false)
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const next = await window.paperApi.webview.identityState()
        if (!alive) return
        setState(next)
        setSelectedId(next.targets[TARGETS[0].id] ?? next.defaultIdentityId)
      } catch {
        if (alive) setNotice({ kind: 'error', text: '读取身份配置失败，请重启 PaperStudio 后再试' })
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  const selected = findIdentity(state, selectedId)
  const uaText = selected?.userAgent || '（不修改，沿用本机 Electron 默认 UA）'
  const scopeLabel = scope === 'all' ? '四个网页' : TARGETS.find((t) => t.id === scope)?.label

  const copyUa = useCallback(async () => {
    try {
      await window.paperApi.vault.copyText(uaText)
      setCopied(true)
      setTimeout(() => setCopied(false), 1200)
    } catch {
      showToast('复制失败', 'error')
    }
  }, [showToast, uaText])

  const apply = useCallback(async () => {
    if (applying) return
    setApplying(true)
    setNotice(null)
    try {
      const res = await window.paperApi.webview.setIdentity(scope, selectedId)
      if (!res || res.ok === false) {
        const message = res?.reason || '切换失败'
        setNotice({ kind: 'error', text: message })
        showToast(message, 'error')
        return
      }
      const next = await window.paperApi.webview.identityState()
      setState(next)
      const label = findIdentity(next, selectedId)?.label ?? selectedId
      setNotice({
        kind: 'ok',
        text: `已切换为 ${label}（${scope === 'all' ? '四个网页' : scopeLabel}），正在重新加载页面`
      })
      showToast(`浏览器身份已切换：${label}`, 'success')
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setNotice({ kind: 'error', text: `切换失败：${message}` })
      showToast(`切换失败：${message}`, 'error')
    } finally {
      setApplying(false)
    }
  }, [applying, scope, scopeLabel, selectedId, showToast])

  if (loading) {
    return (
      <div className={`${GROUP_CLASS} flex items-center gap-2 p-4 text-xs text-obsidian-muted`}>
        <Loader2 size={14} className="animate-spin" />
        <span>正在读取当前网页身份…</span>
      </div>
    )
  }

  if (!state) {
    return (
      <div className={`${GROUP_CLASS} p-4 text-xs text-rose-400`}>
        {notice?.text ?? '无法读取网页身份配置'}
      </div>
    )
  }

  return (
    <div className="space-y-3 text-xs">
      {/* 说明 + 作用范围 */}
      <div className={`${GROUP_CLASS} space-y-3 p-4`}>
        <div className="flex items-start gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-obsidian-border/80 bg-obsidian-tertiary text-obsidian-accent">
            <Tablet size={15} />
          </div>
          <div className="min-w-0">
            <div className="text-[13px] font-medium text-obsidian-text">网页身份与浏览器指纹</div>
            <div className="mt-0.5 text-[11px] leading-snug text-obsidian-muted">
              决定内嵌的 Gemini / DeepSeek / Claude / ChatGPT 对外呈现成哪台设备：同时改写
              User-Agent、Sec-CH-UA 客户端提示与 navigator 指纹。默认就是 iPad Mini · Safari 16.6。
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-obsidian-muted">应用到</span>
          <div className="inline-flex flex-wrap gap-0.5 rounded-lg border border-obsidian-border bg-obsidian-bg p-0.5">
            <button
              type="button"
              aria-pressed={scope === 'all'}
              onClick={() => setScope('all')}
              className={`rounded-md px-2.5 py-1.5 font-medium transition ${
                scope === 'all'
                  ? 'bg-obsidian-accent/15 text-obsidian-text'
                  : 'text-obsidian-muted hover:bg-obsidian-hover hover:text-obsidian-text'
              }`}
            >
              全部四个网页
            </button>
            <button
              type="button"
              aria-pressed={scope !== 'all'}
              onClick={() => {
                const first = TARGETS[0].id
                setScope(first)
                setSelectedId(state.targets[first] ?? state.defaultIdentityId)
              }}
              className={`rounded-md px-2.5 py-1.5 font-medium transition ${
                scope !== 'all'
                  ? 'bg-obsidian-accent/15 text-obsidian-text'
                  : 'text-obsidian-muted hover:bg-obsidian-hover hover:text-obsidian-text'
              }`}
            >
              单独设置
            </button>
          </div>
        </div>

        {scope !== 'all' && (
          <div className="flex flex-wrap gap-1.5">
            {TARGETS.map((target) => {
              const active = scope === target.id
              const current = state.targets[target.id] ?? state.defaultIdentityId
              return (
                <button
                  key={target.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setScope(target.id)
                    setSelectedId(current)
                  }}
                  className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 transition ${
                    active
                      ? 'border-obsidian-accent/60 bg-obsidian-accent/15 text-obsidian-text'
                      : 'border-obsidian-border bg-obsidian-bg text-obsidian-muted hover:border-obsidian-accent/40 hover:text-obsidian-text'
                  }`}
                >
                  <span className="font-medium">{target.label}</span>
                  <span className="text-[10px] text-obsidian-muted">{SHORT_LABELS[current]}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* 设备列表 */}
      <div className={`${GROUP_CLASS} p-3`}>
        <div className="grid gap-2 lg:grid-cols-2" role="radiogroup" aria-label="浏览器身份">
          {state.identities.map((identity) => {
            const active = identity.id === selectedId
            const isDefault = identity.id === state.defaultIdentityId
            const inUse =
              identity.id === (scope === 'all' ? null : state.targets[scope])
            return (
              <button
                key={identity.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setSelectedId(identity.id)}
                className={`flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition ${
                  active
                    ? 'border-obsidian-accent/60 bg-obsidian-accent/10'
                    : 'border-obsidian-border bg-obsidian-bg hover:border-obsidian-accent/40 hover:bg-obsidian-hover/40'
                }`}
              >
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                    active
                      ? 'border-obsidian-accent/40 bg-obsidian-accent/15 text-obsidian-accent'
                      : 'border-obsidian-border bg-obsidian-tertiary text-obsidian-muted'
                  }`}
                >
                  {DEVICE_ICONS[identity.id]}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate font-medium text-obsidian-text">{identity.label}</span>
                    {isDefault && (
                      <span className="shrink-0 rounded-md border border-obsidian-accent/30 bg-obsidian-accent/15 px-1 py-0.5 text-[10px] text-obsidian-accent">
                        默认
                      </span>
                    )}
                    {inUse && !isDefault && (
                      <span className="shrink-0 rounded-md border border-obsidian-border bg-obsidian-tertiary px-1 py-0.5 text-[10px] text-obsidian-muted">
                        当前
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] text-obsidian-muted">
                    {metaOf(identity)}
                  </span>
                </span>
                <span
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                    active
                      ? 'border-obsidian-accent bg-obsidian-accent text-white'
                      : 'border-obsidian-border text-transparent'
                  }`}
                >
                  <Check size={10} strokeWidth={3} />
                </span>
              </button>
            )
          })}
        </div>
      </div>

      {/* UA 预览 + 应用 */}
      <div className={`${GROUP_CLASS} space-y-3 p-4`}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium uppercase tracking-wide text-obsidian-muted">
            User-Agent
          </span>
          <button
            type="button"
            onClick={copyUa}
            className="flex items-center gap-1 rounded-md border border-obsidian-border px-2 py-0.5 text-[11px] text-obsidian-muted transition hover:border-obsidian-accent/40 hover:text-obsidian-text"
          >
            <Copy size={10} />
            <span>{copied ? '已复制' : '复制'}</span>
          </button>
        </div>
        <code className="block select-text break-all rounded-lg border border-obsidian-border bg-obsidian-bg px-2.5 py-2 font-mono text-[11px] leading-relaxed text-obsidian-text/85">
          {uaText}
        </code>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            className={`min-h-4 text-[11px] ${
              notice?.kind === 'error'
                ? 'text-rose-400'
                : notice?.kind === 'ok'
                  ? 'text-emerald-400'
                  : 'text-obsidian-muted'
            }`}
          >
            {notice?.text ?? '切换后会自动重载对应网页；Cookie 与登录态不受影响'}
          </span>
          <button
            type="button"
            onClick={apply}
            disabled={applying}
            className="flex items-center gap-1.5 rounded-lg bg-obsidian-accent px-3 py-1.5 font-medium text-white shadow-sm transition hover:bg-obsidian-accentHover disabled:opacity-50"
          >
            {applying && <Loader2 size={12} className="animate-spin" />}
            <span>{applying ? '正在应用…' : `应用到 ${scopeLabel}`}</span>
          </button>
        </div>
      </div>
    </div>
  )
}

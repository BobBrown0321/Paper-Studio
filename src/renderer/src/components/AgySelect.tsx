import React, { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { AgyConfigInfo } from '@shared/types'
import { AgyEffort, EFFORT_LABELS, FALLBACK_MODELS, groupAgyModels, splitSlugAndEffort } from '@shared/agyModels'

let pending: Promise<AgyConfigInfo> | undefined
function catalog(refresh: boolean) {
  return pending ??= window.paperApi.agy.info(refresh).finally(() => { pending = undefined })
}

type Props = {
  value?: string
  onChange: (slug: string) => void
  label: string
  compact?: boolean
}

export function AgySelect({ value, onChange, label, compact }: Props) {
  const [info, setInfo] = useState<AgyConfigInfo>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = async (force = false) => {
    setBusy(true)
    try {
      const next = await catalog(force)
      setInfo(next)
      setError(!next.available ? '未检测到 agy，请先安装并登录' :
        !next.models.length ? '模型列表不可用，显示预设' : '')
    } catch {
      setError('读取 agy 模型失败')
    } finally { setBusy(false) }
  }
  useEffect(() => { void load() }, [])
  const models = info?.models.length ? info.models : FALLBACK_MODELS
  const slug = value || ''
  const known = !slug || models.some(m => m.slug === slug)
  const families = groupAgyModels(known ? models : [{slug, displayName: slug}, ...models])
  const { base, effort } = splitSlugAndEffort(slug)
  const family = families.find(f => f.baseSlug === base)
  const style = 'min-w-0 bg-obsidian-bg border border-obsidian-border text-obsidian-text cursor-pointer ' +
    (compact ? 'px-1 py-0.5 rounded text-[10px] max-w-[108px]' : 'px-2 py-1.5 rounded-xl text-xs max-w-[154px]')
  return <div className="flex flex-wrap items-center justify-end gap-1.5 min-w-0">
    <select className={style} aria-label={label + '模型'} title={slug || 'AGY CLI 默认'} value={base}
      onChange={e => {
        if (!e.target.value) return onChange('')
        const next = families.find(f => f.baseSlug === e.target.value)
        if (next) onChange(next.standaloneSlug || next.variants[effort] || next.variants.medium || next.variants[next.efforts[0]]!)
      }}>
      <option value="">CLI 默认</option>
      {families.map(f => <option key={f.baseSlug} value={f.baseSlug}>{f.label}</option>)}
    </select>
    {family && family.efforts.length > 0 &&
      <select className={style} aria-label={label + '思考强度'} value={effort}
        onChange={e => onChange(family.variants[e.target.value as AgyEffort]!)}>
        {family.efforts.map(v => <option key={v} value={v}>思考：{EFFORT_LABELS[v]}</option>)}
      </select>}
    <button type="button" disabled={busy} title="刷新 AGY CLI 模型列表" onClick={() => void load(true)}
      className="p-1 rounded-xl border border-obsidian-border bg-obsidian-bg hover:text-obsidian-accent">
      <RefreshCw size={compact ? 10 : 12} className={busy ? 'animate-spin' : ''}/>
    </button>
    {(error || !known) && <span className="text-[10px] text-amber-600">{error || '已选模型不在当前列表'}</span>}
  </div>
}

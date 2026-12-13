import { AgySelect } from './AgySelect'
import React from 'react'
import { RefreshCw } from 'lucide-react'
import type { ApiReasoningEffort, CodexReasoningEffort } from '@shared/types'

export const API_EFFORT_OPTIONS: Array<{ value: ApiReasoningEffort; label: string }> = [
  { value: 'none', label: '关闭' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' }
]

export const CODEX_EFFORT_OPTIONS: Array<{ value: CodexReasoningEffort; label: string }> = [
  { value: 'minimal', label: '极简' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
  { value: 'xhigh', label: '极高' }
]

export const SettingRowCard: React.FC<{
  icon: React.ReactNode
  title: string
  desc?: string
  right: React.ReactNode
}> = ({ icon, title, desc, right }) => (
  <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 px-4 py-3.5 rounded-2xl bg-obsidian-secondary border border-obsidian-border shadow-sm">
    <div className="flex items-center gap-3 min-w-0">
      <div className="w-8 h-8 rounded-xl bg-obsidian-tertiary border border-obsidian-border/80 flex items-center justify-center text-obsidian-accent shrink-0">
        {icon}
      </div>
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-obsidian-text leading-snug">{title}</div>
        {desc && <div className="text-[11px] text-obsidian-muted leading-snug mt-0.5">{desc}</div>}
      </div>
    </div>
    <div className="max-w-full flex flex-wrap items-center justify-end gap-2 min-w-0">{right}</div>
  </div>
)

type ModelRowProps<T extends string> = {
  icon: React.ReactNode
  label: string
  desc: string
  engine: T
  engines: { value: T; label: string }[]
  model: string
  models: string[]
  defaultLabel?: string
  effort: CodexReasoningEffort | ApiReasoningEffort
  onEngine: (value: T) => void
  onModel: (value: string) => void
  onEffort: (value: CodexReasoningEffort | ApiReasoningEffort) => void
  onRefresh: () => void
  refreshing: boolean
}

const selectStyle = 'px-2 py-1.5 rounded-xl bg-obsidian-bg border border-obsidian-border text-xs text-obsidian-text outline-none cursor-pointer'

export function ModelSettingsRow<T extends string>(props: ModelRowProps<T>) {
  const { icon, label, desc, engine, engines, model, models, defaultLabel, effort, refreshing } = props
  const efforts = engine === 'codex' ? CODEX_EFFORT_OPTIONS : API_EFFORT_OPTIONS
  return (
    <SettingRowCard
      icon={icon}
      title={label + '引擎、模型与思考强度'}
      desc={desc}
      right={
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <select aria-label={label + '引擎'} className={selectStyle} value={engine}
            onChange={e => props.onEngine(e.target.value as T)}>
            {engines.map(opt => <option key={opt.value} value={opt.value} className="bg-obsidian-secondary">{opt.label}</option>)}
          </select>
          {engine === 'agy' ? <AgySelect value={model} label={label} onChange={props.onModel}/> : <>
          <select aria-label={label + '模型'} title={model || defaultLabel} value={model}
            className={selectStyle + ' font-mono max-w-[160px]'} onChange={e => props.onModel(e.target.value)}>
            {defaultLabel && <option value="" className="bg-obsidian-secondary">{defaultLabel}</option>}
            {models.map(id => <option key={id} value={id} className="bg-obsidian-secondary">{id}</option>)}
          </select>
          <select aria-label={label + '思考强度'} title={label + '思考强度'} className={selectStyle} value={effort}
            onChange={e => props.onEffort(e.target.value as ModelRowProps<T>['effort'])}>
            {efforts.map(opt => <option key={opt.value} value={opt.value} className="bg-obsidian-secondary">思考：{opt.label}</option>)}
          </select>
          <button type="button" onClick={props.onRefresh} title="刷新可用模型列表" aria-label={'刷新' + label + '模型列表'}
            disabled={refreshing}
            className="p-1.5 rounded-xl border border-obsidian-border bg-obsidian-bg hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-accent">
            <RefreshCw size={12} className={refreshing ? 'animate-spin' : ''} />
          </button>
          </>}
        </div>
      }
    />
  )
}

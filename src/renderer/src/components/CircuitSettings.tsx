import React, { useRef, useState } from 'react'
import { CircuitBoard, ChevronDown, Loader2 } from 'lucide-react'
import type { ApiReasoningEffort, AppSettings, CircuitMode, CodexConfigInfo, CodexReasoningEffort } from '@shared/types'
import { circuitEndpoint } from '@shared/circuitEndpoint'
import { ModelSettingsRow } from './ModelSettingsRow'
import { ToggleSwitch } from './ToggleSwitch'

function sampleImage() {
  const image = document.createElement('canvas')
  image.width = 560
  image.height = 324
  const ctx = image.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, image.width, image.height)
  ctx.fillStyle = '#172235'
  ctx.strokeStyle = '#172235'
  ctx.lineWidth = 3
  ctx.font = '22px sans-serif'
  const line = (...coords: number[]) => {
    ctx.beginPath()
    for (let i = 0; i < coords.length; i += 2) ctx.lineTo(coords[i], coords[i + 1])
    ctx.stroke()
  }
  ctx.fillText('Vin', 32, 74)
  line(42, 89, 130, 89, 143, 72, 162, 106, 181, 72, 200, 106, 219, 72, 238, 106, 252, 89, 366, 89, 366, 170)
  ctx.fillText('R1   10k', 146, 49)
  line(327, 170, 405, 170)
  line(327, 186, 405, 186)
  ctx.fillText('C1  1nF', 420, 186)
  line(366, 186, 366, 264)
  line(332, 264, 400, 264)
  line(344, 274, 388, 274)
  line(356, 284, 376, 284)
  return image.toDataURL('image/png')
}

type Props = {
  draft: AppSettings
  codexInfo?: CodexConfigInfo | null
  save: (patch: Partial<AppSettings>) => void
  commit: (patch: Partial<AppSettings>) => void
  flush: () => Promise<void>
  refreshCodex: () => Promise<void>
  refreshApi: () => Promise<void>
  apiModels: string[]
}

export function CircuitSettings({ draft, save, commit, flush, codexInfo, refreshCodex, refreshApi, apiModels }: Props) {
  const [expanded, setExpanded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState('')
  const [customModels, setCustomModels] = useState<string[]>([])
  const request = useRef(0)
  const mode = draft.circuitMode || 'codex'
  const custom = mode === 'openai' || mode === 'gemini'
  const active = draft.activeProvider
  const model = (mode === 'agy' ? draft.circuitAgyModel || draft.agyModel : mode === 'codex' ? draft.circuitCodexModel : mode === 'api' ? draft.circuitApiModels?.[active] : draft.circuitModel)?.trim() || ''
  const choices = mode === 'codex' ? (codexInfo?.models || []).filter(m => m.supportsImage).map(m => m.slug)
    : mode === 'api' ? apiModels : customModels
  const models = model && !choices.includes(model) ? [model, ...choices] : choices
  const field = 'w-full rounded-lg bg-obsidian-bg border border-obsidian-border px-3 py-2 mt-1 text-xs text-obsidian-text'

  function change(patch: Partial<AppSettings>, immediate = false) {
    setResult('')
    if ('circuitBaseUrl' in patch || 'circuitApiKey' in patch || 'circuitMode' in patch) {
      request.current++
      setCustomModels([])
      setRefreshError('')
      setRefreshing(false)
    }
    if (immediate) commit(patch)
    else save(patch)
  }

  function choose(next: CircuitMode) {
    const endpoint = next === 'gemini' ? 'https://generativelanguage.googleapis.com' : 'https://api.openai.com/v1'
    const reset = (next === 'openai' || next === 'gemini') && (!draft.circuitBaseUrl || draft.circuitProtocol !== next)
    change({ circuitMode: next, ...(reset ? { circuitProtocol: next, circuitBaseUrl: endpoint,
      circuitApiKey: '', circuitModel: '' } : {}) }, true)
  }

  async function refresh() {
    const id = ++request.current
    setRefreshing(true)
    setRefreshError('')
    try {
      if (mode === 'agy') return
      if (mode === 'codex') return await refreshCodex()
      if (mode === 'api') return await refreshApi()
      const config = circuitEndpoint(draft, mode)
      const res = await window.paperApi.ai.listModels(mode === 'gemini' ? 'gemini' : 'custom', config)
      if (id !== request.current) return
      if (res.ok && res.models.length) setCustomModels(res.models)
      else setRefreshError('未获取到模型列表，请检查接口或手动填写模型 ID。')
    } catch {
      if (id === request.current) setRefreshError('刷新失败，请检查接口地址和密钥。')
    } finally {
      if (id === request.current) setRefreshing(false)
    }
  }

  async function test(vision: boolean) {
    setBusy(true)
    setResult(vision ? '正在用内置 RC 样图测试视觉识别…' : '正在离线导出样例电路…')
    try {
      await flush()
      const saved = await window.paperApi.settings.get()
      if (vision && ['circuitMode','circuitModel','circuitBaseUrl','circuitApiKey','circuitCodexModel','circuitAgyModel',
        'circuitTimeoutSec','circuitCodexEffort','circuitApiReasoningEffort']
        .some(k => saved[k as keyof AppSettings] !== draft[k as keyof AppSettings])) throw Error('配置尚未保存，请检查后重试。')
      if (vision && mode === 'api' && (saved.activeProvider !== active ||
        saved.circuitApiModels?.[active] !== draft.circuitApiModels?.[active])) throw Error('配置尚未保存，请检查后重试。')
      setResult(await window.paperApi.circuit.test(vision ? sampleImage() : undefined))
    } catch (error) { setResult(String(error instanceof Error ? error.message : error)
      .replace(/^Error invoking remote method 'circuit:test': (?:Error: )?/, '').slice(0, 230)) }
    finally { setBusy(false) }
  }
  return <fieldset disabled={busy} className="min-w-0 space-y-2 text-xs text-obsidian-text">
    <div className="flex items-center justify-between gap-3 px-1">
      <button type="button" title="超时与自检" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-1 text-xs font-medium text-obsidian-muted hover:text-obsidian-accent">
        功能区 · 电路图识别
        <ChevronDown size={13} className={expanded ? 'rotate-180' : ''}/>
      </button>
      <div
        className="flex items-center gap-2 text-[11px] text-obsidian-muted"
        title="默认关闭；开启后划词/框选菜单中会显示「转为电路图」入口"
      >
        <span>划词菜单显示</span>
        <ToggleSwitch
          checked={Boolean(draft.circuitDrawingEnabled)}
          onChange={(next) => commit({ circuitDrawingEnabled: next })}
        />
      </div>
    </div>
    <ModelSettingsRow<CircuitMode>
      icon={<CircuitBoard size={15} />}
      label="识别"
      desc="Alt 框选原文中的电路图，用 Analog Canvas 在本地生成 SVG 和 SPICE 网表"
      engine={mode}
      engines={[
        { value: 'codex', label: 'Codex CLI' },
        { value: 'agy', label: 'AGY CLI' },
        { value: 'api', label: '当前 API' },
        { value: 'openai', label: '独立 OpenAI' },
        { value: 'gemini', label: '独立 Gemini' }
      ]}
      model={model}
      models={models}
      defaultLabel={mode === 'codex' ? '自动选择' : mode === 'api' ? '跟随 ' + active : '手动填写'}
      effort={mode === 'codex' ? draft.circuitCodexEffort || 'low' : draft.circuitApiReasoningEffort || 'none'}
      onEngine={choose}
      onModel={value => change(mode === 'agy' ? { circuitAgyModel: value } : mode === 'codex' ? { circuitCodexModel: value }
        : mode === 'api' ? { circuitApiModels: { ...draft.circuitApiModels, [active]: value } }
        : { circuitModel: value }, true)}
      onEffort={value => change(mode === 'codex' ? { circuitCodexEffort: value as CodexReasoningEffort }
        : { circuitApiReasoningEffort: value as ApiReasoningEffort }, true)}
      onRefresh={refresh}
      refreshing={refreshing}
    />
    {refreshError && <div role="status" className="text-obsidian-muted px-1">{refreshError}</div>}
    {custom && <div className="mt-3 grid grid-cols-2 gap-3">
        <label className="col-span-2">接口地址
          <input className={field} value={draft.circuitBaseUrl || ''} autoComplete="off"
            onChange={e => change({ circuitBaseUrl: e.target.value, circuitApiKey: '' })}/>
        </label>
        <label>独立 API Key
          <input className={field} type="password" autoComplete="new-password" value={draft.circuitApiKey || ''}
            placeholder="本机免密服务可留空" onChange={e => change({ circuitApiKey: e.target.value })}/>
        </label>
        <label>视觉模型 ID
          <input className={field} value={draft.circuitModel || ''} placeholder="请填写支持图像输入的模型"
            onChange={e => change({ circuitModel: e.target.value })}/>
        </label>
        <p className="col-span-2 text-obsidian-muted">更换地址或协议会清空密钥。系统加密不可用时，密钥仅本次有效。</p>
    </div>}
    {expanded && <div className="border-t border-obsidian-border mt-3 pt-3 space-y-3">
      <label className="flex items-center gap-2">超时（秒）
        <input className="w-20 rounded-lg bg-obsidian-bg border border-obsidian-border px-2 py-1" type="number" min={15} max={600}
          value={draft.circuitTimeoutSec ?? 150} onChange={e => change({ circuitTimeoutSec: Number(e.target.value) })}
          onBlur={() => change({ circuitTimeoutSec: Math.min(600, Math.max(15, draft.circuitTimeoutSec || 150)) })}/>
        <span className="ml-auto text-obsidian-muted">内置 Analog Canvas · 0.17.119</span>
      </label>
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="px-3 py-2 rounded-lg border border-obsidian-border hover:bg-obsidian-hover" onClick={() => test(false)}>本地绘图自检</button>
      <button type="button" className="px-3 py-2 rounded-lg bg-obsidian-accent/15 text-obsidian-accent" onClick={() => test(true)}>测试视觉识别</button>
      <span className="text-obsidian-muted">仅视觉测试会发送内置样图，可能消耗额度。</span>
    </div>
    {result && <div role="status" className="flex gap-2 break-all">{busy && <Loader2 size={14} className="animate-spin"/>}{result}</div>}
    </div>}
  </fieldset>
}

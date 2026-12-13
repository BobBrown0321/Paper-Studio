import { AgySelect } from './AgySelect'
import { flushNotes } from '../store/useAppStore'
import { CircuitSettings } from './CircuitSettings'
import { ModelSettingsRow, SettingRowCard, API_EFFORT_OPTIONS, CODEX_EFFORT_OPTIONS } from './ModelSettingsRow'
import {
  AntigravityIcon,
  ClaudeIcon,
  CodexIcon,
  DeepSeekIcon,
  GeminiIcon,
  ObsidianIcon,
  OpenAIIcon
} from './BrandIcons'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  BookOpenText,
  Brain,
  CalendarClock,
  Check,
  CheckCircle2,
  CloudSun,
  Cpu,
  Database,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  Fingerprint,
  FolderOpen,
  Github,
  Globe,
  Image as ImageIcon,
  Info,
  Keyboard,
  Languages,
  LayoutGrid,
  Loader2,
  MessageSquareQuote,
  Monitor,
  NotebookPen,
  Palette,
  Plug,
  Plus,
  RefreshCw,
  RotateCcw,
  Scale,
  Search,
  Shield,
  Smile,
  Sparkles,
  Terminal,
  Timer,
  Trash2,
  Upload,
  X
} from 'lucide-react'
import {
  ApiReasoningEffort,
  AppSettings,
  CodexApprovalMode,
  CodexConfigInfo,
  CodexReasoningEffort,
  DataDirInfo,
  DataDirMode,
  PaneShortcuts,
  PaperDataCategory,
  PromptTemplateKey,
  RightTab,
  SettingsConfigSection,
  SettingsImportPreview,
  SettingsTabId,
  VaultDataOverview
} from '@shared/types'
import { DEFAULT_PROMPTS, PROMPT_DEFINITIONS } from '@shared/prompts'
import { useAppStore } from '../store/useAppStore'
import { formatShortcutFromEvent } from '../utils/shortcuts'
import { readAppearance } from '../utils/appearance'
import { AppearancePanel } from './AppearancePanel'
import { BrowserIdentityPanel } from './BrowserIdentityPanel'
import { ToggleSwitch } from './ToggleSwitch'

type SummaryProviderId = 'agy' | 'codex' | 'deepseek' | 'gemini' | 'openai'

const NAV_ITEMS: Array<{ id: SettingsTabId; label: string; icon: React.ReactNode }> = [
  { id: 'appearance', label: '个性化与配色', icon: <Palette size={15} /> },
  { id: 'workspace', label: '工作区与快捷键', icon: <LayoutGrid size={15} /> },
  { id: 'ai', label: 'AI 与 API 配置', icon: <Cpu size={15} /> },
  { id: 'browser', label: '网页身份与指纹', icon: <Fingerprint size={15} /> },
  { id: 'prompts', label: '提示词管理', icon: <MessageSquareQuote size={15} /> },
  { id: 'translate', label: 'PDF 翻译与后端', icon: <Languages size={15} /> },
  { id: 'data', label: '数据与缓存管理', icon: <Database size={15} /> },
  { id: 'backup', label: '导入与导出配置', icon: <Upload size={15} /> },
  { id: 'about', label: '关于', icon: <Info size={15} /> }
]

const DEFAULT_SHORTCUTS: PaneShortcuts = {
  toggleSidebar: 'Ctrl+\\',
  togglePdf: 'Ctrl+1',
  toggleBilingual: 'Ctrl+2',
  toggleAiNotes: 'Ctrl+3'
}

const ALL_RIGHT_TABS: Array<{ id: RightTab; label: string; desc: string; icon: React.ReactNode }> = [
  { id: 'agy', label: 'AGY', desc: '本机 Antigravity CLI', icon: <AntigravityIcon size={14} /> },
  { id: 'codex', label: 'Codex', desc: '本地 Codex CLI', icon: <CodexIcon size={14} /> },
  { id: 'api', label: 'API', desc: '直连混合 API 对话', icon: <Plug size={14} /> },
  { id: 'gemini', label: 'Gemini', desc: '网页版 Gemini', icon: <GeminiIcon size={14} /> },
  { id: 'deepseek', label: 'DeepSeek', desc: '网页版 DeepSeek', icon: <DeepSeekIcon size={14} /> },
  { id: 'claude', label: 'Claude', desc: '网页版 Claude', icon: <ClaudeIcon size={14} /> },
  { id: 'chatgpt', label: 'GPT', desc: '网页版 ChatGPT', icon: <OpenAIIcon size={14} /> },
  { id: 'notes', label: '笔记', desc: 'Obsidian 双链笔记', icon: <ObsidianIcon size={14} /> }
]

const SHORTCUT_FIELDS: Array<{ key: keyof PaneShortcuts; label: string; desc: string }> = [
  { key: 'toggleSidebar', label: '开关左侧文献库', desc: '折叠或展开本地论文目录树' },
  { key: 'togglePdf', label: '开关「原文 PDF」面板', desc: '隐藏或恢复主阅读区' },
  { key: 'toggleBilingual', label: '开关「译文 / 摘要」面板', desc: '一键隐藏或恢复翻译与摘要栏' },
  { key: 'toggleAiNotes', label: '开关「AI / 笔记」面板', desc: '一键隐藏或恢复右侧交互区' }
]

const ZOOM_PRESETS = [0.9, 1.0, 1.1, 1.25, 1.4]

const PRESET_API_MODELS: Record<'deepseek' | 'gemini' | 'openai', string[]> = {
  deepseek: ['deepseek-chat', 'deepseek-reasoner'],
  gemini: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-3-flash-preview'],
  openai: ['gpt-5.4', 'gpt-4.1', 'gpt-4o', 'gpt-4o-mini', 'o3-mini']
}

const CODEX_APPROVAL_OPTIONS: Array<{ value: CodexApprovalMode; label: string }> = [
  { value: 'read-only', label: '只读' },
  { value: 'on-request', label: '询问' },
  { value: 'approve-for-me', label: '自动' },
  { value: 'full-access', label: '放行' }
]

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export const SettingsModal: React.FC = () => {
  const {
    vaultPath,
    settings,
    sidecarHealth,
    uiZoom,
    settingsOpen,
    setSettingsOpen,
    settingsTabRequest,
    clearSettingsTabRequest,
    setUiZoom,
    updateSettings,
    refreshVaultTree,
    refreshTranslationCache,
    restartSidecar,
    refreshSidecarHealth,
    showToast
  } = useAppStore()

  const [activeTab, setActiveTab] = useState<SettingsTabId>('appearance')

  // External deep link: open Settings directly on a specific tab (e.g. "修改提示词" → prompts)
  useEffect(() => {
    if (!settingsOpen || !settingsTabRequest) return
    if (NAV_ITEMS.some((item) => item.id === settingsTabRequest)) {
      setActiveTab(settingsTabRequest)
    }
    clearSettingsTabRequest()
  }, [settingsOpen, settingsTabRequest, clearSettingsTabRequest])

  const [draft, setDraft] = useState<AppSettings>(settings)
  const [, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [recordingKey, setRecordingKey] = useState<keyof PaneShortcuts | null>(null)

  const wasOpenRef = useRef(false)
  const pendingPatchRef = useRef<Partial<AppSettings>>({})
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [codexInfo, setCodexInfo] = useState<CodexConfigInfo | null>(null)
  const [fetchedApiModels, setFetchedApiModels] = useState<Record<string, string[]>>({})
  const [fetchingApiModels, setFetchingApiModels] = useState(false)

  // Settings Config Export & Import state
  const [exportSections, setExportSections] = useState<Record<'appearance' | 'workspace' | 'ai', boolean>>({
    appearance: true,
    workspace: true,
    ai: true
  })
  const [exportIncludeSecrets, setExportIncludeSecrets] = useState(false)
  const [importPreview, setImportPreview] = useState<SettingsImportPreview | null>(null)
  const [keepExistingSecrets, setKeepExistingSecrets] = useState(true)
  const [trustChangedBaseUrls, setTrustChangedBaseUrls] = useState(false)
  const [configBusy, setConfigBusy] = useState(false)
  const [selectedPromptKey, setSelectedPromptKey] = useState<PromptTemplateKey>('paperSummary')

  // <vaultName>_data storage inspection & selective per-paper cleanup state
  const [dataOverview, setDataOverview] = useState<VaultDataOverview | null>(null)
  const [dataLoading, setDataLoading] = useState(false)
  const [dataSearch, setDataSearch] = useState('')
  const [confirmActionKey, setConfirmActionKey] = useState<string | null>(null)
  const [busyActionKey, setBusyActionKey] = useState<string | null>(null)
  const [dataDirInfo, setDataDirInfo] = useState<DataDirInfo | null>(null)
  const [switchingDataDir, setSwitchingDataDir] = useState(false)
  const [clearWebCookies, setClearWebCookies] = useState(true)
  const [clearingWebTarget, setClearingWebTarget] = useState<string | null>(null)

  const refreshDataDirInfo = useCallback(async () => {
    try {
      const info = await window.paperApi.dataDir.getInfo()
      setDataDirInfo(info)
    } catch {
      // ignore
    }
  }, [])

  const handlePickCustomDataDir = async () => {
    setSwitchingDataDir(true)
    try {
      const info = await window.paperApi.dataDir.pickCustom(true)
      if (info) {
        setDataDirInfo(info)
        showToast(
          info.restartRequired
            ? '已迁移配置并设定新数据目录，点击「立即重启生效」切换'
            : '当前已使用该数据目录',
          'success'
        )
      }
    } catch (err) {
      showToast(`设置数据目录失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setSwitchingDataDir(false)
    }
  }

  const handleSetDataDirMode = async (mode: DataDirMode) => {
    setSwitchingDataDir(true)
    try {
      const info = await window.paperApi.dataDir.setMode(mode, true)
      setDataDirInfo(info)
      showToast(
        info.restartRequired
          ? '已迁移配置并切换数据目录，点击「立即重启生效」完成切换'
          : '当前已处于该模式',
        'success'
      )
    } catch (err) {
      showToast(`切换失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setSwitchingDataDir(false)
    }
  }

  const flushPendingSaves = useCallback(async () => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current)
      debounceTimerRef.current = null
    }
    const patch = pendingPatchRef.current
    if (Object.keys(patch).length === 0) return
    pendingPatchRef.current = {}
    setSaveState('saving')
    try {
      await updateSettings(patch, { silent: true })
      setSaveState('saved')
    } catch {
      setSaveState('idle')
    }
  }, [updateSettings])

  const commitImmediate = useCallback(
    (patch: Partial<AppSettings>) => {
      setDraft((prev) => ({
        ...prev,
        ...patch,
        shortcuts: patch.shortcuts ? { ...prev.shortcuts, ...patch.shortcuts } : prev.shortcuts
      }))
      setSaveState('saving')
      const merged = { ...pendingPatchRef.current, ...patch }
      pendingPatchRef.current = {}
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current)
        debounceTimerRef.current = null
      }
      updateSettings(merged, { silent: true })
        .then(() => setSaveState('saved'))
        .catch(() => setSaveState('idle'))
    },
    [updateSettings]
  )

  const commitDebounced = useCallback(
    (patch: Partial<AppSettings>) => {
      setDraft((prev) => ({ ...prev, ...patch }))
      pendingPatchRef.current = { ...pendingPatchRef.current, ...patch }
      setSaveState('saving')
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current)
      debounceTimerRef.current = setTimeout(() => {
        flushPendingSaves()
      }, 380)
    },
    [flushPendingSaves]
  )

  const handleClose = useCallback(async () => {
    await flushPendingSaves()
    setSettingsOpen(false)
  }, [flushPendingSaves, setSettingsOpen])

  const refreshDataOverview = useCallback(async () => {
    if (!vaultPath) {
      setDataOverview(null)
      return
    }
    setDataLoading(true)
    try {
      const ov = await window.paperApi.vault.inspectData(vaultPath)
      setDataOverview(ov)
    } catch {
      // ignore
    } finally {
      setDataLoading(false)
    }
  }, [vaultPath])

  useEffect(() => {
    if (!settingsOpen || activeTab !== 'data') return
    return window.paperApi.vault.onChanged((root) => {
      if (root === vaultPath) void refreshDataOverview()
    })
  }, [settingsOpen, activeTab, refreshDataOverview, vaultPath])

  const handleFetchProviderModels = async (provider: 'deepseek' | 'gemini' | 'openai') => {
    setFetchingApiModels(true)
    try {
      const overrideConfig =
        provider === 'deepseek'
            ? { apiKey: draft.deepseekApiKey, baseUrl: draft.deepseekBaseUrl }
            : provider === 'gemini'
              ? { apiKey: draft.geminiApiKey, baseUrl: draft.geminiBaseUrl }
              : { apiKey: draft.openaiApiKey, baseUrl: draft.openaiBaseUrl }
      const res = await window.paperApi.ai.listModels(provider, overrideConfig)
      if (res.ok && res.models.length > 0) {
        setFetchedApiModels((prev) => ({ ...prev, [provider]: res.models }))
        showToast(
          `成功获取到 ${res.models.length} 个 ${provider.toUpperCase()} 模型`,
          'success'
        )
      } else {
        showToast(res.error || '未能获取到模型列表', 'error')
      }
    } catch (err) {
      showToast(`获取模型失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setFetchingApiModels(false)
    }
  }

  const refreshCodexModels = useCallback(
    async (notify = false) => {
      try {
        const info = await window.paperApi.codex.info()
        setCodexInfo(info)
        if (notify) {
          showToast(`已从 Codex CLI 读取 ${info.models.length} 个模型`, 'success')
        }
      } catch {
        // ignore
      }
    },
    [showToast]
  )

  // Initialize draft ONLY on open transition (false -> true) so live saves NEVER overwrite unsaved inputs!
  useEffect(() => {
    if (settingsOpen && !wasOpenRef.current) {
      wasOpenRef.current = true
      setDraft({
        ...settings,
        uiZoom,
        shortcuts: { ...DEFAULT_SHORTCUTS, ...(settings.shortcuts || {}) }
      })
      setSaveState('idle')
      setRecordingKey(null)
      setConfirmActionKey(null)
      refreshDataOverview()
      refreshDataDirInfo()
      refreshCodexModels(false)
    } else if (!settingsOpen && wasOpenRef.current) {
      wasOpenRef.current = false
    }
  }, [settingsOpen, settings, uiZoom, refreshDataOverview, refreshDataDirInfo, refreshCodexModels])

  useEffect(() => {
    if (!recordingKey) return
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setRecordingKey(null)
        return
      }
      if (e.key === 'Backspace' || e.key === 'Delete') {
        commitImmediate({ shortcuts: { ...draft.shortcuts, [recordingKey]: '' } })
        setRecordingKey(null)
        return
      }
      const combo = formatShortcutFromEvent(e)
      if (!combo) return
      commitImmediate({ shortcuts: { ...draft.shortcuts, [recordingKey]: combo } })
      setRecordingKey(null)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [recordingKey, draft.shortcuts, commitImmediate])

  // Escape key closes modal (when not recording shortcut)
  useEffect(() => {
    if (!settingsOpen || recordingKey) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        handleClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [settingsOpen, recordingKey, handleClose])

  if (!settingsOpen) return null

  const getModelsForSummaryOrMd = (prov: SummaryProviderId, currentVal: string): string[] => {
    if (prov === 'agy') return [currentVal || draft.agyModel || '']
    if (prov === 'codex') {
      const list = (codexInfo?.models || []).map((m) => m.slug)
      const merged = list.length > 0 ? [...list] : ['gpt-5.4', 'gpt-5.3-codex', 'o3']
      if (currentVal && !merged.includes(currentVal)) merged.unshift(currentVal)
      return merged
    }
    const base = fetchedApiModels[prov]?.length ? fetchedApiModels[prov] : PRESET_API_MODELS[prov]
    const merged = [...(base || [])]
    if (currentVal && !merged.includes(currentVal)) merged.unshift(currentVal)
    return merged
  }

  const handleClearPaperCategory = async (
    paperStem: string,
    category: PaperDataCategory,
    needConfirm: boolean
  ) => {
    if (!vaultPath) return
    const key = `paper:${paperStem}:${category}`
    if (needConfirm && confirmActionKey !== key) {
      setConfirmActionKey(key)
      return
    }
    setConfirmActionKey(null)
    setBusyActionKey(key)
    try {
      const res = await window.paperApi.vault.clearPaperData(vaultPath, paperStem, category)
      await refreshDataOverview()
      await refreshVaultTree()
      await refreshTranslationCache()
      showToast(
        `已移至回收站（${res.removedCount} 项，释放 ${formatBytes(res.freedBytes)}）`,
        'success'
      )
    } catch (err) {
      showToast(`清除失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setBusyActionKey(null)
    }
  }

  const handleBatchClearCategory = async (category: 'pdfTrans' | 'mdTrans' | 'assets', label: string) => {
    if (!vaultPath) return
    const key = `batch:${category}`
    if (confirmActionKey !== key) {
      setConfirmActionKey(key)
      return
    }
    setConfirmActionKey(null)
    setBusyActionKey(key)
    try {
      const res = await window.paperApi.vault.clearAllDataByCategory(vaultPath, category)
      await refreshDataOverview()
      await refreshVaultTree()
      await refreshTranslationCache()
      showToast(
        `已批量清除全部${label}（${res.removedCount} 项，释放 ${formatBytes(res.freedBytes)}，已移至回收站）`,
        'success'
      )
    } catch (err) {
      showToast(`批量清除失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setBusyActionKey(null)
    }
  }

  const activeNavMeta = NAV_ITEMS.find((n) => n.id === activeTab) || NAV_ITEMS[0]
  const codexModelList = getModelsForSummaryOrMd('codex', draft.codexModel || codexInfo?.defaultModel || '')
  const mdEffectiveProvider: SummaryProviderId = draft.mdTranslationProvider && draft.mdTranslationProvider !== 'api'
    ? draft.mdTranslationProvider : draft.activeProvider || 'deepseek'
  const summaryProv = draft.summaryProvider || 'codex'
  const defaultModel = (provider: SummaryProviderId) =>
    provider === 'codex' ? draft.codexModel || codexInfo?.defaultModel || '' :
    provider === 'agy' ? draft.agyModel || '' : draft[provider === 'deepseek' ? 'deepseekModel' : provider === 'gemini' ? 'geminiModel' : 'openaiModel']
  const paperProviders = [
    { value: 'codex', label: 'Codex CLI' }, { value: 'agy', label: 'AGY CLI' },
    { value: 'deepseek', label: 'DeepSeek' }, { value: 'gemini', label: 'Gemini' }, { value: 'openai', label: 'OpenAI' }
  ] satisfies Array<{ value: SummaryProviderId; label: string }>
  const refreshPaperModels = (provider: SummaryProviderId) => {
    if (provider === 'codex') return refreshCodexModels(true)
    if (provider !== 'agy') return handleFetchProviderModels(provider)
  }
  const mdModel = draft.mdTranslationModel || defaultModel(mdEffectiveProvider)
  const summaryModel = draft.summaryModel || defaultModel(summaryProv)

  return (
    <div
      onClick={handleClose}
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-2 lg:p-4 animate-backdrop-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[1120px] h-[84vh] max-h-[760px] rounded-2xl bg-obsidian-bg border border-obsidian-border shadow-2xl overflow-hidden flex text-sm text-obsidian-text animate-modal-in"
      >
        {/* Left Navigation Sidebar (Fluent / macOS System Settings Rail) */}
        <aside className="w-[176px] lg:w-[212px] shrink-0 overflow-y-auto bg-obsidian-secondary/85 border-r border-obsidian-border p-2 lg:p-3.5 flex flex-col justify-between select-none">
          <div className="space-y-1">
            <div className="px-2.5 pt-1 pb-3 text-[11px] font-semibold uppercase tracking-wider text-obsidian-muted">
              PaperStudio 设置
            </div>
            {NAV_ITEMS.map((item) => {
              const active = item.id === activeTab
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-[13px] transition text-left ${
                    active
                      ? 'bg-obsidian-accent/12 border border-obsidian-accent/70 text-obsidian-accent font-semibold shadow-sm'
                      : 'border border-transparent text-obsidian-text/85 hover:bg-obsidian-hover hover:text-obsidian-text'
                  }`}
                >
                  <span className={active ? 'text-obsidian-accent' : 'text-obsidian-muted'}>
                    {item.icon}
                  </span>
                  <span className="truncate">{item.label}</span>
                </button>
              )
            })}
          </div>
        </aside>

        {/* Right Content Canvas */}
        <div className="flex-1 min-w-0 flex flex-col bg-obsidian-bg">
          {/* Top Header */}
          <div className="px-3 lg:px-6 py-4 flex items-center justify-between gap-4 shrink-0 border-b border-obsidian-border/60">
            <h2 className="text-[20px] font-bold tracking-tight text-obsidian-text">
              {activeNavMeta.label}
            </h2>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={handleClose}
                title="关闭设置 (Esc)"
                className="p-1.5 rounded-xl hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text transition"
              >
                <X size={18} />
              </button>
            </div>
          </div>

          {/* Scrollable Settings Body */}
          <div className="flex-1 overflow-y-auto px-3 lg:px-6 py-5 space-y-5">
            {/* ==================== TAB 1: APPEARANCE ==================== */}
            {activeTab === 'appearance' && (
              <>
                <AppearancePanel
                  appearance={readAppearance(draft)}
                  onChange={(appearance) => commitImmediate({ appearance })}
                />

                {/* UI Zoom Card */}
                <div className="space-y-2">
                  <div className="text-xs font-medium text-obsidian-muted px-1">界面比例与显示</div>
                  <SettingRowCard
                    icon={<Monitor size={15} />}
                    title="全局界面缩放比例"
                    desc="随时也可按 Ctrl + / Ctrl - / Ctrl 0 快速调整"
                    right={
                      <div className="flex items-center gap-2">
                        <div className="flex items-center gap-1 p-0.5 rounded-xl bg-obsidian-bg border border-obsidian-border">
                          {ZOOM_PRESETS.map((z) => (
                            <button
                              key={z}
                              type="button"
                              onClick={() => {
                                setUiZoom(z)
                                setDraft((d) => ({ ...d, uiZoom: z }))
                              }}
                              className={`px-2 py-1 rounded-lg text-[11px] font-mono transition ${
                                Math.abs(uiZoom - z) < 0.02
                                  ? 'bg-obsidian-accent text-white font-semibold'
                                  : 'text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-hover'
                              }`}
                            >
                              {Math.round(z * 100)}%
                            </button>
                          ))}
                        </div>
                      </div>
                    }
                  />
                  <div className="px-4 py-3 rounded-2xl bg-obsidian-secondary border border-obsidian-border flex items-center gap-4">
                    <span className="text-xs text-obsidian-muted shrink-0">精细缩放</span>
                    <input
                      type="range"
                      min={0.8}
                      max={1.5}
                      step={0.05}
                      value={uiZoom}
                      onChange={(e) => {
                        const next = Number(e.target.value)
                        setUiZoom(next)
                        setDraft((d) => ({ ...d, uiZoom: next }))
                      }}
                      className="flex-1 accent-obsidian-accent cursor-pointer"
                    />
                    <span className="font-mono text-xs font-semibold text-obsidian-accent w-12 text-right">
                      {Math.round(uiZoom * 100)}%
                    </span>
                  </div>
                </div>
              </>
            )}

            {/* ==================== TAB 2: WORKSPACE & SHORTCUTS ==================== */}
            {activeTab === 'workspace' && (
              <>
                <div className="space-y-2">
                  <div className="text-xs font-medium text-obsidian-muted px-1">主工作区窗口排布模式</div>
                  <SettingRowCard
                    icon={<LayoutGrid size={15} />}
                    title="三窗口分栏排布"
                    desc="切换并排三栏（1 | 2 | 3）或左 1 右 2 上下分栏（左原文 / 右上译文 / 右下 AI·笔记）"
                    right={
                      <div className="flex items-center p-0.5 rounded-xl bg-obsidian-bg border border-obsidian-border">
                        <button
                          type="button"
                          onClick={() => commitImmediate({ layoutPreset: 'wide-3pane' })}
                          className={`px-3 py-1 rounded-lg text-xs transition ${
                            draft.layoutPreset !== 'l-split'
                              ? 'bg-obsidian-accent text-white font-medium'
                              : 'text-obsidian-muted hover:text-obsidian-text'
                          }`}
                        >
                          1 | 2 | 3 并排
                        </button>
                        <button
                          type="button"
                          onClick={() => commitImmediate({ layoutPreset: 'l-split' })}
                          className={`px-3 py-1 rounded-lg text-xs transition ${
                            draft.layoutPreset === 'l-split'
                              ? 'bg-obsidian-accent text-white font-medium'
                              : 'text-obsidian-muted hover:text-obsidian-text'
                          }`}
                        >
                          左1 · 右上2 / 右下3
                        </button>
                      </div>
                    }
                  />
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-medium text-obsidian-muted px-1">
                    右侧 AI / 笔记标签页自定义（保留你常用的模块）
                  </div>
                  <div className="p-4 rounded-2xl bg-obsidian-secondary border border-obsidian-border shadow-sm grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                    {ALL_RIGHT_TABS.map((t) => {
                      const enabledList =
                        draft.enabledRightTabs && draft.enabledRightTabs.length > 0
                          ? draft.enabledRightTabs
                          : ALL_RIGHT_TABS.map((x) => x.id)
                      const isOn = enabledList.includes(t.id)
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => {
                            let next: RightTab[]
                            if (isOn) {
                              if (enabledList.length <= 1) return
                              next = enabledList.filter((x) => x !== t.id)
                            } else {
                              next = ALL_RIGHT_TABS.map((x) => x.id).filter(
                                (id) => enabledList.includes(id) || id === t.id
                              )
                            }
                            commitImmediate({ enabledRightTabs: next })
                          }}
                          className={`flex flex-col items-start gap-1 p-3 rounded-xl border text-left transition ${
                            isOn
                              ? 'bg-obsidian-accent/12 border-obsidian-accent text-obsidian-text shadow-sm'
                              : 'bg-obsidian-bg border-obsidian-border text-obsidian-muted opacity-65 hover:opacity-100'
                          }`}
                        >
                          <div className="w-full flex items-center justify-between gap-1">
                            <span className="flex items-center gap-1.5 min-w-0">
                              <span className={`shrink-0 ${isOn ? 'text-obsidian-accent' : ''}`}>
                                {t.icon}
                              </span>
                              <span className="text-xs font-semibold truncate">{t.label}</span>
                            </span>
                            {isOn && <Check size={13} className="text-obsidian-accent shrink-0" />}
                          </div>
                          <span className="text-[10.5px] text-obsidian-muted truncate w-full">{t.desc}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Edge Gemini External Bridge Settings */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-xs font-medium text-obsidian-muted">
                      Edge Gemini 外部桥接设置（使用本机原生 Microsoft Edge，零内嵌风控）
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await window.paperApi.edgeBridge.openGemini(
                          draft.geminiEdgeAppWindow !== false,
                          true
                        )
                        showToast(
                          res.ok ? (res.launched ? '已打开 Edge Gemini 窗口' : '已聚焦 Edge Gemini 窗口') : res.reason || '打开失败',
                          res.ok ? 'success' : 'error'
                        )
                      }}
                      className="px-2.5 py-1 rounded-lg bg-obsidian-accent hover:bg-obsidian-accentHover text-[11px] text-white font-medium"
                    >
                      打开 / 聚焦 Edge
                    </button>
                  </div>
                  <div className="rounded-2xl bg-obsidian-secondary border border-obsidian-border shadow-sm divide-y divide-obsidian-border/60 overflow-hidden">
                    {(
                      [
                        {
                          key: 'geminiEdgeBridge',
                          label: '启用 Edge Gemini 外部桥接',
                          desc: '启用后（也可通过顶栏星星图标一键切换），划词、截图、发 PDF 与发笔记直传本机 Edge Gemini，不影响右侧第 3 栏使用其他 API / CLI',
                          checked: Boolean(draft.geminiEdgeBridge)
                        },
                        {
                          key: 'geminiEdgeAutoLaunch',
                          label: '未打开时自动拉起 Edge 窗口',
                          desc: '启用桥接或发消息时，若未检测到 Edge 窗口则在记忆位置自动打开',
                          checked: draft.geminiEdgeAutoLaunch !== false,
                          disabled: !draft.geminiEdgeBridge
                        },
                        {
                          key: 'geminiEdgeAutoPaste',
                          label: '切窗后自动发送系统 Ctrl+V 粘贴',
                          desc: '自动将文本、截图或真实 PDF 文件贴入 Edge Gemini 输入框',
                          checked: draft.geminiEdgeAutoPaste !== false,
                          disabled: !draft.geminiEdgeBridge
                        },
                        {
                          key: 'geminiEdgeAutoSend',
                          label: '粘贴文字后自动按 Enter 发送',
                          desc: '仅对带文字提问生效，纯截图与 PDF 附件仍保留给你补充提问',
                          checked: Boolean(draft.geminiEdgeAutoSend),
                          disabled: !draft.geminiEdgeBridge
                        },
                        {
                          key: 'geminiEdgeAppWindow',
                          label: '使用无地址栏精简窗口 (--app)',
                          desc: '隐藏 Edge 地址栏与标签页，更像原生侧边分屏面板',
                          checked: draft.geminiEdgeAppWindow !== false,
                          disabled: !draft.geminiEdgeBridge
                        }
                      ] as const
                    ).map((item) => (
                      <div
                        key={item.key}
                        onClick={() => {
                          if ('disabled' in item && item.disabled) return
                          commitImmediate({ [item.key]: !item.checked })
                        }}
                        className={`px-4 py-2.5 flex items-center justify-between gap-3 transition select-none ${
                          'disabled' in item && item.disabled
                            ? 'opacity-45 cursor-not-allowed'
                            : 'cursor-pointer hover:bg-obsidian-hover/50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-medium text-obsidian-text">{item.label}</div>
                          <div className="text-[11px] text-obsidian-muted mt-0.5">{item.desc}</div>
                        </div>
                        <div
                          className={`w-9 h-5 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                            item.checked ? 'bg-obsidian-accent justify-end' : 'bg-obsidian-border justify-start'
                          }`}
                        >
                          <span className="w-4 h-4 rounded-full bg-white shadow-sm block" />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-xs font-medium text-obsidian-muted">
                      各界面开关全局快捷键（点击右侧按键后按下组合键录制）
                    </span>
                    <button
                      type="button"
                      onClick={() => commitImmediate({ shortcuts: { ...DEFAULT_SHORTCUTS } })}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-obsidian-border bg-obsidian-secondary hover:bg-obsidian-hover text-[11px] text-obsidian-muted hover:text-obsidian-text"
                    >
                      <RotateCcw size={11} />
                      <span>恢复默认</span>
                    </button>
                  </div>

                  <div className="space-y-2">
                    {SHORTCUT_FIELDS.map(({ key, label, desc }) => {
                      const isRec = recordingKey === key
                      const val = draft.shortcuts?.[key] || ''
                      return (
                        <SettingRowCard
                          key={key}
                          icon={<Keyboard size={15} />}
                          title={label}
                          desc={desc}
                          right={
                            <>
                              <button
                                type="button"
                                onClick={() => setRecordingKey(isRec ? null : key)}
                                className={`min-w-[122px] px-3 py-1.5 rounded-xl border font-mono text-xs text-center transition ${
                                  isRec
                                    ? 'bg-obsidian-accent text-white border-obsidian-accent animate-pulse'
                                    : 'bg-obsidian-bg border-obsidian-border text-obsidian-text hover:border-obsidian-accent'
                                }`}
                              >
                                {isRec ? '按下组合键...' : val || '未绑定'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  commitImmediate({ shortcuts: { ...draft.shortcuts, [key]: '' } })
                                }
                                className="px-2.5 py-1.5 rounded-xl border border-obsidian-border bg-obsidian-bg hover:bg-obsidian-hover text-xs text-obsidian-muted hover:text-obsidian-text"
                              >
                                清除
                              </button>
                            </>
                          }
                        />
                      )
                    })}
                  </div>
                </div>
              </>
            )}

            {/* ==================== TAB 3: AI & MODEL CONFIG ==================== */}
            {activeTab === 'ai' && (
              <>
                {/* Hybrid API Provider Credentials */}
                <div className="space-y-2.5">
                  <div className="text-xs font-medium text-obsidian-muted px-1">
                    划词秒译、问答与结构化笔记（其他功能可独立选择引擎）
                  </div>
                  <div className="p-4 rounded-2xl bg-obsidian-secondary border border-obsidian-border shadow-sm space-y-3.5">
                    <div className="grid grid-cols-4 gap-2 p-1 rounded-xl bg-obsidian-bg border border-obsidian-border">
                      {(['deepseek', 'gemini', 'openai', 'agy'] as const).map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => commitImmediate(p === 'agy' ? { generalEngine: 'agy' } : { generalEngine: 'api', activeProvider: p })}
                          className={`py-2 rounded-lg text-xs font-medium transition ${
                            (draft.generalEngine === 'agy' ? 'agy' : draft.activeProvider) === p
                              ? 'bg-obsidian-accent text-white shadow-sm'
                              : 'text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-hover'
                          }`}
                        >
                          {p === 'deepseek' ? 'DeepSeek API' : p === 'gemini' ? 'Gemini API' : p === 'agy' ? 'AGY CLI' : 'OpenAI 兼容'}
                        </button>
                      ))}
                    </div>

                    {draft.generalEngine === 'agy' && <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-obsidian-muted">使用本机 Antigravity CLI 登录，默认模型与 AGY 侧栏同步</span>
                      <AgySelect label="通用" value={draft.agyModel} onChange={agyModel => commitImmediate({ agyModel })}/>
                    </div>}
                    {draft.generalEngine !== 'agy' && draft.activeProvider === 'deepseek' && (
                      <div className="space-y-2.5 text-xs">
                        <label className="block">
                          <span className="text-obsidian-muted">DeepSeek API Key</span>
                          <input
                            type="password"
                            value={draft.deepseekApiKey}
                            onChange={(e) => commitDebounced({ deepseekApiKey: e.target.value })}
                            placeholder="sk-..."
                            className="mt-1 w-full px-3 py-2 rounded-xl bg-obsidian-bg border border-obsidian-border text-obsidian-text outline-none focus:border-obsidian-accent"
                          />
                        </label>
                        <div className="grid grid-cols-2 gap-2.5">
                          <label className="block">
                            <span className="text-obsidian-muted">Base URL</span>
                            <input
                              value={draft.deepseekBaseUrl}
                              onChange={(e) => commitDebounced({ deepseekBaseUrl: e.target.value })}
                              className="mt-1 w-full px-3 py-2 rounded-xl bg-obsidian-bg border border-obsidian-border text-obsidian-text outline-none focus:border-obsidian-accent"
                            />
                          </label>
                          <label className="block">
                            <span className="flex items-center justify-between text-obsidian-muted">
                              <span>默认模型</span>
                              <button
                                type="button"
                                disabled={fetchingApiModels}
                                onClick={() => handleFetchProviderModels('deepseek')}
                                className="text-[11px] text-obsidian-accent hover:underline flex items-center gap-1 disabled:opacity-40"
                              >
                                <RefreshCw size={10} className={fetchingApiModels ? 'animate-spin' : ''} />
                                <span>拉取模型</span>
                              </button>
                            </span>
                            <input
                              value={draft.deepseekModel}
                              onChange={(e) => commitDebounced({ deepseekModel: e.target.value })}
                              className="mt-1 w-full px-3 py-2 rounded-xl bg-obsidian-bg border border-obsidian-border text-obsidian-text outline-none focus:border-obsidian-accent font-mono"
                            />
                          </label>
                        </div>
                        {fetchedApiModels.deepseek && fetchedApiModels.deepseek.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {fetchedApiModels.deepseek.map((m) => (
                              <button
                                key={m}
                                type="button"
                                onClick={() => commitImmediate({ deepseekModel: m })}
                                className={`px-2 py-0.5 rounded-lg border font-mono text-[11px] transition ${
                                  draft.deepseekModel === m
                                    ? 'bg-obsidian-accent text-white border-obsidian-accent'
                                    : 'bg-obsidian-bg border-obsidian-border text-obsidian-text hover:border-obsidian-accent'
                                }`}
                              >
                                {m}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {draft.generalEngine !== 'agy' && draft.activeProvider === 'gemini' && (
                      <div className="space-y-2.5 text-xs">
                        <label className="block">
                          <span className="text-obsidian-muted">Gemini API Key（Google AI Studio）</span>
                          <input
                            type="password"
                            value={draft.geminiApiKey}
                            onChange={(e) => commitDebounced({ geminiApiKey: e.target.value })}
                            placeholder="AIza..."
                            className="mt-1 w-full px-3 py-2 rounded-xl bg-obsidian-bg border border-obsidian-border text-obsidian-text outline-none focus:border-obsidian-accent"
                          />
                        </label>
                        <div className="grid grid-cols-2 gap-2.5">
                          <label className="block">
                            <span className="text-obsidian-muted">Base URL</span>
                            <input
                              value={draft.geminiBaseUrl}
                              onChange={(e) => commitDebounced({ geminiBaseUrl: e.target.value })}
                              className="mt-1 w-full px-3 py-2 rounded-xl bg-obsidian-bg border border-obsidian-border text-obsidian-text outline-none focus:border-obsidian-accent"
                            />
                          </label>
                          <label className="block">
                            <span className="flex items-center justify-between text-obsidian-muted">
                              <span>默认模型（多模态）</span>
                              <button
                                type="button"
                                disabled={fetchingApiModels}
                                onClick={() => handleFetchProviderModels('gemini')}
                                className="text-[11px] text-obsidian-accent hover:underline flex items-center gap-1 disabled:opacity-40"
                              >
                                <RefreshCw size={10} className={fetchingApiModels ? 'animate-spin' : ''} />
                                <span>拉取模型</span>
                              </button>
                            </span>
                            <input
                              value={draft.geminiModel}
                              onChange={(e) => commitDebounced({ geminiModel: e.target.value })}
                              className="mt-1 w-full px-3 py-2 rounded-xl bg-obsidian-bg border border-obsidian-border text-obsidian-text outline-none focus:border-obsidian-accent font-mono"
                            />
                          </label>
                        </div>
                        {fetchedApiModels.gemini && fetchedApiModels.gemini.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1 max-h-24 overflow-y-auto">
                            {fetchedApiModels.gemini.map((m) => (
                              <button
                                key={m}
                                type="button"
                                onClick={() => commitImmediate({ geminiModel: m })}
                                className={`px-2 py-0.5 rounded-lg border font-mono text-[11px] transition ${
                                  draft.geminiModel === m
                                    ? 'bg-obsidian-accent text-white border-obsidian-accent'
                                    : 'bg-obsidian-bg border-obsidian-border text-obsidian-text hover:border-obsidian-accent'
                                }`}
                              >
                                {m}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {draft.generalEngine !== 'agy' && draft.activeProvider === 'openai' && (
                      <div className="space-y-2.5 text-xs">
                        <label className="block">
                          <span className="text-obsidian-muted">OpenAI / 兼容中转 API Key</span>
                          <input
                            type="password"
                            value={draft.openaiApiKey}
                            onChange={(e) => commitDebounced({ openaiApiKey: e.target.value })}
                            placeholder="sk-..."
                            className="mt-1 w-full px-3 py-2 rounded-xl bg-obsidian-bg border border-obsidian-border text-obsidian-text outline-none focus:border-obsidian-accent"
                          />
                        </label>
                        <div className="grid grid-cols-2 gap-2.5">
                          <label className="block">
                            <span className="text-obsidian-muted">Base URL</span>
                            <input
                              value={draft.openaiBaseUrl}
                              onChange={(e) => commitDebounced({ openaiBaseUrl: e.target.value })}
                              className="mt-1 w-full px-3 py-2 rounded-xl bg-obsidian-bg border border-obsidian-border text-obsidian-text outline-none focus:border-obsidian-accent"
                            />
                          </label>
                          <label className="block">
                            <span className="flex items-center justify-between text-obsidian-muted">
                              <span>默认模型</span>
                              <button
                                type="button"
                                disabled={fetchingApiModels}
                                onClick={() => handleFetchProviderModels('openai')}
                                className="text-[11px] text-obsidian-accent hover:underline flex items-center gap-1 disabled:opacity-40"
                              >
                                <RefreshCw size={10} className={fetchingApiModels ? 'animate-spin' : ''} />
                                <span>拉取模型</span>
                              </button>
                            </span>
                            <input
                              value={draft.openaiModel}
                              onChange={(e) => commitDebounced({ openaiModel: e.target.value })}
                              className="mt-1 w-full px-3 py-2 rounded-xl bg-obsidian-bg border border-obsidian-border text-obsidian-text outline-none focus:border-obsidian-accent font-mono"
                            />
                          </label>
                        </div>
                        {fetchedApiModels.openai && fetchedApiModels.openai.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1 max-h-24 overflow-y-auto">
                            {fetchedApiModels.openai.map((m) => (
                              <button
                                key={m}
                                type="button"
                                onClick={() => commitImmediate({ openaiModel: m })}
                                className={`px-2 py-0.5 rounded-lg border font-mono text-[11px] transition ${
                                  draft.openaiModel === m
                                    ? 'bg-obsidian-accent text-white border-obsidian-accent'
                                    : 'bg-obsidian-bg border-obsidian-border text-obsidian-text hover:border-obsidian-accent'
                                }`}
                              >
                                {m}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <SettingRowCard
                    icon={<Brain size={15} />}
                    title="API 对话默认思考强度"
                    desc="持久化保存，重启后不再恢复默认"
                    right={
                      <div className="flex items-center p-0.5 rounded-xl bg-obsidian-bg border border-obsidian-border">
                        {API_EFFORT_OPTIONS.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => commitImmediate({ apiReasoningEffort: opt.value })}
                            className={`px-2.5 py-1 rounded-lg text-xs transition ${
                              (draft.apiReasoningEffort || 'medium') === opt.value
                                ? 'bg-obsidian-accent text-white font-medium'
                                : 'text-obsidian-muted hover:text-obsidian-text'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    }
                  />
                </div>

                {/* Local Codex CLI Default Settings */}
                <div className="space-y-2">
                  <div className="text-xs font-medium text-obsidian-muted px-1">
                    本地 Codex CLI 对话默认配置（持久化写入本地配置）
                  </div>
                  <SettingRowCard
                    icon={<Terminal size={15} />}
                    title="Codex 默认模型"
                    desc={
                      codexInfo?.available
                        ? `已检测到本地 CLI：${codexInfo.binaryPath}`
                        : '本机未安装 Codex CLI（如需使用请自行运行 npm i -g @openai/codex 并登录，或改用 DeepSeek / Gemini / OpenAI API）'
                    }
                    right={
                      <div className="flex items-center gap-1.5">
                        <select
                          value={draft.codexModel || codexInfo?.defaultModel || codexModelList[0] || ''}
                          onChange={(e) => commitImmediate({ codexModel: e.target.value })}
                          className="px-2.5 py-1.5 rounded-xl bg-obsidian-bg border border-obsidian-border text-xs font-mono text-obsidian-text outline-none cursor-pointer"
                        >
                          {codexModelList.map((m) => (
                            <option key={m} value={m} className="bg-obsidian-secondary">
                              {m}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => refreshCodexModels(true)}
                          title="刷新 Codex 本地模型列表"
                          className="p-1.5 rounded-xl border border-obsidian-border bg-obsidian-bg hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-accent"
                        >
                          <RefreshCw size={12} />
                        </button>
                      </div>
                    }
                  />
                  <SettingRowCard
                    icon={<Brain size={15} />}
                    title="Codex 对话思考强度与权限"
                    desc="控制推理深度与工作区命令/写入权限策略"
                    right={
                      <div className="flex items-center gap-2">
                        <select
                          value={draft.codexEffort || 'high'}
                          onChange={(e) =>
                            commitImmediate({ codexEffort: e.target.value as CodexReasoningEffort })
                          }
                          className="px-2.5 py-1.5 rounded-xl bg-obsidian-bg border border-obsidian-border text-xs text-obsidian-text outline-none cursor-pointer"
                        >
                          {CODEX_EFFORT_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value} className="bg-obsidian-secondary">
                              思考：{opt.label}
                            </option>
                          ))}
                        </select>
                        <div className="flex items-center gap-1 px-2 py-1 rounded-xl bg-obsidian-bg border border-obsidian-border">
                          <Shield size={12} className="text-obsidian-accent" />
                          <select
                            value={draft.codexApprovalMode || 'read-only'}
                            onChange={(e) =>
                              commitImmediate({
                                codexApprovalMode: e.target.value as CodexApprovalMode
                              })
                            }
                            className="bg-obsidian-bg text-xs text-obsidian-text outline-none cursor-pointer"
                          >
                            {CODEX_APPROVAL_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value} className="bg-obsidian-secondary">
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    }
                  />
                </div>

                {/* Feature Section 2: Paper Summary */}
                <div className="space-y-2">
                  <div className="text-xs font-medium text-obsidian-muted px-1">
                    功能区 · 论文结构化摘要
                  </div>
                  <ModelSettingsRow<SummaryProviderId>
                    icon={<BookOpenText size={15} />}
                    label="摘要"
                    desc="提炼技术分类、精读导览、前人工作、不足、创新点与指标"
                    engine={summaryProv}
                    engines={paperProviders}
                    model={summaryModel}
                    models={getModelsForSummaryOrMd(summaryProv, summaryModel)}
                    effort={summaryProv === 'codex' ? draft.summaryCodexEffort || 'medium' : draft.summaryApiReasoningEffort || 'medium'}
                    onEngine={prov => commitImmediate({ summaryProvider: prov, summaryModel: defaultModel(prov) })}
                    onModel={summaryModel => commitImmediate({ summaryModel })}
                    onEffort={value => commitImmediate(summaryProv === 'codex'
                      ? { summaryCodexEffort: value as CodexReasoningEffort }
                      : { summaryApiReasoningEffort: value as ApiReasoningEffort })}
                    onRefresh={() => refreshPaperModels(summaryProv)}
                    refreshing={fetchingApiModels}
                  />
                </div>

                <CircuitSettings
                  draft={draft} codexInfo={codexInfo}
                  save={commitDebounced} commit={commitImmediate} flush={flushPendingSaves}
                  refreshCodex={() => refreshCodexModels(true)}
                  refreshApi={() => handleFetchProviderModels(draft.activeProvider)}
                  apiModels={getModelsForSummaryOrMd(draft.activeProvider, draft.circuitApiModels?.[draft.activeProvider] || '')}
                />

                {/* Feature Section 3: MD Full-Paper Translation */}
                <div className="space-y-2">
                  <div className="text-xs font-medium text-obsidian-muted px-1">
                    功能区 · MD 全文流畅译文
                  </div>
                  <ModelSettingsRow<SummaryProviderId>
                    icon={<FileText size={15} />}
                    label="MD 译文"
                    desc="脱离双栏排版生成单栏 Markdown 全文翻译"
                    engine={mdEffectiveProvider}
                    engines={paperProviders}
                    model={mdModel}
                    models={getModelsForSummaryOrMd(mdEffectiveProvider, mdModel)}
                    effort={mdEffectiveProvider === 'codex' ? draft.codexTranslateEffort || 'low' : draft.mdApiReasoningEffort || 'none'}
                    onEngine={prov => commitImmediate({ mdTranslationProvider: prov, mdTranslationModel: defaultModel(prov) })}
                    onModel={mdTranslationModel => commitImmediate({ mdTranslationModel })}
                    onEffort={value => commitImmediate(mdEffectiveProvider === 'codex'
                      ? { codexTranslateEffort: value as CodexReasoningEffort }
                      : { mdApiReasoningEffort: value as ApiReasoningEffort })}
                    onRefresh={() => refreshPaperModels(mdEffectiveProvider)}
                    refreshing={fetchingApiModels}
                  />
                </div>

                {/* Selection-to-AI Custom Prompt Template */}
                <div className="space-y-2">
                  <div className="text-xs font-medium text-obsidian-muted px-1">划选原文发给 AI 的自定义文案</div>
                  <div className="p-4 rounded-2xl bg-obsidian-secondary border border-obsidian-border shadow-sm space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-medium text-obsidian-text">
                        <MessageSquareQuote size={14} className="text-obsidian-accent" />
                        <span>划词提问模板（框选截图保持纯净不加模板）</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        {[
                          { label: '仅纯原文', tpl: '{{text}}' },
                          {
                            label: '翻译+解析',
                            tpl: '论文《{{title}}》第 {{page}} 页选段：\n\n"{{text}}"\n\n请用中文精准翻译并深入解析这段内容的核心含义。'
                          },
                          {
                            label: '公式推导',
                            tpl: '请详细解释以下选段中的核心逻辑与数学公式推导（第 {{page}} 页）：\n\n{{text}}'
                          }
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => commitImmediate({ selectionAskTemplate: preset.tpl })}
                            className="px-2 py-0.5 rounded-lg bg-obsidian-bg hover:bg-obsidian-hover border border-obsidian-border text-[11px] text-obsidian-muted hover:text-obsidian-text"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <textarea
                      rows={3}
                      value={draft.selectionAskTemplate ?? ''}
                      onChange={(e) => commitDebounced({ selectionAskTemplate: e.target.value })}
                      placeholder="可用变量：{{text}} 原文内容、{{title}} 论文名、{{page}} 页码（留空则直接发送纯原文）"
                      className="w-full px-3 py-2 rounded-xl bg-obsidian-bg border border-obsidian-border text-xs text-obsidian-text outline-none focus:border-obsidian-accent resize-y font-mono"
                    />
                  </div>
                </div>
              </>
            )}

            {/* ==================== TAB 4: TRANSLATION & SUMMARY ENGINES ==================== */}
            {activeTab === 'translate' && (
              <>
                {/* 4.0 Local Python Sidecar Engine Health Card (moved cleanly out of TopBar!) */}
                <div className="space-y-2">
                  <div className="text-xs font-medium text-obsidian-muted px-1">
                    本地解析与翻译后端引擎（PyMuPDF + pdf2zh）
                  </div>
                  <SettingRowCard
                    icon={
                      <span
                        className={`w-2.5 h-2.5 rounded-full ${
                          sidecarHealth.ok
                            ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.55)]'
                            : 'bg-amber-500 animate-pulse'
                        }`}
                      />
                    }
                    title={sidecarHealth.ok ? 'Python Sidecar 运行正常' : 'Python Sidecar 未连接'}
                    desc={
                      sidecarHealth.ok
                        ? `端口 127.0.0.1:${sidecarHealth.port} · ${sidecarHealth.pymupdf || 'PyMuPDF 就绪'} · pdf2zh ${sidecarHealth.pdf2zh_available ? '可用' : '未检测到'}`
                        : sidecarHealth.error || '点击右侧按钮尝试启动或重启本地后端引擎'
                    }
                    right={
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => refreshSidecarHealth()}
                          className="px-2.5 py-1.5 rounded-xl border border-obsidian-border bg-obsidian-bg hover:bg-obsidian-hover text-xs text-obsidian-muted hover:text-obsidian-text"
                        >
                          检测
                        </button>
                        <button
                          type="button"
                          onClick={() => restartSidecar()}
                          className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-obsidian-accent hover:bg-obsidian-accentHover text-white text-xs font-medium"
                        >
                          <RefreshCw size={12} />
                          <span>{sidecarHealth.ok ? '重启引擎' : '启动引擎'}</span>
                        </button>
                      </div>
                    }
                  />
                </div>

                {/* Unified API/Model Link Card (Summary & MD models now live in AI & API Config tab) */}
                <div className="space-y-2">
                  <div className="text-xs font-medium text-obsidian-muted px-1">
                    摘要与 MD 译文 API / 模型配置
                  </div>
                  <SettingRowCard
                    icon={<Cpu size={15} />}
                    title="已统一收纳至「AI 与 API 配置」"
                    desc={`当前摘要：${summaryProv} (${summaryModel || '默认'}) · MD 译文：${mdEffectiveProvider} (${mdModel || '默认'})`}
                    right={
                      <button
                        type="button"
                        onClick={() => setActiveTab('ai')}
                        className="px-3 py-1.5 rounded-xl bg-obsidian-accent hover:bg-obsidian-accentHover text-white text-xs font-medium transition"
                      >
                        前往配置
                      </button>
                    }
                  />
                </div>

                {/* 4.3 PDF Layout-Preserving Translation */}
                <div className="space-y-2">
                  <div className="text-xs font-medium text-obsidian-muted px-1">PDF 原排版对照译文</div>
                  <SettingRowCard
                    icon={<Languages size={15} />}
                    title="译文窗口显示模式"
                    desc="推荐纯中文译文与左侧英文 PDF 并排对照"
                    right={
                      <div className="flex items-center p-0.5 rounded-xl bg-obsidian-bg border border-obsidian-border">
                        <button
                          type="button"
                          onClick={() => commitImmediate({ bilingualMode: 'mono' })}
                          className={`px-3 py-1 rounded-lg text-xs transition ${
                            (draft.bilingualMode || 'mono') === 'mono'
                              ? 'bg-obsidian-accent text-white font-medium'
                              : 'text-obsidian-muted hover:text-obsidian-text'
                          }`}
                        >
                          纯中文译文
                        </button>
                        <button
                          type="button"
                          onClick={() => commitImmediate({ bilingualMode: 'dual' })}
                          className={`px-3 py-1 rounded-lg text-xs transition ${
                            draft.bilingualMode === 'dual'
                              ? 'bg-obsidian-accent text-white font-medium'
                              : 'text-obsidian-muted hover:text-obsidian-text'
                          }`}
                        >
                          双语交错
                        </button>
                      </div>
                    }
                  />
                  <SettingRowCard
                    icon={<Sparkles size={15} />}
                    title="PDF 原排版翻译引擎与服务"
                    desc="pdf2zh 保真公式与双栏排版；也可切换快速覆写或本机 CLI"
                    right={
                      <div className="flex flex-wrap justify-end items-center gap-2">
                        <select
                          value={draft.translationEngine}
                          onChange={(e) =>
                            commitImmediate({
                              translationEngine: e.target.value as 'pdf2zh' | 'llm-overlay' | 'codex-overlay' | 'agy-overlay'
                            })
                          }
                          className="px-2.5 py-1.5 rounded-xl bg-obsidian-bg border border-obsidian-border text-xs text-obsidian-text outline-none cursor-pointer"
                        >
                          <option value="pdf2zh" className="bg-obsidian-secondary">pdf2zh（原版保真）</option>
                          <option value="llm-overlay" className="bg-obsidian-secondary">快速 LLM 覆写</option>
                          <option value="codex-overlay" className="bg-obsidian-secondary">本地 Codex CLI</option>
                          <option value="agy-overlay" className="bg-obsidian-secondary">AGY CLI 覆写</option>
                        </select>
                        {draft.translationEngine === 'agy-overlay' && <AgySelect label="PDF 译文"
                          value={draft.agyOverlayModel || draft.agyModel}
                          onChange={agyOverlayModel => commitImmediate({ agyOverlayModel })}/>}
                        {draft.translationEngine === 'pdf2zh' && <select
                          value={draft.pdf2zhService}
                          onChange={(e) => commitImmediate({ pdf2zhService: e.target.value })}
                          className="px-2.5 py-1.5 rounded-xl bg-obsidian-bg border border-obsidian-border text-xs text-obsidian-text outline-none cursor-pointer"
                        >
                          <option value="bing" className="bg-obsidian-secondary">Bing（免费）</option>
                          <option value="google" className="bg-obsidian-secondary">Google（免费）</option>
                          <option value="deepseek" className="bg-obsidian-secondary">DeepSeek</option>
                          <option value="gemini" className="bg-obsidian-secondary">Gemini</option>
                          <option value="openai" className="bg-obsidian-secondary">OpenAI 兼容</option>
                        </select>}
                      </div>
                    }
                  />
                  <SettingRowCard
                    icon={<Globe size={15} />}
                    title="启用 HuggingFace 国内镜像"
                    desc="通过 hf-mirror.com 加速首次下载 pdf2zh 版面识别模型"
                    right={
                      <ToggleSwitch
                        checked={draft.hfMirror}
                        onChange={(v) => commitImmediate({ hfMirror: v })}
                      />
                    }
                  />
                </div>
              </>
            )}

            {/* ==================== TAB: WEB BROWSER IDENTITY ==================== */}
{activeTab === 'browser' && <BrowserIdentityPanel />}

            {/* ==================== TAB 6: DATA & STORAGE MANAGEMENT ==================== */}
            {activeTab === 'data' && (
              <div className="space-y-3">
                {/* Web AI Cache & Session Reset Card */}
                <div className="p-4 rounded-2xl bg-obsidian-secondary border border-obsidian-border shadow-sm space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="w-8 h-8 rounded-xl bg-obsidian-tertiary border border-obsidian-border/80 flex items-center justify-center text-obsidian-accent shrink-0">
                        <Globe size={15} />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-obsidian-text">网页 AI 缓存与会话清理</div>
                        <div className="text-[11px] text-obsidian-muted mt-0.5">
                          当 Gemini / DeepSeek / Claude / GPT 网页出现风控、白屏或登录态异常时，可单独清除对应网页缓存（即时生效，无需重启软件）
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={clearingWebTarget !== null}
                      onClick={async () => {
                        setClearingWebTarget('all')
                        try {
                          await window.paperApi.webview.clearCache('all', clearWebCookies)
                          showToast(
                            clearWebCookies
                              ? '已清空全部网页 AI 缓存与登录态，切回网页重新登录即可'
                              : '已清空全部网页 AI 静态缓存（保留登录态）',
                            'success'
                          )
                        } catch (err) {
                          showToast(`清理失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
                        } finally {
                          setClearingWebTarget(null)
                        }
                      }}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 text-[11px] text-rose-500 font-medium disabled:opacity-50"
                    >
                      <Trash2 size={12} />
                      <span>清空全部网页缓存</span>
                    </button>
                  </div>

                  <label className="flex items-center gap-2 text-[11px] text-obsidian-muted cursor-pointer">
                    <input
                      type="checkbox"
                      checked={clearWebCookies}
                      onChange={(e) => setClearWebCookies(e.target.checked)}
                      className="accent-obsidian-accent"
                    />
                    <span>同时清除 Cookie 与登录态（网页遇到风控或异常拒答时建议勾选）</span>
                  </label>

                  <div className="flex flex-wrap items-center gap-2">
                    {(
                      [
                        { id: 'gemini', label: '清理 Gemini 缓存' },
                        { id: 'deepseek', label: '清理 DeepSeek 缓存' },
                        { id: 'claude', label: '清理 Claude 缓存' },
                        { id: 'chatgpt', label: '清理 GPT 缓存' }
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        disabled={clearingWebTarget !== null}
                        onClick={async () => {
                          setClearingWebTarget(item.id)
                          try {
                            await window.paperApi.webview.clearCache(item.id, clearWebCookies)
                            showToast(
                              clearWebCookies
                                ? `已重置 ${item.id.toUpperCase()} 网页缓存与登录态`
                                : `已清理 ${item.id.toUpperCase()} 网页静态缓存`,
                              'success'
                            )
                          } catch (err) {
                            showToast(`清理失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
                          } finally {
                            setClearingWebTarget(null)
                          }
                        }}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-obsidian-border bg-obsidian-bg hover:bg-obsidian-hover text-[11px] text-obsidian-text disabled:opacity-50 transition"
                      >
                        {clearingWebTarget === item.id ? (
                          <Loader2 size={11} className="animate-spin text-obsidian-accent" />
                        ) : (
                          <Trash2 size={11} className="text-obsidian-muted" />
                        )}
                        <span>{item.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Default App Data Directory (Portable U-Disk / Custom / System AppData) */}
                <div className="p-4 rounded-2xl bg-obsidian-secondary border border-obsidian-border shadow-sm space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="w-8 h-8 rounded-xl bg-obsidian-tertiary border border-obsidian-border/80 flex items-center justify-center text-obsidian-accent shrink-0">
                        <Database size={15} />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-obsidian-text flex items-center gap-2">
                          <span>软件默认数据目录</span>
                          {dataDirInfo && (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                                dataDirInfo.mode === 'portable'
                                  ? 'bg-emerald-500/15 text-emerald-500'
                                  : dataDirInfo.mode === 'custom'
                                    ? 'bg-obsidian-accent/15 text-obsidian-accent'
                                    : 'bg-obsidian-tertiary text-obsidian-muted'
                              }`}
                            >
                              {dataDirInfo.mode === 'portable'
                                ? '便携模式 · 不占 C 盘 AppData'
                                : dataDirInfo.mode === 'custom'
                                  ? '自定义目录'
                                  : '系统 AppData'}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-obsidian-muted mt-0.5">
                          存放设置、API Key、网页 AI 登录态、阅读记忆与 pdf2zh 模型缓存（非系统模式下不在 C 盘留痕迹）
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void window.paperApi.dataDir.openFolder()}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-obsidian-border bg-obsidian-bg hover:bg-obsidian-hover text-[11px] text-obsidian-muted hover:text-obsidian-text"
                    >
                      <FolderOpen size={12} />
                      <span>打开当前目录</span>
                    </button>
                  </div>

                  {dataDirInfo && (
                    <>
                      <div
                        className="px-3 py-2 rounded-xl bg-obsidian-bg border border-obsidian-border font-mono text-[11px] text-obsidian-text break-all select-all"
                        title={dataDirInfo.activePath}
                      >
                        {dataDirInfo.activePath}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={switchingDataDir}
                          onClick={() => void handlePickCustomDataDir()}
                          className="px-3 py-1.5 rounded-xl bg-obsidian-accent hover:bg-obsidian-accentHover text-white text-[11px] font-medium disabled:opacity-50"
                        >
                          选择自定义目录...
                        </button>
                        <button
                          type="button"
                          disabled={switchingDataDir}
                          onClick={() => void handleSetDataDirMode('portable')}
                          title={dataDirInfo.portablePath}
                          className={`px-3 py-1.5 rounded-xl border text-[11px] transition disabled:opacity-50 ${
                            (dataDirInfo.pendingMode || dataDirInfo.mode) === 'portable'
                              ? 'border-obsidian-accent bg-obsidian-accent/12 text-obsidian-accent font-medium'
                              : 'border-obsidian-border bg-obsidian-bg hover:bg-obsidian-hover text-obsidian-text'
                          }`}
                        >
                          程序目录 user-data（便携）
                        </button>
                        <button
                          type="button"
                          disabled={switchingDataDir}
                          onClick={() => void handleSetDataDirMode('system')}
                          title={dataDirInfo.systemPath}
                          className={`px-3 py-1.5 rounded-xl border text-[11px] transition disabled:opacity-50 ${
                            (dataDirInfo.pendingMode || dataDirInfo.mode) === 'system'
                              ? 'border-obsidian-accent bg-obsidian-accent/12 text-obsidian-accent font-medium'
                              : 'border-obsidian-border bg-obsidian-bg hover:bg-obsidian-hover text-obsidian-text'
                          }`}
                        >
                          系统默认 AppData
                        </button>
                      </div>

                      {dataDirInfo.restartRequired && dataDirInfo.pendingPath && (
                        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border border-amber-500/40 bg-amber-500/10">
                          <div className="min-w-0 text-[11px] text-amber-700 dark:text-amber-300">
                            重启后将切换到：<span className="font-mono break-all">{dataDirInfo.pendingPath}</span>
                          </div>
                          <button
                            type="button"
                            onClick={async () => { if (await flushNotes()) await window.paperApi.dataDir.relaunch() }}
                            className="shrink-0 px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-medium"
                          >
                            立即重启生效
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>

                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-medium text-obsidian-muted">
                    统一归档于 {'<大目录>_data/<论文名>/'} · 所有删除均安全移至系统回收站
                  </span>
                  <div className="flex items-center gap-1.5">
                    {dataOverview?.exists && (
                      <button
                        type="button"
                        onClick={() => window.paperApi.vault.openInExplorer(dataOverview.dataRoot)}
                        className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-obsidian-border bg-obsidian-secondary hover:bg-obsidian-hover text-[11px] text-obsidian-muted hover:text-obsidian-text"
                      >
                        <FolderOpen size={12} />
                        <span>打开目录</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={refreshDataOverview}
                      disabled={!vaultPath || dataLoading}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-obsidian-border bg-obsidian-secondary hover:bg-obsidian-hover text-[11px] text-obsidian-muted hover:text-obsidian-text disabled:opacity-40"
                    >
                      <RefreshCw size={12} className={dataLoading ? 'animate-spin' : ''} />
                      <span>刷新</span>
                    </button>
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-obsidian-secondary border border-obsidian-border shadow-sm space-y-3 text-xs">
                  {!vaultPath ? (
                    <div className="py-6 text-center text-obsidian-muted">
                      请先在左侧文献库打开一个本地论文目录
                    </div>
                  ) : dataLoading && !dataOverview ? (
                    <div className="py-6 flex items-center justify-center gap-2 text-obsidian-muted">
                      <Loader2 size={14} className="animate-spin text-obsidian-accent" />
                      <span>正在统计数据占用...</span>
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-obsidian-border">
                        <div className="min-w-0">
                          <div className="text-obsidian-text font-semibold flex items-center gap-2">
                            <span>总占用：{formatBytes(dataOverview?.totalBytes || 0)}</span>
                            <span className="text-[11px] font-normal text-obsidian-muted">
                              （共 {dataOverview?.papers.length || 0} 篇论文数据）
                            </span>
                          </div>
                          {dataOverview?.dataRoot && (
                            <div className="text-[10.5px] font-mono text-obsidian-muted truncate mt-0.5">
                              {dataOverview.dataRoot}
                            </div>
                          )}
                        </div>

                        {dataOverview && dataOverview.totalBytes > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {(
                              [
                                { cat: 'pdfTrans', label: 'PDF 译文' },
                                { cat: 'mdTrans', label: 'MD 译文与摘要' },
                                { cat: 'assets', label: '截图资源' }
                              ] as const
                            ).map(({ cat, label }) => {
                              const key = `batch:${cat}`
                              const isConfirming = confirmActionKey === key
                              const isBusy = busyActionKey === key
                              return (
                                <button
                                  key={cat}
                                  type="button"
                                  disabled={Boolean(busyActionKey)}
                                  onClick={() => handleBatchClearCategory(cat, label)}
                                  className={`px-2.5 py-1 rounded-lg border text-[11px] transition disabled:opacity-40 ${
                                    isConfirming
                                      ? 'bg-rose-600 border-rose-500 text-white font-medium'
                                      : 'bg-obsidian-bg border-obsidian-border text-obsidian-muted hover:text-rose-400 hover:border-rose-500/40'
                                  }`}
                                >
                                  {isBusy
                                    ? '清理中...'
                                    : isConfirming
                                      ? `确认清空全部${label}？`
                                      : `清空全部${label}`}
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </div>

                      {!dataOverview || dataOverview.papers.length === 0 ? (
                        <div className="py-6 text-center text-obsidian-muted">
                          当前数据目录为空（翻译、摘要、笔记或框选截图后会自动归档到此目录）
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-obsidian-bg border border-obsidian-border">
                            <Search size={13} className="text-obsidian-muted shrink-0" />
                            <input
                              value={dataSearch}
                              onChange={(e) => setDataSearch(e.target.value)}
                              placeholder="按论文名称筛选..."
                              className="w-full bg-transparent text-xs text-obsidian-text outline-none placeholder:text-obsidian-muted"
                            />
                          </div>

                          <div className="max-h-[46vh] overflow-y-auto space-y-2 pr-1">
                            {dataOverview.papers
                              .filter((p) =>
                                !dataSearch.trim()
                                  ? true
                                  : p.paperStem.toLowerCase().includes(dataSearch.trim().toLowerCase())
                              )
                              .map((p) => {
                                const clearAllKey = `paper:${p.paperStem}:all`
                                const confirmingAll = confirmActionKey === clearAllKey
                                return (
                                  <div
                                    key={p.paperStem}
                                    className="p-3 rounded-xl bg-obsidian-bg border border-obsidian-border space-y-2"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <div className="min-w-0 flex items-center gap-2">
                                        <span className="font-medium text-obsidian-text truncate" title={p.paperStem}>
                                          {p.paperStem}
                                        </span>
                                        <span className="text-[10.5px] font-mono text-obsidian-muted shrink-0">
                                          {formatBytes(p.totalBytes)}
                                        </span>
                                      </div>
                                      <div className="flex items-center gap-1 shrink-0">
                                        <button
                                          type="button"
                                          onClick={() => window.paperApi.vault.openInExplorer(p.dirPath)}
                                          title="打开该论文数据目录"
                                          className="p-1 rounded-lg hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text"
                                        >
                                          <FolderOpen size={13} />
                                        </button>
                                        <button
                                          type="button"
                                          disabled={Boolean(busyActionKey)}
                                          onClick={() => handleClearPaperCategory(p.paperStem, 'all', true)}
                                          className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] transition ${
                                            confirmingAll
                                              ? 'bg-rose-600 text-white font-medium'
                                              : 'bg-rose-500/10 hover:bg-rose-500/20 text-rose-400'
                                          }`}
                                        >
                                          <Trash2 size={11} />
                                          <span>{confirmingAll ? '确认清空全部？' : '清空该论文'}</span>
                                        </button>
                                      </div>
                                    </div>

                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {p.pdfTrans.count > 0 && (
                                        <button
                                          type="button"
                                          disabled={Boolean(busyActionKey)}
                                          onClick={() => handleClearPaperCategory(p.paperStem, 'pdfTrans', false)}
                                          title="点击将此论文的 pdf2zh 译文移至回收站"
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-obsidian-secondary border border-obsidian-border hover:border-rose-500/50 hover:text-rose-400 text-[11px] text-obsidian-text transition"
                                        >
                                          <Languages size={11} className="text-emerald-400" />
                                          <span>PDF 译文 · {formatBytes(p.pdfTrans.bytes)}</span>
                                          <X size={11} className="opacity-65" />
                                        </button>
                                      )}
                                      {p.mdTrans.count > 0 && (
                                        <button
                                          type="button"
                                          disabled={Boolean(busyActionKey)}
                                          onClick={() => handleClearPaperCategory(p.paperStem, 'mdTrans', false)}
                                          title="点击将此论文的 MD 译文与摘要移至回收站"
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-obsidian-secondary border border-obsidian-border hover:border-rose-500/50 hover:text-rose-400 text-[11px] text-obsidian-text transition"
                                        >
                                          <FileText size={11} className="text-sky-400" />
                                          <span>MD 译文/摘要 · {formatBytes(p.mdTrans.bytes)}</span>
                                          <X size={11} className="opacity-65" />
                                        </button>
                                      )}
                                      {p.notes.count > 0 && (() => {
                                        const nKey = `paper:${p.paperStem}:notes`
                                        const confirmingNote = confirmActionKey === nKey
                                        return (
                                          <button
                                            type="button"
                                            disabled={Boolean(busyActionKey)}
                                            onClick={() => handleClearPaperCategory(p.paperStem, 'notes', true)}
                                            title="点击删除此论文的笔记文件（二次确认，移至回收站）"
                                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] transition ${
                                              confirmingNote
                                                ? 'bg-rose-600 border-rose-500 text-white font-medium'
                                                : 'bg-obsidian-secondary border-obsidian-border hover:border-rose-500/50 hover:text-rose-400 text-obsidian-text'
                                            }`}
                                          >
                                            <NotebookPen
                                              size={11}
                                              className={confirmingNote ? 'text-white' : 'text-obsidian-accent'}
                                            />
                                            <span>
                                              {confirmingNote
                                                ? '确认删笔记？'
                                                : `笔记 (${p.notes.count}) · ${formatBytes(p.notes.bytes)}`}
                                            </span>
                                            <X size={11} className="opacity-65" />
                                          </button>
                                        )
                                      })()}
                                      {p.workspace.count > 0 && (
                                        <button
                                          type="button"
                                          onClick={() => handleClearPaperCategory(p.paperStem, 'workspace', false)}
                                          disabled={busyActionKey !== null}
                                          title="将此论文保存的窗口选项移至回收站"
                                          className="inline-flex items-center gap-1 rounded-md border border-obsidian-border px-1.5 py-0.5 text-[10px] text-obsidian-muted hover:text-rose-400 disabled:opacity-50"
                                        >
                                          <LayoutGrid size={10} />
                                          窗口选项 · {formatBytes(p.workspace.bytes)}
                                          <X size={10} />
                                        </button>
                                      )}
                                      {p.metadata.count > 0 && (
                                        <button
                                          type="button"
                                          onClick={() => handleClearPaperCategory(p.paperStem, 'metadata', false)}
                                          disabled={busyActionKey !== null}
                                          title="将提取的论文详情移至回收站"
                                          className="inline-flex items-center gap-1 rounded-md border border-obsidian-border px-1.5 py-0.5 text-[10px] text-obsidian-muted hover:text-rose-400 disabled:opacity-50"
                                        >
                                          <FileText size={10} />
                                          详情 ({p.metadata.count}) · {formatBytes(p.metadata.bytes)}
                                          <X size={10} />
                                        </button>
                                      )}
                                      {p.assets.count > 0 && (
                                        <button
                                          type="button"
                                          disabled={Boolean(busyActionKey)}
                                          onClick={() => handleClearPaperCategory(p.paperStem, 'assets', false)}
                                          title="点击将此论文的截图资源移至回收站"
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-obsidian-secondary border border-obsidian-border hover:border-rose-500/50 hover:text-rose-400 text-[11px] text-obsidian-text transition"
                                        >
                                          <ImageIcon size={11} className="text-amber-400" />
                                          <span>截图 ({p.assets.count}) · {formatBytes(p.assets.bytes)}</span>
                                          <X size={11} className="opacity-65" />
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                )
                              })}
                          </div>
                        </>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}

            {/* ==================== TAB 7: CONFIG IMPORT / EXPORT ==================== */}
            {activeTab === 'backup' && (() => {
              const SECTION_META: Array<{
                id: 'appearance' | 'workspace' | 'ai'
                label: string
                desc: string
              }> = [
                {
                  id: 'appearance',
                  label: '外观与主题配色',
                  desc: '亮/暗色模式、对比度、自定义背景/前景/强调色与界面缩放比例'
                },
                {
                  id: 'workspace',
                  label: '工作区、快捷键与翻译偏好',
                  desc: '窗口排布预设、面板快捷键、右侧 AI 标签页、划词提问模板与 pdf2zh 设置'
                },
                {
                  id: 'ai',
                  label: 'AI 模型与思考强度',
                  desc: '各功能区服务商/模型/思考强度、中转接口地址（不含密钥）'
                }
              ]

              const selectedSections: SettingsConfigSection[] = [
                ...(exportSections.appearance ? (['appearance'] as SettingsConfigSection[]) : []),
                ...(exportSections.workspace ? (['workspace'] as SettingsConfigSection[]) : []),
                ...(exportSections.ai ? (['ai'] as SettingsConfigSection[]) : [])
              ]

              const sectionBadgeLabel = (sec: SettingsConfigSection) => {
                if (sec === 'appearance') return '外观与配色'
                if (sec === 'workspace') return '工作区与快捷键'
                if (sec === 'ai') return 'AI / 模型'
                return 'API 密钥'
              }

              const handleExportConfig = async () => {
                if (selectedSections.length === 0 && !exportIncludeSecrets) {
                  showToast('请至少勾选一项要导出的配置模块', 'error')
                  return
                }
                setConfigBusy(true)
                try {
                  await flushPendingSaves()
                  const res = await window.paperApi.settings.exportConfig({
                    sections: selectedSections,
                    includeSecrets: exportIncludeSecrets
                  })
                  if (res) {
                    showToast(
                      `已导出配置（${res.keyCount} 项${res.includesSecrets ? '，含 API 密钥' : '，已脱敏不含密钥'}）`,
                      'success'
                    )
                  }
                } catch (err) {
                  showToast(`导出配置失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
                } finally {
                  setConfigBusy(false)
                }
              }

              const handlePickImportConfig = async () => {
                setConfigBusy(true)
                try {
                  const preview = await window.paperApi.settings.pickImportConfig()
                  if (preview) {
                    setTrustChangedBaseUrls(false)
                    setImportPreview(preview)
                  }
                } catch (err) {
                  const msg = err instanceof Error ? err.message : String(err)
                  showToast(
                    `读取配置失败: ${msg.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '')}`,
                    'error'
                  )
                } finally {
                  setConfigBusy(false)
                }
              }

              const handleApplyImportConfig = async () => {
                if (!importPreview) return
                setConfigBusy(true)
                try {
                  await flushPendingSaves()
                  const saved = await window.paperApi.settings.applyImportedConfig(
                    importPreview.settings,
                    keepExistingSecrets,
                    trustChangedBaseUrls
                  )
                  setDraft(saved)
                  await updateSettings(saved, { silent: true })
                  if (typeof saved.uiZoom === 'number' && Number.isFinite(saved.uiZoom)) {
                    setUiZoom(saved.uiZoom)
                  }
                  const clearedUrls =
                    !trustChangedBaseUrls && (importPreview.changedBaseUrls?.length || 0) > 0
                  setImportPreview(null)
                  setTrustChangedBaseUrls(false)
                  showToast(
                    clearedUrls
                      ? `已应用 ${importPreview.keyCount} 项配置（已安全清空变更接口的原密钥）`
                      : `已成功导入并应用 ${importPreview.keyCount} 项配置`,
                    'success'
                  )
                } catch (err) {
                  showToast(`应用配置失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
                } finally {
                  setConfigBusy(false)
                }
              }

              return (
                <div className="space-y-4">
                  {/* Export Section */}
                  <section className="rounded-2xl border border-obsidian-border bg-obsidian-secondary p-4 space-y-3 shadow-sm">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-xl bg-obsidian-accent/15 border border-obsidian-accent/35 flex items-center justify-center text-obsidian-accent shrink-0">
                          <Download size={15} />
                        </div>
                        <div>
                          <div className="text-sm font-semibold text-obsidian-text">导出当前配置 (.json)</div>
                          <div className="text-[11px] text-obsidian-muted">
                            一键打包你的配色、布局、快捷键与模型偏好，方便备份、分享给他人或迁移到新电脑
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2">
                      {SECTION_META.map((item) => (
                        <label
                          key={item.id}
                          className="flex items-start gap-2.5 px-3 py-2.5 rounded-xl bg-obsidian-bg border border-obsidian-border hover:border-obsidian-accent/40 cursor-pointer transition"
                        >
                          <input
                            type="checkbox"
                            checked={exportSections[item.id]}
                            onChange={(e) =>
                              setExportSections((prev) => ({ ...prev, [item.id]: e.target.checked }))
                            }
                            className="mt-0.5 accent-obsidian-accent"
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-obsidian-text">{item.label}</div>
                            <div className="text-[11px] text-obsidian-muted mt-0.5">{item.desc}</div>
                          </div>
                        </label>
                      ))}

                      <label className="flex items-start gap-2.5 px-3 py-2.5 rounded-xl bg-amber-500/5 border border-amber-500/30 cursor-pointer transition">
                        <input
                          type="checkbox"
                          checked={exportIncludeSecrets}
                          onChange={(e) => setExportIncludeSecrets(e.target.checked)}
                          className="mt-0.5 accent-amber-500"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-obsidian-text flex items-center gap-1.5 flex-wrap">
                            <span>同时导出 API 密钥（DeepSeek / Gemini / OpenAI / 电路图专用接口）</span>
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 text-[10px]">
                              默认关闭
                            </span>
                          </div>
                          <div className="text-[11px] text-obsidian-muted mt-0.5">
                            若准备分享配置给他人，请勿勾选；仅在本人跨设备迁移时勾选并妥善保管文件
                          </div>
                        </div>
                      </label>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] text-obsidian-muted">
                        自动排除本机文献库路径与窗口坐标，换电脑导入不会错位
                      </span>
                      <button
                        type="button"
                        disabled={configBusy}
                        onClick={() => void handleExportConfig()}
                        className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-obsidian-accent hover:bg-obsidian-accentHover text-white text-xs font-medium disabled:opacity-50 shrink-0"
                      >
                        {configBusy ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                        <span>导出配置 (.json)</span>
                      </button>
                    </div>
                  </section>

                  {/* Import Section */}
                  <section className="rounded-2xl border border-obsidian-border bg-obsidian-secondary p-4 space-y-3 shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-xl bg-obsidian-tertiary border border-obsidian-border flex items-center justify-center text-obsidian-accent shrink-0">
                          <Upload size={15} />
                        </div>
                        <div>
                          <div className="text-sm font-semibold text-obsidian-text">从文件导入配置 (.json)</div>
                          <div className="text-[11px] text-obsidian-muted">
                            支持导入 PaperStudio 导出的配置文件或原始 <span className="font-mono">paper-studio-settings.json</span>，应用前先预览核对
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={configBusy}
                        onClick={() => void handlePickImportConfig()}
                        className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-obsidian-border bg-obsidian-bg hover:bg-obsidian-hover text-xs font-medium text-obsidian-text disabled:opacity-50 shrink-0"
                      >
                        <FolderOpen size={13} />
                        <span>选择配置文件...</span>
                      </button>
                    </div>

                    {importPreview && (
                      <div className="p-3.5 rounded-xl bg-obsidian-bg border border-obsidian-accent/45 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-xs font-medium text-obsidian-text min-w-0">
                            <CheckCircle2 size={14} className="text-emerald-500 shrink-0" />
                            <span className="truncate">{importPreview.fileName}</span>
                            <span className="px-1.5 py-0.5 rounded bg-obsidian-secondary border border-obsidian-border text-[10px] text-obsidian-muted shrink-0">
                              {importPreview.keyCount} 项配置
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setImportPreview(null)}
                            className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted"
                          >
                            <X size={13} />
                          </button>
                        </div>

                        {importPreview.exportedAt && (
                          <div className="text-[11px] text-obsidian-muted">
                            导出时间：{new Date(importPreview.exportedAt).toLocaleString()}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-1.5">
                          {importPreview.sections.map((sec) => (
                            <span
                              key={sec}
                              className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                                sec === 'secrets'
                                  ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                                  : 'bg-obsidian-accent/15 text-obsidian-accent'
                              }`}
                            >
                              {sectionBadgeLabel(sec)}
                            </span>
                          ))}
                        </div>

                        {importPreview.changedBaseUrls && importPreview.changedBaseUrls.length > 0 && (
                          <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/35 space-y-1.5 text-[11px]">
                            <div className="font-medium text-rose-500 flex items-center gap-1.5">
                              <Shield size={13} />
                              <span>安全提醒：检测到 API 接口地址变更（防止密钥流向未知服务器）</span>
                            </div>
                            <div className="space-y-0.5 text-obsidian-muted font-mono text-[10px]">
                              {importPreview.changedBaseUrls.map((ch) => (
                                <div key={ch.provider} className="truncate">
                                  {ch.label}: {ch.from} → {ch.to}
                                </div>
                              ))}
                            </div>
                            <label className="flex items-start gap-2 text-obsidian-text cursor-pointer pt-0.5">
                              <input
                                type="checkbox"
                                checked={trustChangedBaseUrls}
                                onChange={(e) => setTrustChangedBaseUrls(e.target.checked)}
                                className="mt-0.5 accent-rose-500"
                              />
                              <span>
                                我确认信任上述新接口地址，允许保留本机原有 API 密钥（默认不勾选：将自动清空变更接口的旧密钥）
                              </span>
                            </label>
                          </div>
                        )}

                        <label className="flex items-center gap-2 text-[11px] text-obsidian-muted cursor-pointer">
                          <input
                            type="checkbox"
                            checked={keepExistingSecrets}
                            onChange={(e) => setKeepExistingSecrets(e.target.checked)}
                            className="accent-obsidian-accent"
                          />
                          <span>当导入文件未包含 API 密钥且接口地址未变时，保留本机已填写的密钥（推荐）</span>
                        </label>

                        <div className="flex justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setImportPreview(null)}
                            className="px-3 py-1.5 rounded-xl border border-obsidian-border bg-obsidian-secondary text-xs text-obsidian-text hover:bg-obsidian-hover"
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            disabled={configBusy}
                            onClick={() => void handleApplyImportConfig()}
                            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-obsidian-accent hover:bg-obsidian-accentHover text-white text-xs font-medium disabled:opacity-50"
                          >
                            {configBusy ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                            <span>确认应用配置</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </section>

                  <div className="px-3 py-2.5 rounded-xl bg-obsidian-secondary/60 border border-obsidian-border text-[11px] text-obsidian-muted flex items-center gap-2">
                    <Shield size={14} className="text-emerald-500 shrink-0" />
                    <span>
                      导入前会执行严格字段白名单校验（仅允许已知设置项，不执行任何脚本或修改本地路径）；本机 API 密钥已使用 Windows 系统级加密存储（DPAPI），变更服务地址时默认自动清空旧密钥以防泄露。
                    </span>
                  </div>
                </div>
              )
            })()}

            {/* ==================== TAB 8: PROMPTS MANAGEMENT ==================== */}
            {activeTab === 'prompts' && (() => {
              const currentDef =
                PROMPT_DEFINITIONS.find((d) => d.key === selectedPromptKey) || PROMPT_DEFINITIONS[0]

              const getPromptValue = (key: PromptTemplateKey): string => {
                if (key === 'selectionAsk') {
                  return draft.customPrompts?.selectionAsk ?? draft.selectionAskTemplate ?? DEFAULT_PROMPTS.selectionAsk
                }
                const custom = draft.customPrompts?.[key]
                return custom !== undefined ? custom : DEFAULT_PROMPTS[key]
              }

              const isModified = (key: PromptTemplateKey): boolean => {
                return getPromptValue(key).trim() !== DEFAULT_PROMPTS[key].trim()
              }

              const handlePromptChange = (key: PromptTemplateKey, nextVal: string) => {
                const nextCustom = { ...(draft.customPrompts || {}), [key]: nextVal }
                if (key === 'selectionAsk') {
                  commitDebounced({ selectionAskTemplate: nextVal, customPrompts: nextCustom })
                } else {
                  commitDebounced({ customPrompts: nextCustom })
                }
              }

              const handleResetPrompt = (key: PromptTemplateKey) => {
                const nextCustom = { ...(draft.customPrompts || {}) }
                delete nextCustom[key]
                if (key === 'selectionAsk') {
                  commitImmediate({ selectionAskTemplate: DEFAULT_PROMPTS.selectionAsk, customPrompts: nextCustom })
                } else {
                  commitImmediate({ customPrompts: nextCustom })
                }
                showToast(`已将「${currentDef.title}」恢复为默认提示词`, 'info')
              }

              const handleResetAllPrompts = () => {
                commitImmediate({
                  selectionAskTemplate: DEFAULT_PROMPTS.selectionAsk,
                  customPrompts: {}
                })
                showToast('已将全部提示词恢复为默认模板', 'info')
              }

              const curVal = getPromptValue(currentDef.key)
              const curModified = isModified(currentDef.key)

              return (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <div>
                      <div className="text-sm font-semibold text-obsidian-text">全局提示词工坊</div>
                      <div className="text-[11px] text-obsidian-muted">
                        集中查看与实时修改软件内全部 AI 提示词（自动保存生效，随时可一键还原默认模板）
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleResetAllPrompts}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-obsidian-border bg-obsidian-secondary hover:bg-obsidian-hover text-[11px] text-obsidian-muted hover:text-obsidian-text"
                    >
                      <RotateCcw size={12} />
                      <span>全部恢复默认</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-[210px_1fr] gap-3">
                    {/* Left Prompt List */}
                    <div className="space-y-1.5">
                      {PROMPT_DEFINITIONS.map((def) => {
                        const active = def.key === currentDef.key
                        const mod = isModified(def.key)
                        return (
                          <button
                            key={def.key}
                            type="button"
                            onClick={() => setSelectedPromptKey(def.key)}
                            className={`w-full text-left px-3 py-2 rounded-xl border transition ${
                              active
                                ? 'border-obsidian-accent bg-obsidian-accent/12 text-obsidian-text'
                                : 'border-obsidian-border bg-obsidian-secondary hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-xs font-medium truncate">{def.title}</span>
                              {mod && (
                                <span className="px-1.5 py-0.5 rounded bg-obsidian-accent/20 text-obsidian-accent text-[9px] shrink-0">
                                  已改
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-obsidian-muted mt-0.5">{def.category}</div>
                          </button>
                        )
                      })}
                    </div>

                    {/* Right Live Prompt Editor */}
                    <div className="rounded-2xl border border-obsidian-border bg-obsidian-secondary p-4 flex flex-col gap-2.5 shadow-sm">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-obsidian-text flex items-center gap-2">
                            <span>{currentDef.title}</span>
                            {curModified && (
                              <span className="px-1.5 py-0.5 rounded-full bg-obsidian-accent/15 text-obsidian-accent text-[10px]">
                                自定义中
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-obsidian-muted mt-0.5">{currentDef.desc}</div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={!curModified}
                            onClick={() => handleResetPrompt(currentDef.key)}
                            className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-obsidian-border bg-obsidian-bg hover:bg-obsidian-hover text-[11px] text-obsidian-muted hover:text-obsidian-text disabled:opacity-40"
                          >
                            <RotateCcw size={11} />
                            <span>恢复默认</span>
                          </button>
                        </div>
                      </div>

                      {currentDef.placeholders && currentDef.placeholders.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-obsidian-muted">
                          <span>可用变量：</span>
                          {currentDef.placeholders.map((ph) => (
                            <button
                              key={ph}
                              type="button"
                              title="点击复制到剪贴板"
                              onClick={() => {
                                navigator.clipboard?.writeText(ph).catch(() => {})
                                showToast(`已复制占位符 ${ph}`, 'info')
                              }}
                              className="px-1.5 py-0.5 rounded bg-obsidian-bg border border-obsidian-border font-mono text-obsidian-accent hover:border-obsidian-accent"
                            >
                              {ph}
                            </button>
                          ))}
                        </div>
                      )}

                      <textarea
                        rows={13}
                        value={curVal}
                        onChange={(e) => handlePromptChange(currentDef.key, e.target.value)}
                        spellCheck={false}
                        className="w-full flex-1 min-h-[260px] p-3 rounded-xl bg-obsidian-bg border border-obsidian-border text-xs font-mono leading-relaxed text-obsidian-text outline-none focus:border-obsidian-accent resize-y"
                      />

                      <div className="flex items-center justify-between text-[10px] text-obsidian-muted">
                        <span>长度：{curVal.length} 字符 · 修改后自动保存，下次触发该功能立即生效</span>
                      </div>
                    </div>
                  </div>
                </div>
              )
            })()}

            {/* ==================== TAB 9: ABOUT ==================== */}
            {activeTab === 'about' && (
              <div className="space-y-5">
                <div className="relative overflow-hidden rounded-2xl border border-obsidian-border bg-obsidian-secondary shadow-sm px-6 py-10">
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 -top-24 h-48 bg-obsidian-accent/10 blur-3xl"
                  />
                  <div className="relative flex flex-col items-center text-center">
                    <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-obsidian-accent/40 bg-obsidian-bg text-obsidian-accent shadow-sm">
                      <BookOpenText size={30} />
                    </div>
                    <h2 className="mt-4 text-2xl font-semibold tracking-tight text-obsidian-text">PaperStudio</h2>
                    <p className="mt-1 text-xs text-obsidian-muted">本地优先的学术文献精读工作台</p>
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-[11px]">
                      <span className="rounded-full border border-obsidian-border bg-obsidian-tertiary px-2.5 py-1 text-obsidian-text">
                        公开版 v0.1.0
                      </span>
                    </div>
                    <p className="mt-5 text-xs text-obsidian-muted">2026 Bob Brown</p>
                    <p className="mt-1 text-[11px] text-obsidian-muted">AGPL-3.0-or-later · 保留作者署名 · 不提供担保</p>
                  </div>
                </div>

                <div className="divide-y divide-obsidian-border/70 overflow-hidden rounded-2xl border border-obsidian-border bg-obsidian-secondary text-xs shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                    <span className="text-obsidian-muted">开发辅助</span>
                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-obsidian-border bg-obsidian-bg px-2.5 py-1 text-obsidian-text">
                        <AntigravityIcon size={13} /> Google Antigravity
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-obsidian-border bg-obsidian-bg px-2.5 py-1 text-obsidian-text">
                        <CodexIcon size={13} /> Codex
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-obsidian-border bg-obsidian-bg px-2.5 py-1 text-obsidian-text">
                        <Cpu size={13} /> DSH
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                    <span className="text-obsidian-muted">GitHub 网站</span>
                    <a
                      href="https://github.com/BobBrown0321/Paper-Studio"
                      target="_blank"
                      rel="noreferrer"
                      title="在浏览器中打开 GitHub 仓库"
                      aria-label="在浏览器中打开 PaperStudio 的 GitHub 仓库"
                      className="inline-flex items-center gap-1.5 rounded-full border border-obsidian-border bg-obsidian-bg px-2.5 py-1 text-obsidian-accent hover:border-obsidian-accent/60 hover:bg-obsidian-accent/10"
                    >
                      <Github size={13} />
                      <span>BobBrown0321/Paper-Studio</span>
                      <ExternalLink size={11} className="opacity-70" />
                    </a>
                  </div>
                  <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                    <span className="text-obsidian-muted">开源协议</span>
                    <a
                      href="https://github.com/BobBrown0321/Paper-Studio/blob/main/LICENSE"
                      target="_blank"
                      rel="noreferrer"
                      title="在浏览器中查看 AGPL-3.0 许可证"
                      aria-label="在浏览器中查看 AGPL-3.0 许可证"
                      className="inline-flex items-center gap-1.5 rounded-full border border-obsidian-border bg-obsidian-bg px-2.5 py-1 text-obsidian-accent hover:border-obsidian-accent/60 hover:bg-obsidian-accent/10"
                    >
                      <Scale size={13} />
                      <span>AGPL-3.0</span>
                      <ExternalLink size={11} className="opacity-70" />
                    </a>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

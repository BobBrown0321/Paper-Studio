import { create } from 'zustand'
import {
  AiTabTarget,
  AppearanceSettings,
  AppSettings,
  ChatMessage,
  ClassicRightTab,
  FileTreeNode,
  LayoutPreset,
  PaneId,
  PaperWorkspacePreferences,
  PdfAnnotation,
  PdfMeta,
  RightTab,
  SettingsTabId,
  SidecarHealth,
  TranslationCacheInfo,
  TranslationJobs,
  TranslationJobStatus,
  WebAiTarget
} from '@shared/types'

export interface PendingApiAsk {
  prompt: string
  draftOnly?: boolean
  imageDataUrl?: string
  attachedPdf?: { fileName: string; pageCount: number; text: string }
  attachedNote?: { name: string; content: string }
  page?: number
  nonce: number
}

export interface PendingCodexAsk {
  prompt: string
  draftOnly?: boolean
  imageDataUrl?: string
  pdfPath?: string
  notePath?: string
  page?: number
  nonce: number
}

export type PendingAgyAsk = PendingCodexAsk

interface AppState {
  settings: AppSettings
  sidecarHealth: SidecarHealth
  vaultPath: string
  fileTree: FileTreeNode[]

  activePdfPath: string | null
  activePdfMeta: PdfMeta | null
  paperWorkspace: PaperWorkspacePreferences
  pdfReloadNonce: number

  activeNotePath: string | null
  activeNoteContent: string
  noteDirty: boolean

  paperNotePath: string | null
  paperNoteContent: string
  paperNoteDirty: boolean

  currentPage: number
  totalPages: number
  scrollRatio: number
  syncScrollEnabled: boolean
  jumpToPageRequest: { page: number; nonce: number } | null

  annotations: PdfAnnotation[]

  translationCache: TranslationCacheInfo | null
  translationJobs: TranslationJobs
  bilingualMode: 'mono' | 'dual'

  sidebarCollapsed: boolean
  layoutPreset: LayoutPreset
  visiblePanes: Record<PaneId, boolean>
  detachedPanes: PaneId[]
  uiZoom: number
  annotationsDirty: boolean
  rightTab: RightTab
  lastAiTab: AiTabTarget
  classicRightTab: ClassicRightTab
  classicSplitAi: boolean

  chatMessages: ChatMessage[]
  pendingApiAsk: PendingApiAsk | null
  pendingCodexAsk: PendingCodexAsk | null
  pendingAgyAsk: PendingAgyAsk | null

  settingsOpen: boolean
  settingsTabRequest: SettingsTabId | null
  commandPaletteOpen: boolean
  newNoteModalOpen: boolean
  windowMenuOpen: boolean
  overlayBlocking: boolean
  newNoteDraftBody: string
  toast: { message: string; type: 'info' | 'success' | 'error' } | null

  // Actions
  initApp: () => Promise<void>
  refreshSidecarHealth: () => Promise<void>
  restartSidecar: () => Promise<void>
  pickVaultFolder: () => Promise<void>
  refreshVaultTree: () => Promise<FileTreeNode[]>
  openPdf: (pdfPath: string, restoring?: boolean) => Promise<void>
  openMarkdownNote: (mdPath: string, restoring?: boolean) => Promise<void>
  bumpPdfReload: () => void
  updatePaperWorkspace: (patch: PaperWorkspacePreferences) => void

  setCurrentPage: (page: number) => void
  setTotalPages: (total: number) => void
  setScrollRatio: (ratio: number) => void
  setSyncScrollEnabled: (enabled: boolean) => void
  requestJumpToPage: (page: number) => void

  addAnnotation: (ann: PdfAnnotation) => Promise<void>
  updateAnnotation: (id: string, patch: Partial<PdfAnnotation>) => Promise<void>
  deleteAnnotation: (id: string) => Promise<void>
  recordPdfEditUndo: () => void
  recordVaultUndo: (label: string) => void
  undoLastAction: () => Promise<void>
  redoLastAction: () => Promise<void>
  saveAllChanges: () => Promise<void>
  registerInlineSaveHandler: (fn: (() => Promise<boolean>) | null) => void

  setActiveNoteContent: (content: string) => void
  saveActiveNote: () => Promise<void>
  openPaperNote: (mdPath: string) => Promise<void>
  setPaperNoteContent: (content: string) => void
  savePaperNote: () => Promise<void>
  createNumberedPaperNote: (userTitle: string, body?: string) => Promise<{ notePath: string; title: string } | null>
  appendToCurrentPaperNote: (markdownSection: string) => Promise<void>
  openNewNoteDialog: (draftBody: string) => void
  closeNewNoteDialog: () => void
  confirmCreateStandaloneNote: (title: string, body: string) => Promise<void>

  refreshTranslationCache: () => Promise<void>
  refreshTranslationJobs: () => void
  trackTranslationJob: (job: TranslationJobStatus) => void
  startTranslation: (mode: 'page' | 'full', page?: number) => Promise<void>
  setBilingualMode: (mode: 'mono' | 'dual') => void

  setSidebarCollapsed: (collapsed: boolean) => void
  setLayoutPreset: (preset: LayoutPreset) => Promise<void>
  togglePaneVisible: (paneId: PaneId) => void
  setPaneVisible: (paneId: PaneId, visible: boolean) => void
  applyWorkspaceMode: (mode: 'focus-pdf' | 'bilingual' | 'ai-study' | 'full') => void
  detachPane: (paneId: PaneId) => Promise<void>
  dockPane: (paneId: PaneId) => Promise<void>
  dockAllPanes: () => Promise<void>
  setWindowMenuOpen: (open: boolean) => void
  setOverlayBlocking: (open: boolean) => void
  setUiZoom: (factor: number) => Promise<void>
  stepUiZoom: (delta: number) => Promise<void>
  setRightTab: (tab: RightTab) => void
  setClassicRightTab: (tab: ClassicRightTab) => void
  setClassicSplitAi: (split: boolean) => void
  updateSettings: (partial: Partial<AppSettings>, opts?: { silent?: boolean }) => Promise<void>

  sendToWebAi: (target: WebAiTarget, prompt: string, imageBase64?: string, draftOnly?: boolean) => Promise<void>
  sendToApiChat: (prompt: string, imageDataUrl?: string, page?: number, draftOnly?: boolean) => void
  sendToCodex: (
    prompt: string, imageDataUrl?: string, pdfPath?: string, page?: number, draftOnly?: boolean
  ) => void
  sendToAgy: (
    prompt: string, imageDataUrl?: string, pdfPath?: string, page?: number, draftOnly?: boolean
  ) => void
  sendPdfFileToAi: (target: AiTabTarget) => Promise<void>
  sendNoteToAi: (notePath: string) => Promise<void>
  addChatMessage: (msg: ChatMessage) => void
  clearChatMessages: () => void
  consumePendingApiAsk: () => void
  consumePendingCodexAsk: () => void
  consumePendingAgyAsk: () => void

  setSettingsOpen: (open: boolean) => void
  /** 打开设置并可选跳转到指定标签页（如 'prompts'） */
  openSettings: (tab?: SettingsTabId) => void
  clearSettingsTabRequest: () => void
  setCommandPaletteOpen: (open: boolean) => void
  showToast: (message: string, type?: 'info' | 'success' | 'error') => void
}

const FALLBACK_SETTINGS: AppSettings = {
  activeProvider: 'deepseek',
  deepseekApiKey: '',
  deepseekBaseUrl: 'https://api.deepseek.com',
  deepseekModel: 'deepseek-chat',
  geminiApiKey: '',
  geminiBaseUrl: 'https://generativelanguage.googleapis.com',
  geminiModel: 'gemini-2.5-flash',
  openaiApiKey: '',
  openaiBaseUrl: 'https://api.openai.com/v1',
  openaiModel: 'gpt-4o-mini',
  pdf2zhService: 'bing',
  translationEngine: 'pdf2zh',
  mdTranslationProvider: 'api',
  mdTranslationModel: '',
  mdApiReasoningEffort: 'none',
  codexTranslateEffort: 'low',
  summaryProvider: 'codex',
  summaryModel: '',
  summaryCodexEffort: 'medium',
  summaryApiReasoningEffort: 'medium',
  codexModel: '',
  codexEffort: 'high',
  codexApprovalMode: 'read-only',
  agyModel: '',
  agyApprovalMode: 'default',
  apiReasoningEffort: 'medium',
  lastRightTab: undefined,
  bilingualMode: 'mono',
  hfMirror: true,
  autoSendWebAi: false,
  selectionAskTemplate: '论文《{{title}}》第 {{page}} 页选段：\n\n"{{text}}"\n\n请用中文精准翻译并深入解析这段内容的核心含义。',
  layoutPreset: 'wide-3pane',
  theme: 'light',
  colorPalette: 'paper-light',
  appearance: {
    mode: 'light',
    contrast: 'strong',
    light: {
      preset: 'paper-light',
      colors: {
        background: '#D9E6F2',
        foreground: '#0F172A',
        accent: '#367CEC'
      }
    },
    dark: {
      preset: 'emerald-slate',
      colors: {
        background: '#183A35',
        foreground: '#E2EFEC',
        accent: '#4A8C83'
      }
    }
  },
  uiZoom: 1.05,
  shortcuts: {
    toggleSidebar: 'Ctrl+\\',
    togglePdf: 'Ctrl+1',
    toggleBilingual: 'Ctrl+2',
    toggleAiNotes: 'Ctrl+3'
  },
  enabledRightTabs: ['agy', 'codex', 'api', 'gemini', 'deepseek', 'claude', 'chatgpt', 'notes'],
  lastVaultPath: ''
}

type HistoryEntry =
  | { kind: 'pdf-edit'; pdfPath: string }
  | { kind: 'annotations'; pdfPath: string; before: PdfAnnotation[]; after: PdfAnnotation[] }
  | { kind: 'vault-op'; label: string }

let activeInlineSaveHandler: (() => Promise<boolean>) | null = null
let undoHistory: HistoryEntry[] = []
let redoHistory: HistoryEntry[] = []

let translationPollTimer: ReturnType<typeof setTimeout> | undefined
let translationPollGeneration = 0
let vaultScanGeneration = 0
let initialized = false
let toastTimer: ReturnType<typeof setTimeout> | null = null
let scrollBroadcastTimer: ReturnType<typeof setTimeout> | null = null

export const IS_DETACHED_WINDOW =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('detached')

export const DETACHED_PANE_ID = (
  typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('detached') : null
) as PaneId | null

function emitCrossWindow(get: () => AppState, patch: Record<string, unknown>): void {
  if (IS_DETACHED_WINDOW || get().detachedPanes.length > 0) {
    window.paperApi.wm.broadcastState(patch)
  }
}

const noteKey = (file: string | null) => file?.replace(/\\/g, '/').toLowerCase()
const sameNote = (a: string | null, b: string | null) => !!a && noteKey(a) === noteKey(b)
let openGeneration = 0
let noteGeneration = 0
let markdownGeneration = 0
let autoSave: ReturnType<typeof setTimeout> | undefined
let writing: Promise<boolean> | undefined

function dirtyDrafts(s: AppState) {
  const drafts = new Map<string, { path: string; content: string }>()
  for (const [file, content, dirty] of [
    [s.activeNotePath, s.activeNoteContent, s.noteDirty],
    [s.paperNotePath, s.paperNoteContent, s.paperNoteDirty]
  ] as const) {
    if (!file || !dirty) continue
    const key = noteKey(file)!
    if (drafts.has(key) && drafts.get(key)!.content !== content) throw Error('同一文件有两份不同的草稿，请先核对。')
    drafts.set(key, { path: file, content })
  }
  return Array.from(drafts.values())
}

function updateDraft(file: string, content: string, dirty: boolean) {
  const s = useAppStore.getState()
  const patch = {
    ...(sameNote(s.activeNotePath, file) ? { activeNotePath: s.activeNotePath, activeNoteContent: content, noteDirty: dirty } : {}),
    ...(sameNote(s.paperNotePath, file) ? { paperNotePath: s.paperNotePath, paperNoteContent: content, paperNoteDirty: dirty } : {})
  }
  useAppStore.setState(patch)
  emitCrossWindow(useAppStore.getState, { ...patch, draftSync: true })
  if (dirty) {
    clearTimeout(autoSave)
    autoSave = setTimeout(() => void flushNotes(), 1400)
  }
}

// Read the current draft on every iteration. A write acknowledges only its own snapshot.
export function flushNotes(): Promise<boolean> {
  if (writing) return writing
  const get = useAppStore.getState
  const drain = async () => {
    try {
      for (;;) {
        const next = dirtyDrafts(get())[0]
        if (!next) return true
        if (await window.paperApi.notes.write(next.path, next.content) === false) throw Error('写入未完成')
        const current = dirtyDrafts(get()).find(d => sameNote(d.path, next.path))
        if (current?.content === next.content) updateDraft(next.path, next.content, false)
      }
    } catch (err) {
      get().showToast('保存笔记失败，已保留草稿，请重试。' + String(err), 'error')
      return false
    }
  }
  writing = drain().finally(() => { writing = undefined })
  return writing
}

export function remapNotePaths(previous: string, next: string | null) {
  const s = useAppStore.getState()
  const mapped = (file: string | null) => {
    if (!file || !(sameNote(file, previous) || noteKey(file)?.startsWith(noteKey(previous) + '/'))) return file
    return next ? next + file.slice(previous.length) : null
  }
  const activeNotePath = mapped(s.activeNotePath), paperNotePath = mapped(s.paperNotePath)
  const patch = {
    ...(activeNotePath !== s.activeNotePath ? { activeNotePath, ...(!activeNotePath ? {activeNoteContent:'', noteDirty:false} : {}) } : {}),
    ...(paperNotePath !== s.paperNotePath ? { paperNotePath, ...(!paperNotePath ? {paperNoteContent:'', paperNoteDirty:false} : {}) } : {})
  }
  if (Object.keys(patch).length) {
    useAppStore.setState(patch)
    emitCrossWindow(useAppStore.getState, patch)
  }
}

function saveBeforeUnload(event: BeforeUnloadEvent) {
  try {
    for (const d of dirtyDrafts(useAppStore.getState())) {
      const error = window.paperApi.notes.writeOnClose(d.path, d.content)
      if (error) throw Error(error)
    }
  } catch (error) {
    event.preventDefault()
    event.returnValue = false
    useAppStore.getState().showToast('笔记保存失败，已阻止关闭。' + String(error), 'error')
  }
}

// Include the latest in-memory version, even if the excerpt arrived while a write was pending.
async function appendMain(vault: string, pdf: string, section: string, reveal: boolean) {
  const get = useAppStore.getState
  const main = await window.paperApi.notes.getForPdf(vault, pdf)
  if (get().activePdfPath !== pdf || get().vaultPath !== vault || !await flushNotes()) return false
  const s = get()
  if (s.activePdfPath !== pdf || s.vaultPath !== vault) return false
  const file = main.notePath
  const base = sameNote(file, s.paperNotePath) ? s.paperNoteContent :
    sameNote(file, s.activeNotePath) ? s.activeNoteContent : main.content
  const content = base.trimEnd() + '\n\n' + section.trim() + '\n'
  if (reveal) {
    ++noteGeneration
    const patch = { paperNotePath: file, paperNoteContent: content, paperNoteDirty: true }
    useAppStore.setState(patch)
    emitCrossWindow(get, patch)
  }
  if (reveal || sameNote(s.activeNotePath, file) || sameNote(s.paperNotePath, file)) {
    updateDraft(file, content, true)
    return flushNotes()
  }
  await window.paperApi.notes.appendToPaper(vault, pdf, section)
  return true
}

async function linkNewNote(vault: string, pdf: string, title: string) {
  const link = '- 关联新笔记：[[' + title + ']] (' + new Date().toLocaleTimeString('zh-CN', { hour12: false }) + ')'
  return appendMain(vault, pdf, link, false)
}

function aiDraftWindowPatch(target: AiTabTarget) {
  return { rightTab: target, lastAiTab: target, classicRightTab: target, revealAiPane: true }
}

function containsPdf(tree: FileTreeNode[], filePath: string): boolean {
  return tree.some((node) =>
    (node.path === filePath && node.ext === '.pdf') || (node.children && containsPdf(node.children, filePath))
  )
}

function containsMarkdown(tree: FileTreeNode[], filePath: string): boolean {
  return tree.some((node) =>
    (node.path === filePath && node.ext === '.md') || (node.children && containsMarkdown(node.children, filePath))
  )
}

export function isTranslationRunning(job?: TranslationJobStatus): boolean {
  return job?.status === 'queued' || job?.status === 'running'
}

const WORKSPACE_PANES: PaneId[] = ['pdf', 'bilingual', 'ai-notes']

export const useAppStore = create<AppState>((set, get) => ({
  settings: FALLBACK_SETTINGS,
  sidecarHealth: { ok: false, port: 18421 },
  vaultPath: '',
  fileTree: [],

  activePdfPath: null,
  activePdfMeta: null,
  paperWorkspace: {},
  pdfReloadNonce: 0,

  activeNotePath: null,
  activeNoteContent: '',
  noteDirty: false,

  paperNotePath: null,
  paperNoteContent: '',
  paperNoteDirty: false,

  currentPage: 1,
  totalPages: 0,
  scrollRatio: 0,
  syncScrollEnabled: true,
  jumpToPageRequest: null,

  annotations: [],

  translationCache: null,
  translationJobs: {},
  bilingualMode: 'mono',

  sidebarCollapsed: false,
  layoutPreset: 'wide-3pane',
  visiblePanes: { pdf: true, bilingual: true, 'ai-notes': true },
  detachedPanes: [],
  uiZoom: 1.05,
  annotationsDirty: false,
  rightTab: 'api',
  lastAiTab: 'api',
  classicRightTab: 'bilingual',
  classicSplitAi: false,

  chatMessages: [],
  pendingApiAsk: null,
  pendingCodexAsk: null,
  pendingAgyAsk: null,

  settingsOpen: false,
  settingsTabRequest: null,
  commandPaletteOpen: false,
  newNoteModalOpen: false,
  windowMenuOpen: false,
  overlayBlocking: false,
  newNoteDraftBody: '',
  toast: null,

  showToast: (message, type = 'info') => {
    if (toastTimer) clearTimeout(toastTimer)
    set({ toast: { message, type } })
    toastTimer = setTimeout(() => set({ toast: null }), 3800)
  },

  initApp: async () => {
    if (initialized) return
    initialized = true
    window.addEventListener('beforeunload', saveBeforeUnload)
    const settings = await window.paperApi.settings.get()
    const zoom = window.paperApi.ui.setZoomFactor(settings.uiZoom || 1.05)
    const enabledTabs: RightTab[] =
      settings.enabledRightTabs && settings.enabledRightTabs.length > 0
        ? settings.enabledRightTabs
        : ['agy', 'codex', 'api', 'gemini', 'deepseek', 'claude', 'chatgpt', 'notes']
    const restoredRightTab: RightTab =
      settings.lastRightTab && enabledTabs.includes(settings.lastRightTab)
        ? settings.lastRightTab
        : enabledTabs[0] || 'api'
    const aiOnlyTabs = enabledTabs.filter((t): t is AiTabTarget => t !== 'notes')
    const restoredAiTab: AiTabTarget =
      restoredRightTab !== 'notes' ? restoredRightTab : aiOnlyTabs[0] || 'api'
    const workspace = !IS_DETACHED_WINDOW && settings.lastWorkspace?.vaultPath === (settings.lastVaultPath || '')
      ? settings.lastWorkspace
      : undefined
    const visiblePanes = workspace?.visiblePanes
    const layout = workspace?.layoutPreset

    const resolvedVisiblePanes =
      visiblePanes && WORKSPACE_PANES.every((pane) => typeof visiblePanes[pane] === 'boolean')
        ? visiblePanes
        : undefined

    set({
      settings: { ...settings, uiZoom: zoom },
      layoutPreset: layout === 'wide-3pane' || layout === 'l-split' || layout === 'classic-3pane'
        ? layout : settings.layoutPreset,
      ...(workspace ? { sidebarCollapsed: workspace.sidebarCollapsed === true } : {}),
      ...(resolvedVisiblePanes ? { visiblePanes: resolvedVisiblePanes } : {}),
      bilingualMode: settings.bilingualMode || 'mono',
      uiZoom: zoom,
      rightTab: restoredRightTab,
      lastAiTab: restoredAiTab,
      vaultPath: settings.lastVaultPath || ''
    })

    // Subscribe to live Sidecar health push from Main process
    window.paperApi.sidecar.onHealthChanged((health) => {
      set({ sidecarHealth: health })
      if (health.ok && get().activePdfPath && !get().translationCache) {
        get().refreshTranslationCache()
      }
    })

    window.paperApi.vault.onChanged((root) => {
      if (root === get().vaultPath) void get().refreshVaultTree().catch(() => {})
    })

    // Subscribe to multi-monitor detached window manager & live cross-window sync
    window.paperApi.wm.getDetachedPanes().then((ids) => set({ detachedPanes: ids })).catch(() => {})
    window.paperApi.wm.onDetachedChanged((ids) => set({ detachedPanes: ids }))

    window.paperApi.wm.onRequestSnapshot(() => {
      if (IS_DETACHED_WINDOW) return
      const s = get()
      window.paperApi.wm.broadcastState({
        vaultPath: s.vaultPath,
        activePdfPath: s.activePdfPath,
        activePdfMeta: s.activePdfMeta,
        paperWorkspace: s.paperWorkspace,
        currentPage: s.currentPage,
        totalPages: s.totalPages,
        scrollRatio: s.scrollRatio,
        syncScrollEnabled: s.syncScrollEnabled,
        translationCache: s.translationCache,
        bilingualMode: s.bilingualMode,
        noteDirty: s.noteDirty, paperNoteDirty: s.paperNoteDirty,
        activeNotePath: s.activeNotePath,
        activeNoteContent: s.activeNoteContent,
        paperNotePath: s.paperNotePath,
        paperNoteContent: s.paperNoteContent,
        annotations: s.annotations,
        appearance: s.settings.appearance,
        geminiEdgeBridge: Boolean(s.settings.geminiEdgeBridge),
        uiZoom: s.uiZoom,
        rightTab: s.rightTab,
        chatMessages: s.chatMessages
      })
    })

    window.paperApi.wm.onStateSync((patch) => {
      const { appearance, geminiEdgeBridge, revealAiPane, translationStarted, workspaceChanged, draftSync, ...statePatch } = patch
      if (draftSync) {
        // Never apply a late save acknowledgement to another file or a newer draft.
        const current = get()
        if (!sameNote(current.paperNotePath, statePatch.paperNotePath as string) ||
            (statePatch.paperNoteDirty === false && current.paperNoteDirty && current.paperNoteContent !== statePatch.paperNoteContent)) {
          delete statePatch.paperNotePath
          delete statePatch.paperNoteContent
          delete statePatch.paperNoteDirty
        }
        if (!sameNote(current.activeNotePath, statePatch.activeNotePath as string) ||
            (statePatch.noteDirty === false && current.noteDirty && current.activeNoteContent !== statePatch.activeNoteContent)) {
          delete statePatch.activeNotePath
          delete statePatch.activeNoteContent
          delete statePatch.noteDirty
        }
      } else {
        if ('paperNotePath' in statePatch && !('paperNoteDirty' in statePatch)) statePatch.paperNoteDirty = false
        if ('activeNotePath' in statePatch && !('noteDirty' in statePatch)) statePatch.noteDirty = false
      }
      const paperChanged = 'activePdfPath' in statePatch && statePatch.activePdfPath !== get().activePdfPath
      const workspaceUpdate = workspaceChanged as { pdfPath: string; changes: PaperWorkspacePreferences } | undefined
      if (typeof statePatch.uiZoom === 'number') {
        window.paperApi.ui.setZoomFactor(statePatch.uiZoom)
      }
      set((state) => {
        const nextSettings =
          (appearance && typeof appearance === 'object') || typeof geminiEdgeBridge === 'boolean'
            ? {
                ...state.settings,
                ...(appearance && typeof appearance === 'object'
                  ? { appearance: appearance as AppearanceSettings }
                  : {}),
                ...(typeof geminiEdgeBridge === 'boolean' ? { geminiEdgeBridge } : {})
              }
            : undefined
        return {
          ...(statePatch as Partial<AppState>),
          ...(paperChanged ? { translationJobs: {} } : {}),
          ...(workspaceUpdate?.pdfPath === state.activePdfPath && workspaceUpdate?.changes
            ? { paperWorkspace: { ...state.paperWorkspace, ...workspaceUpdate.changes } }
            : {}),
          ...(revealAiPane === true
            ? { visiblePanes: { ...state.visiblePanes, 'ai-notes': true } }
            : {}),
          ...(nextSettings ? { settings: nextSettings } : {})
        }
      })
      if (paperChanged || translationStarted === get().activePdfPath) get().refreshTranslationJobs()
    })

    if (IS_DETACHED_WINDOW) void window.paperApi.wm.requestSnapshot().catch(() => {})
    await get().refreshSidecarHealth()
    if (!get().sidecarHealth.ok || !get().sidecarHealth.translation_jobs_available) {
      window.paperApi.sidecar
        .start()
        .then((h) => {
          set({ sidecarHealth: h })
          if (h.ok && get().activePdfPath) {
            get().refreshTranslationCache()
          }
        })
        .catch(() => {})
    }
    if (settings.lastVaultPath) {
      const tree = await get().refreshVaultTree()
      if (!IS_DETACHED_WINDOW && !get().activePdfPath) {
        const lastPdf = sessionStorage.getItem(`paper-studio-open-pdf:${settings.lastVaultPath}`) || workspace?.pdfPath
        if (lastPdf && get().vaultPath === settings.lastVaultPath && containsPdf(tree, lastPdf)) {
          await get().openPdf(lastPdf, true)
        }
      }
      if (!IS_DETACHED_WINDOW && !get().activeNotePath) {
        const lastNote =
          sessionStorage.getItem(`paper-studio-open-note:${settings.lastVaultPath}`) || workspace?.notePath
        if (lastNote && get().vaultPath === settings.lastVaultPath && containsMarkdown(tree, lastNote)) {
          await get().openMarkdownNote(lastNote, true)
        }
      }
    }
    if (!IS_DETACHED_WINDOW) {
      const detached: PaneId[] = await window.paperApi.wm.getDetachedPanes().catch(() => [])
      for (const pane of WORKSPACE_PANES) {
        if (workspace?.detachedPanes?.includes(pane) && !detached.includes(pane)) {
          await window.paperApi.wm.detachPane(pane).catch(() => {})
        }
      }
      const persistWorkspace = (current: AppState) => {
        void window.paperApi.settings.save({
          lastWorkspace: {
            vaultPath: current.vaultPath,
            pdfPath: current.activePdfPath,
            notePath: current.activeNotePath,
            sidebarCollapsed: current.sidebarCollapsed,
            layoutPreset: current.layoutPreset,
            visiblePanes: current.visiblePanes,
            detachedPanes: current.detachedPanes
          }
        }).catch(() => {})
      }
      useAppStore.subscribe((current, previous) => {
        if (
          current.vaultPath !== previous.vaultPath ||
          current.activePdfPath !== previous.activePdfPath ||
          current.activeNotePath !== previous.activeNotePath ||
          current.sidebarCollapsed !== previous.sidebarCollapsed ||
          current.layoutPreset !== previous.layoutPreset ||
          current.visiblePanes !== previous.visiblePanes ||
          current.detachedPanes !== previous.detachedPanes
        ) persistWorkspace(current)
      })
      set({ detachedPanes: await window.paperApi.wm.getDetachedPanes().catch(() => detached) })
    }
  },

  refreshSidecarHealth: async () => {
    const health = await window.paperApi.sidecar.health()
    set({ sidecarHealth: health })
  },

  restartSidecar: async () => {
    get().showToast('正在启动 Python Sidecar（PyMuPDF + pdf2zh）...', 'info')
    const health = await window.paperApi.sidecar.start()
    set({ sidecarHealth: health })
    if (health.ok) {
      get().showToast('Python Sidecar 已就绪', 'success')
    } else {
      get().showToast(`Sidecar 启动失败: ${health.error || '未知错误'}`, 'error')
    }
  },

  pickVaultFolder: async () => {
    if (!await flushNotes()) return
    const picked = await window.paperApi.vault.pickFolder()
    if (!picked) return
    if (!await flushNotes()) {
      await window.paperApi.settings.save({lastVaultPath: get().vaultPath})
      return
    }
    if (picked !== get().vaultPath) {
      ++openGeneration
      ++noteGeneration
      const reset = { vaultPath: picked, activePdfPath: null, activePdfMeta: null, activeNotePath: null,
        paperNotePath: null, activeNoteContent: '', paperNoteContent: '', noteDirty: false, paperNoteDirty: false,
        annotations: [], annotationsDirty: false, translationCache: null, translationJobs: {}, chatMessages: [] }
      set({ ...reset, settings: { ...get().settings, lastVaultPath: picked } })
      emitCrossWindow(get, reset)
    }
    await get().refreshVaultTree()
    get().showToast(`已导入论文目录: ${picked}`, 'success')
  },

  refreshVaultTree: async () => {
    const vp = get().vaultPath
    if (!vp) return []
    const generation = ++vaultScanGeneration
    const tree = await window.paperApi.vault.scan(vp)
    if (generation === vaultScanGeneration && get().vaultPath === vp) set({ fileTree: tree })
    return tree
  },

  openPdf: async (pdfPath: string, restoring) => {
    const { vaultPath } = get()
    const opening = ++openGeneration
    const noteOpening = ++noteGeneration
    if (!await flushNotes() || opening !== openGeneration || vaultPath !== get().vaultPath) return
    if (!IS_DETACHED_WINDOW && vaultPath) sessionStorage.setItem(`paper-studio-open-pdf:${vaultPath}`, pdfPath)
    set({
      activePdfPath: pdfPath,
      paperNotePath: null, paperNoteContent: '', paperNoteDirty: false,
      activePdfMeta: null,
      paperWorkspace: {},
      currentPage: 1,
      totalPages: 0,
      scrollRatio: 0,
      translationCache: null,
      translationJobs: {},
      chatMessages: []
    })
    get().refreshTranslationJobs()

    // Load annotations & Obsidian paper note in parallel
    const [anns, noteData, savedWorkspace] = await Promise.all([
      vaultPath ? window.paperApi.annotations.get(vaultPath, pdfPath) : Promise.resolve([]),
      vaultPath ? window.paperApi.notes.getForPdf(vaultPath, pdfPath) : Promise.resolve(null),
      vaultPath ? window.paperApi.paperWorkspace.load(vaultPath, pdfPath).catch(() => ({})) : Promise.resolve({})
    ])
    if (get().activePdfPath !== pdfPath || get().vaultPath !== vaultPath) return
    if (opening !== openGeneration) return
    const paperPatch = noteOpening !== noteGeneration ? {} : {
      paperNotePath: noteData?.notePath ?? null,
      paperNoteContent: noteData && sameNote(noteData.notePath, get().activeNotePath)
        ? get().activeNoteContent : noteData?.content ?? '',
      paperNoteDirty: !!noteData && sameNote(noteData.notePath, get().activeNotePath) && get().noteDirty
    }
    const paperWorkspace = { ...savedWorkspace, ...get().paperWorkspace }
    const rememberedRightTab = paperWorkspace.rightTab
    const usableRightTab = rememberedRightTab && get().settings.enabledRightTabs.includes(rememberedRightTab)
      ? rememberedRightTab : undefined
    const rightTabPatch = usableRightTab
      ? {
          rightTab: usableRightTab,
          classicRightTab: usableRightTab,
          ...(usableRightTab !== 'notes' ? { lastAiTab: usableRightTab } : {})
        }
      : {}

    undoHistory = []
    redoHistory = []

    set({
      paperWorkspace,
      ...rightTabPatch,
      annotations: anns,
      annotationsDirty: false,
      ...paperPatch
    })

    emitCrossWindow(get, {
      vaultPath,
      activePdfPath: pdfPath,
      activePdfMeta: null,
      paperWorkspace,
      ...rightTabPatch,
      currentPage: 1,
      scrollRatio: 0,
      annotations: anns,
      ...paperPatch,
      translationCache: null,
      chatMessages: []
    })

    // Import embedded PDF annotations (e.g., from Edge/Acrobat/previous saves) if local list is empty
    if (anns.length === 0) {
      window.paperApi.sidecar
        .readPdfAnnotations(pdfPath)
        .then(async (res) => {
          if (res.annotations && res.annotations.length > 0 && get().activePdfPath === pdfPath) {
            set({ annotations: res.annotations })
            emitCrossWindow(get, { annotations: res.annotations })
            if (vaultPath) {
              await window.paperApi.annotations.save(vaultPath, pdfPath, res.annotations)
            }
          }
        })
        .catch(() => {})
    }

    // Fetch PDF metadata & translation cache from sidecar (non-blocking)
    window.paperApi.sidecar
      .pdfMeta(pdfPath)
      .then((meta) => {
        if (get().activePdfPath !== pdfPath || get().vaultPath !== vaultPath) return
        set({ activePdfMeta: meta, totalPages: meta.page_count })
        emitCrossWindow(get, { activePdfMeta: meta, totalPages: meta.page_count })
      })
      .catch(() => {})

    if (vaultPath) {
      get().refreshTranslationCache()
    }
  },

  openMarkdownNote: async (mdPath: string, restoring = false) => {
    const { vaultPath, detachedPanes } = get()
    const opening = ++markdownGeneration
    if (!IS_DETACHED_WINDOW && vaultPath) {
      sessionStorage.setItem(`paper-studio-open-note:${vaultPath}`, mdPath)
    }
    if (!await flushNotes()) return
    const saved = await window.paperApi.notes.read(mdPath)
    if (!await flushNotes() || vaultPath !== get().vaultPath || opening !== markdownGeneration) return
    const content = sameNote(mdPath, get().paperNotePath) ? get().paperNoteContent :
      sameNote(mdPath, get().activeNotePath) ? get().activeNoteContent : saved
    if (restoring) {
      set({
        activeNotePath: mdPath,
        activeNoteContent: content,
        noteDirty: false
      })
      emitCrossWindow(get, {
        activeNotePath: mdPath,
        activeNoteContent: content
      })
      return
    }
    set((s) => ({
      activeNotePath: mdPath,
      activeNoteContent: content,
      noteDirty: false,
      rightTab: 'notes',
      classicRightTab: 'notes',
      visiblePanes: detachedPanes.includes('ai-notes')
        ? s.visiblePanes
        : { ...s.visiblePanes, 'ai-notes': true }
    }))
    if (get().activePdfPath) get().updatePaperWorkspace({ rightTab: 'notes' })
    window.paperApi.settings.save({ lastRightTab: 'notes' }).catch(() => {})
    emitCrossWindow(get, {
      activeNotePath: mdPath,
      activeNoteContent: content,
      rightTab: 'notes',
      classicRightTab: 'notes'
    })
  },

  bumpPdfReload: () => set((s) => ({ pdfReloadNonce: s.pdfReloadNonce + 1 })),

  updatePaperWorkspace: (changes) => {
    const { activePdfPath, vaultPath } = get()
    if (!activePdfPath || !vaultPath) return
    set((state) => ({ paperWorkspace: { ...state.paperWorkspace, ...changes } }))
    void window.paperApi.paperWorkspace.save(vaultPath, activePdfPath, changes).catch(() => {
      get().showToast('未能保存此论文的窗口选项', 'error')
    })
    emitCrossWindow(get, { workspaceChanged: { pdfPath: activePdfPath, changes } })
  },

  setCurrentPage: (page) => {
    set({ currentPage: page })
    emitCrossWindow(get, { currentPage: page })
  },
  setTotalPages: (total) => set({ totalPages: total }),
  setScrollRatio: (ratio) => {
    set({ scrollRatio: ratio })
    if (IS_DETACHED_WINDOW || get().detachedPanes.length > 0) {
      if (!scrollBroadcastTimer) {
        scrollBroadcastTimer = setTimeout(() => {
          scrollBroadcastTimer = null
          window.paperApi.wm.broadcastState({ scrollRatio: get().scrollRatio })
        }, 55)
      }
    }
  },
  setSyncScrollEnabled: (enabled) => {
    set({ syncScrollEnabled: enabled })
    emitCrossWindow(get, { syncScrollEnabled: enabled })
  },
  requestJumpToPage: (page) => {
    const req = { page, nonce: Date.now() }
    set({ jumpToPageRequest: req })
    emitCrossWindow(get, { jumpToPageRequest: req })
  },

  addAnnotation: async (ann) => {
    const { vaultPath, activePdfPath, annotations } = get()
    const next = [...annotations, ann]
    if (activePdfPath) {
      undoHistory.push({ kind: 'annotations', pdfPath: activePdfPath, before: annotations, after: next })
      if (undoHistory.length > 30) undoHistory.shift()
      redoHistory = []
    }
    set({ annotations: next, annotationsDirty: true })
    if (vaultPath && activePdfPath) {
      await window.paperApi.annotations.save(vaultPath, activePdfPath, next)
    }
  },

  updateAnnotation: async (id, patch) => {
    const { vaultPath, activePdfPath, annotations } = get()
    const next = annotations.map((a) =>
      a.id === id ? { ...a, ...patch, updatedAt: new Date().toISOString() } : a
    )
    if (activePdfPath) {
      undoHistory.push({ kind: 'annotations', pdfPath: activePdfPath, before: annotations, after: next })
      if (undoHistory.length > 30) undoHistory.shift()
      redoHistory = []
    }
    set({ annotations: next, annotationsDirty: true })
    if (vaultPath && activePdfPath) {
      await window.paperApi.annotations.save(vaultPath, activePdfPath, next)
    }
  },

  deleteAnnotation: async (id) => {
    const { vaultPath, activePdfPath, annotations } = get()
    const next = annotations.filter((a) => a.id !== id)
    if (activePdfPath) {
      undoHistory.push({ kind: 'annotations', pdfPath: activePdfPath, before: annotations, after: next })
      if (undoHistory.length > 30) undoHistory.shift()
      redoHistory = []
    }
    set({ annotations: next, annotationsDirty: true })
    if (vaultPath && activePdfPath) {
      await window.paperApi.annotations.save(vaultPath, activePdfPath, next)
      window.paperApi.sidecar
        .writeAnnotationsToPdf({ pdfPath: activePdfPath, annotations: next, vaultRoot: vaultPath })
        .then(() => set({ annotationsDirty: false }))
        .catch(() => {})
    }
  },

  recordPdfEditUndo: () => {
    const { activePdfPath } = get()
    if (!activePdfPath) return
    undoHistory.push({ kind: 'pdf-edit', pdfPath: activePdfPath })
    if (undoHistory.length > 30) undoHistory.shift()
    redoHistory = []
  },

  recordVaultUndo: (label) => {
    undoHistory.push({ kind: 'vault-op', label })
    if (undoHistory.length > 30) undoHistory.shift()
    redoHistory = []
  },

  undoLastAction: async () => {
    const { activePdfPath, vaultPath } = get()
    const entry = undoHistory.pop()

    if (!entry) {
      // Fallback: check if sidecar itself still has an undo snapshot for the open PDF
      if (activePdfPath) {
        try {
          const res = await window.paperApi.sidecar.undoPdf(activePdfPath)
          if (res.ok) {
            get().bumpPdfReload()
            get().showToast('已撤回上一步 PDF 修改 (Ctrl+Z)', 'info')
            return
          }
        } catch {
          // ignore
        }
      }
      // Fallback: try vault undo stack directly
      try {
        const vres = await window.paperApi.vault.undo()
        if (vres.ok) {
          await get().refreshVaultTree()
          get().showToast(`已撤销：${vres.label || '文件操作'} (Ctrl+Z)`, 'info')
        }
      } catch {
        // nothing to undo
      }
      return
    }

    if (entry.kind === 'vault-op') {
      try {
        const res = await window.paperApi.vault.undo()
        if (res.ok) {
          redoHistory.push(entry)
          await get().refreshVaultTree()
          if (res.renamedFrom && res.renamedTo && activePdfPath === res.renamedFrom && res.renamedTo.toLowerCase().endsWith('.pdf')) {
            await get().openPdf(res.renamedTo)
          }
          const verb =
            res.kind === 'trash'
              ? '已撤销删除并恢复'
              : res.kind === 'rename'
                ? '已撤销重命名'
                : res.kind === 'move'
                  ? '已撤销移动'
                  : '已撤销创建/复制'
          get().showToast(`${verb}：${res.label || entry.label} (Ctrl+Z)`, 'success')
        } else if (res.error) {
          get().showToast(`撤回失败: ${res.error}`, 'error')
        }
      } catch (err) {
        get().showToast(`撤回失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
      }
      return
    }

    if (!activePdfPath || entry.pdfPath !== activePdfPath) {
      return
    }

    if (entry.kind === 'pdf-edit') {
      try {
        const res = await window.paperApi.sidecar.undoPdf(activePdfPath)
        if (res.ok) {
          redoHistory.push(entry)
          get().bumpPdfReload()
          get().showToast('已撤回上一步 PDF 修改 (Ctrl+Z)', 'info')
        }
      } catch (err) {
        get().showToast(`撤回失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
      }
    } else {
      redoHistory.push(entry)
      set({ annotations: entry.before, annotationsDirty: true })
      if (vaultPath) {
        await window.paperApi.annotations.save(vaultPath, activePdfPath, entry.before)
        window.paperApi.sidecar
          .writeAnnotationsToPdf({ pdfPath: activePdfPath, annotations: entry.before, vaultRoot: vaultPath })
          .then(() => set({ annotationsDirty: false }))
          .catch(() => {})
      }
      get().showToast('已撤回上一步批注改动 (Ctrl+Z)', 'info')
    }
  },

  redoLastAction: async () => {
    const { activePdfPath, vaultPath } = get()
    const entry = redoHistory.pop()
    if (!entry) return

    if (entry.kind === 'vault-op') {
      try {
        const res = await window.paperApi.vault.redo()
        if (res.ok) {
          undoHistory.push(entry)
          await get().refreshVaultTree()
          if (res.renamedFrom && res.renamedTo && activePdfPath === res.renamedFrom && res.renamedTo.toLowerCase().endsWith('.pdf')) {
            await get().openPdf(res.renamedTo)
          }
          get().showToast(`已重做：${res.label || entry.label} (Ctrl+Y)`, 'info')
        } else if (res.error) {
          get().showToast(`重做失败: ${res.error}`, 'error')
        }
      } catch (err) {
        get().showToast(`重做失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
      }
      return
    }

    if (!activePdfPath || entry.pdfPath !== activePdfPath) return

    if (entry.kind === 'pdf-edit') {
      try {
        const res = await window.paperApi.sidecar.redoPdf(activePdfPath)
        if (res.ok) {
          undoHistory.push(entry)
          get().bumpPdfReload()
          get().showToast('已重做 PDF 修改 (Ctrl+Y)', 'info')
        }
      } catch {
        // ignore
      }
    } else {
      undoHistory.push(entry)
      set({ annotations: entry.after, annotationsDirty: true })
      if (vaultPath) {
        await window.paperApi.annotations.save(vaultPath, activePdfPath, entry.after)
        window.paperApi.sidecar
          .writeAnnotationsToPdf({ pdfPath: activePdfPath, annotations: entry.after, vaultRoot: vaultPath })
          .then(() => set({ annotationsDirty: false }))
          .catch(() => {})
      }
      get().showToast('已重做批注改动 (Ctrl+Y)', 'info')
    }
  },

  registerInlineSaveHandler: (fn) => {
    activeInlineSaveHandler = fn
  },

  saveAllChanges: async () => {
    const { vaultPath, activePdfPath, annotations, annotationsDirty, noteDirty } = get()
    let didSomething = false

    // 1. Commit any active Word-like in-place PDF text edit
    if (activeInlineSaveHandler) {
      const committed = await activeInlineSaveHandler()
      if (committed) didSomething = true
    }

    // 2. Save active Vault note & Paper note
    if (noteDirty || get().paperNoteDirty) {
      if (!await flushNotes()) return
      didSomething = true
    }

    // 3. Sync PDF annotations directly into the PDF file (supports add, edit, and delete)
    if (activePdfPath && (annotationsDirty || annotations.length > 0)) {
      try {
        if (vaultPath) {
          await window.paperApi.annotations.save(vaultPath, activePdfPath, annotations)
        }
        await window.paperApi.sidecar.writeAnnotationsToPdf({
          pdfPath: activePdfPath,
          annotations,
          vaultRoot: vaultPath || undefined
        })
        set({ annotationsDirty: false })
        didSomething = true
      } catch (err) {
        get().showToast(`保存 PDF 改动失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
        return
      }
    }

    if (didSomething) {
      get().showToast('已保存全部修改（Ctrl+S）', 'success')
    }
  },

  setActiveNoteContent: content => {
    const file = get().activeNotePath
    if (file) updateDraft(file, content, true)
  },
  saveActiveNote: async () => { await flushNotes() },

  openPaperNote: async (mdPath: string) => {
    const token = ++noteGeneration
    if (!await flushNotes()) return
    const saved = await window.paperApi.notes.read(mdPath)
    if (!await flushNotes() || noteGeneration !== token) return
    const content = sameNote(mdPath, get().activeNotePath) ? get().activeNoteContent :
      sameNote(mdPath, get().paperNotePath) ? get().paperNoteContent : saved
    const patch = { paperNotePath: mdPath, paperNoteContent: content, paperNoteDirty: false }
    set(patch)
    emitCrossWindow(get, patch)
  },
  setPaperNoteContent: content => {
    const file = get().paperNotePath
    if (file) updateDraft(file, content, true)
  },
  savePaperNote: async () => { await flushNotes() },

  createNumberedPaperNote: async (userTitle: string, body = '') => {
    const { vaultPath, activePdfPath } = get()
    if (!vaultPath || !activePdfPath) {
      get().showToast('请先打开一篇论文，再新建论文笔记', 'error')
      return null
    }
    if (!await flushNotes()) return null
    const listRes = await window.paperApi.notes.listForPaper(vaultPath, activePdfPath)
    let maxNum = 0
    for (const item of listRes.notes || []) {
      const m = item.stem.match(/^笔记(\d+)/)
      if (m) {
        const n = parseInt(m[1], 10)
        if (!isNaN(n) && n > maxNum) maxNum = n
      }
    }
    const nextNum = maxNum + 1
    const cleanUser = userTitle.trim()
    const finalTitle = cleanUser ? `笔记${nextNum} - ${cleanUser}` : `笔记${nextNum}`
    const res = await window.paperApi.notes.createStandalone(vaultPath, finalTitle, body, activePdfPath)
    if (!await linkNewNote(vaultPath, activePdfPath, res.safeTitle)) return null
    ++noteGeneration
    set({
      paperNotePath: res.notePath,
      paperNoteContent: res.content,
      paperNoteDirty: false
    })
    emitCrossWindow(get, { paperNotePath: res.notePath, paperNoteContent: res.content })
    get().refreshVaultTree()
    get().showToast(`已新建论文笔记：${res.safeTitle}.md`, 'success')
    return { notePath: res.notePath, title: res.safeTitle }
  },

  appendToCurrentPaperNote: async (markdownSection: string) => {
    const { vaultPath, activePdfPath } = get()
    if (!vaultPath || !activePdfPath) {
      get().showToast('请先打开一篇论文，再写入论文笔记', 'error')
      return
    }
    if (!await appendMain(vaultPath, activePdfPath, markdownSection, true)) return
    get().refreshVaultTree()
    get().showToast('已追加到当前论文主笔记', 'success')
  },

  openNewNoteDialog: (draftBody) => {
    window.paperApi.webview.hideAll()
    set({ newNoteModalOpen: true, newNoteDraftBody: draftBody })
  },

  closeNewNoteDialog: () => set({ newNoteModalOpen: false, newNoteDraftBody: '' }),

  confirmCreateStandaloneNote: async (title, body) => {
    const { vaultPath, activePdfPath } = get()
    if (!vaultPath) {
      get().showToast('请先导入本地论文目录', 'error')
      return
    }
    if (!await flushNotes()) return
    const res = await window.paperApi.notes.createStandalone(
      vaultPath,
      title,
      body,
      activePdfPath ?? undefined
    )
    if (activePdfPath ? !await linkNewNote(vaultPath, activePdfPath, res.safeTitle) : !await flushNotes()) return
    if (get().vaultPath !== vaultPath || get().activePdfPath !== activePdfPath) return
    ++noteGeneration
    if (activePdfPath) {
      set({
        newNoteModalOpen: false,
        newNoteDraftBody: '',
        paperNotePath: res.notePath,
        paperNoteContent: res.content,
        paperNoteDirty: false
      })
      emitCrossWindow(get, { paperNotePath: res.notePath, paperNoteContent: res.content })
    } else {
      set({
        newNoteModalOpen: false,
        newNoteDraftBody: '',
        activeNotePath: res.notePath,
        activeNoteContent: res.content,
        noteDirty: false
      })
      emitCrossWindow(get, { activeNotePath: res.notePath, activeNoteContent: res.content })
    }
    get().refreshVaultTree()
    get().showToast(`已导出笔记：${res.safeTitle}.md`, 'success')
  },

  refreshTranslationCache: async () => {
    const { activePdfPath, vaultPath } = get()
    if (!activePdfPath || !vaultPath) return
    try {
      const cache = await window.paperApi.sidecar.translateCache(activePdfPath, vaultPath)
      if (get().activePdfPath !== activePdfPath || get().vaultPath !== vaultPath) return
      set({ translationCache: cache })
      emitCrossWindow(get, { translationCache: cache })
    } catch {
      // sidecar may still be warming up
    }
  },

  refreshTranslationJobs: () => {
    const { activePdfPath, vaultPath } = get()
    const generation = ++translationPollGeneration
    if (translationPollTimer) clearTimeout(translationPollTimer)
    if (!activePdfPath) return
    const stillSelected = () => generation === translationPollGeneration &&
      get().activePdfPath === activePdfPath && get().vaultPath === vaultPath
    let failures = 0
    const update = async () => {
      try {
        const jobs = await window.paperApi.sidecar.translationJobs(activePdfPath, vaultPath)
        if (!stillSelected()) return
        failures = 0
        const previous = get().translationJobs
        const finished: TranslationJobStatus[] = []
        for (const kind of ['pdf', 'md', 'summary'] as const) {
          const before = previous[kind]
          const after = jobs[kind]
          if (!before || !isTranslationRunning(before)) continue
          if (!after) {
            jobs[kind] = { ...before, status: 'error', message: '翻译服务中的任务已结束或失效' }
            finished.push(jobs[kind])
          } else if (after.jobId === before.jobId && !isTranslationRunning(after)) {
            finished.push(after)
          }
        }
        set({ translationJobs: jobs })
        if (!IS_DETACHED_WINDOW) {
          for (const job of finished) get().showToast(job.message, job.status === 'error' ? 'error' : 'success')
        }
        if (finished.some((job) => job.status === 'completed')) void get().refreshTranslationCache()
        if (Object.values(jobs).some(isTranslationRunning)) translationPollTimer = setTimeout(update, 1000)
      } catch {
        if (!stillSelected()) return
        failures += 1
        if (failures < 5 || Object.values(get().translationJobs).some(isTranslationRunning)) {
          translationPollTimer = setTimeout(update, Math.min(10000, 1600 * failures))
        }
      }
    }
    void update()
  },

  trackTranslationJob: (job) => {
    if (get().activePdfPath === job.pdfPath) {
      const kind = job.mode === 'md' || job.mode === 'summary' ? job.mode : 'pdf'
      set((state) => ({ translationJobs: { ...state.translationJobs, [kind]: job } }))
      get().refreshTranslationJobs()
    }
    emitCrossWindow(get, { translationStarted: job.pdfPath })
  },

  startTranslation: async (mode, page) => {
    const { activePdfPath, vaultPath, settings, currentPage } = get()
    if (!activePdfPath || !vaultPath) {
      get().showToast('请先选择论文目录并打开一篇 PDF', 'error')
      return
    }

    try {
      const job = await window.paperApi.sidecar.translateStart({
        pdfPath: activePdfPath,
        vaultRoot: vaultPath,
        mode,
        page: mode === 'page' ? page ?? currentPage : undefined,
        engine: settings.translationEngine,
        service: settings.pdf2zhService
      })
      get().trackTranslationJob(job)
      get().showToast(
        mode === 'page' ? `已开始优先翻译第 ${page ?? currentPage} 页` : '已开始后台翻译整篇论文',
        'info'
      )
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), 'error')
    }
  },

  setBilingualMode: (mode) => {
    set({ bilingualMode: mode })
    emitCrossWindow(get, { bilingualMode: mode })
    window.paperApi.settings.save({ bilingualMode: mode }).then((saved) => set({ settings: saved })).catch(() => {})
  },

  setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),

  setLayoutPreset: async (preset) => {
    set({ layoutPreset: preset })
    const saved = await window.paperApi.settings.save({ layoutPreset: preset })
    set({ settings: saved })
  },

  togglePaneVisible: (paneId) => {
    const { visiblePanes, detachedPanes } = get()
    // If currently detached, toggling brings it back into the main window
    if (detachedPanes.includes(paneId)) {
      get().dockPane(paneId)
      return
    }
    const next = { ...visiblePanes, [paneId]: !visiblePanes[paneId] }
    const anyVisible = Object.values(next).some(Boolean)
    if (!anyVisible) {
      get().showToast('主窗口至少保留一个功能面板', 'info')
      return
    }
    set({ visiblePanes: next })
  },

  setPaneVisible: (paneId, visible) => {
    const next = { ...get().visiblePanes, [paneId]: visible }
    if (!Object.values(next).some(Boolean)) return
    set({ visiblePanes: next })
  },

  applyWorkspaceMode: (mode) => {
    if (mode === 'focus-pdf') {
      set({
        layoutPreset: 'wide-3pane',
        sidebarCollapsed: true,
        visiblePanes: { pdf: true, bilingual: false, 'ai-notes': false },
        windowMenuOpen: false
      })
    } else if (mode === 'bilingual') {
      set({
        layoutPreset: 'wide-3pane',
        visiblePanes: { pdf: true, bilingual: true, 'ai-notes': false },
        windowMenuOpen: false
      })
    } else if (mode === 'ai-study') {
      set({
        layoutPreset: 'wide-3pane',
        visiblePanes: { pdf: true, bilingual: false, 'ai-notes': true },
        windowMenuOpen: false
      })
    } else {
      set({
        layoutPreset: 'wide-3pane',
        visiblePanes: { pdf: true, bilingual: true, 'ai-notes': true },
        windowMenuOpen: false
      })
    }
  },

  detachPane: async (paneId) => {
    set({ windowMenuOpen: false })
    const ids = await window.paperApi.wm.detachPane(paneId)
    set({ detachedPanes: ids })
    get().showToast('已分离到独立窗口（支持拖至副屏或置顶）', 'success')
  },

  dockPane: async (paneId) => {
    const ids = await window.paperApi.wm.dockPane(paneId)
    set((s) => ({
      detachedPanes: ids,
      visiblePanes: { ...s.visiblePanes, [paneId]: true }
    }))
  },

  dockAllPanes: async () => {
    set({ windowMenuOpen: false })
    await window.paperApi.wm.dockAll()
    set({
      detachedPanes: [],
      visiblePanes: { pdf: true, bilingual: true, 'ai-notes': true }
    })
    get().showToast('已收回全部独立窗口', 'success')
  },

  setWindowMenuOpen: (open) => {
    if (open) window.paperApi.webview.hideAll()
    set({ windowMenuOpen: open })
  },

  setOverlayBlocking: (open) => {
    if (open) window.paperApi.webview.hideAll()
    set({ overlayBlocking: open })
  },

  setUiZoom: async (factor) => {
    const applied = window.paperApi.ui.setZoomFactor(factor)
    set({ uiZoom: applied })
    emitCrossWindow(get, { uiZoom: applied })
    const saved = await window.paperApi.settings.save({ uiZoom: applied })
    set({ settings: saved })
  },

  stepUiZoom: async (delta) => {
    const current = get().uiZoom
    const next = Math.round((current + delta) * 100) / 100
    await get().setUiZoom(next)
    get().showToast(`界面缩放：${Math.round(get().uiZoom * 100)}%`, 'info')
  },

  setRightTab: (tab) => {
    get().updatePaperWorkspace({ rightTab: tab })
    if (
      tab === 'gemini' ||
      tab === 'deepseek' ||
      tab === 'claude' ||
      tab === 'chatgpt' ||
      tab === 'agy' ||
      tab === 'codex' ||
      tab === 'api'
    ) {
      set({ rightTab: tab, lastAiTab: tab })
      emitCrossWindow(get, { rightTab: tab, lastAiTab: tab })
    } else {
      set({ rightTab: tab })
      emitCrossWindow(get, { rightTab: tab })
    }
    window.paperApi.settings.save({ lastRightTab: tab }).catch(() => {})
  },
  setClassicRightTab: (tab) => {
    if (tab !== 'bilingual') get().updatePaperWorkspace({ rightTab: tab })
    if (
      tab === 'gemini' ||
      tab === 'deepseek' ||
      tab === 'claude' ||
      tab === 'chatgpt' ||
      tab === 'agy' ||
      tab === 'codex' ||
      tab === 'api'
    ) {
      set({ classicRightTab: tab, lastAiTab: tab })
    } else {
      set({ classicRightTab: tab })
    }
  },
  setClassicSplitAi: (split) => set({ classicSplitAi: split }),

  updateSettings: async (partial, opts) => {
    const saved = await window.paperApi.settings.save(partial)
    const zoom = window.paperApi.ui.setZoomFactor(saved.uiZoom || 1.05)
    set({
      settings: { ...saved, uiZoom: zoom },
      layoutPreset: saved.layoutPreset,
      bilingualMode: saved.bilingualMode || 'mono',
      uiZoom: zoom
    })
    emitCrossWindow(get, {
      bilingualMode: saved.bilingualMode || 'mono',
      ...(partial.appearance ? { appearance: saved.appearance } : {}),
      ...(typeof partial.geminiEdgeBridge === 'boolean'
        ? { geminiEdgeBridge: Boolean(saved.geminiEdgeBridge) }
        : {}),
      uiZoom: zoom
    })
    if (!opts?.silent) {
      get().showToast('设置已保存', 'success')
    }
  },

  sendToWebAi: async (target, prompt, imageBase64, draftOnly) => {
    const { layoutPreset, detachedPanes, classicSplitAi, settings } = get()
    const isEdgeBridge = target === 'gemini' && Boolean(settings.geminiEdgeBridge)

    if (!isEdgeBridge) {
      if (draftOnly && (IS_DETACHED_WINDOW || detachedPanes.includes('ai-notes'))) {
        emitCrossWindow(get, aiDraftWindowPatch(target))
      } else if (layoutPreset !== 'classic-3pane' || classicSplitAi) {
        set((s) => ({
          rightTab: target,
          lastAiTab: target,
          visiblePanes: { ...s.visiblePanes, 'ai-notes': true }
        }))
      } else {
        set((s) => ({
          classicRightTab: target,
          lastAiTab: target,
          visiblePanes: { ...s.visiblePanes, 'ai-notes': true }
        }))
      }
      // Small delay to ensure WebContentsView has been positioned/loaded
      await new Promise((r) => setTimeout(r, 250))
    }
    const hasPrompt = Boolean(prompt && prompt.trim())
    const autoSendFlag = isEdgeBridge
      ? hasPrompt && !draftOnly && Boolean(get().settings.geminiEdgeAutoSend)
      : hasPrompt && !draftOnly && get().settings.autoSendWebAi
    const res = await window.paperApi.webview.injectAsk(
      target,
      prompt,
      imageBase64,
      autoSendFlag
    )
    const label =
      target === 'gemini'
        ? 'Gemini'
        : target === 'deepseek'
          ? 'DeepSeek'
          : target === 'claude'
            ? 'Claude'
            : 'ChatGPT'
    if (res.ok) {
      if (res.bridgedToEdge) {
        if (res.launched) {
          get().showToast(
            res.reason || '已打开 Edge Gemini 窗口并复制内容，加载后按 Ctrl+V 粘贴',
            'info'
          )
        } else if (res.sent) {
          get().showToast('已桥接至 Edge Gemini 并自动发送', 'success')
        } else {
          get().showToast(
            get().settings.geminiEdgeAutoPaste !== false
              ? '已切至 Edge Gemini 并自动粘贴（如未入框直接按 Ctrl+V）'
              : '已复制并切至 Edge Gemini，按 Ctrl+V 粘贴即可',
            'success'
          )
        }
      } else if (res.clipboardOnly) {
        get().showToast(
          !hasPrompt && imageBase64
            ? `截图已复制到剪贴板，在 ${label} 输入框按 Ctrl+V 粘贴`
            : `内容已复制到剪贴板，在 ${label} 输入框按 Ctrl+V 粘贴`,
          'info'
        )
      } else if (!hasPrompt && imageBase64) {
        get().showToast(`截图已粘贴到 ${label} 对话框（请自行输入问题）`, 'success')
      } else {
        get().showToast(
          res.sent ? `已发送至 ${label} 网页端` : `已自动填入 ${label} 输入框（按 Enter 发送）`,
          'success'
        )
      }
    } else {
      get().showToast(res.reason || '已复制到剪贴板，请直接 Ctrl+V 粘贴到网页端', 'info')
    }
  },

  sendToApiChat: (prompt, imageDataUrl, page, draftOnly) => {
    const { layoutPreset, detachedPanes, classicSplitAi } = get()
    const ask: PendingApiAsk = { prompt, imageDataUrl, page, draftOnly, nonce: Date.now() }
    if (draftOnly && (IS_DETACHED_WINDOW || detachedPanes.includes('ai-notes'))) {
      emitCrossWindow(get, { ...aiDraftWindowPatch('api'), pendingApiAsk: ask })
      get().showToast('已填入 API 输入框，请手动发送', 'info')
      return
    }
    if (detachedPanes.includes('ai-notes')) {
      emitCrossWindow(get, { rightTab: 'api', lastAiTab: 'api', pendingApiAsk: ask })
      get().showToast(prompt.trim() ? '已发送到独立的 AI 问答窗口' : '截图已附加到独立 AI 窗口（请自行输入问题）', 'info')
      return
    }
    if (layoutPreset !== 'classic-3pane' || (draftOnly && classicSplitAi)) {
      set((s) => ({
        rightTab: 'api',
        lastAiTab: 'api',
        visiblePanes: { ...s.visiblePanes, 'ai-notes': true },
        pendingApiAsk: ask
      }))
    } else {
      set((s) => ({
        classicRightTab: 'api',
        lastAiTab: 'api',
        visiblePanes: { ...s.visiblePanes, 'ai-notes': true },
        pendingApiAsk: ask
      }))
    }
  },

  sendToCodex: (prompt, imageDataUrl, pdfPath, page, draftOnly) => {
    const { layoutPreset, detachedPanes, classicSplitAi } = get()
    const ask: PendingCodexAsk = { prompt, imageDataUrl, pdfPath, page, draftOnly, nonce: Date.now() }
    if (draftOnly && (IS_DETACHED_WINDOW || detachedPanes.includes('ai-notes'))) {
      emitCrossWindow(get, { ...aiDraftWindowPatch('codex'), pendingCodexAsk: ask })
      get().showToast('已填入 Codex 输入框，请手动发送', 'info')
      return
    }
    if (detachedPanes.includes('ai-notes')) {
      emitCrossWindow(get, { rightTab: 'codex', lastAiTab: 'codex', pendingCodexAsk: ask })
      get().showToast(prompt.trim() ? '已发送到独立 Codex 窗口' : '已附加到独立 Codex 对话框', 'info')
      return
    }
    if (layoutPreset !== 'classic-3pane' || (draftOnly && classicSplitAi)) {
      set((s) => ({
        rightTab: 'codex',
        lastAiTab: 'codex',
        visiblePanes: { ...s.visiblePanes, 'ai-notes': true },
        pendingCodexAsk: ask
      }))
    } else {
      set((s) => ({
        classicRightTab: 'codex',
        lastAiTab: 'codex',
        visiblePanes: { ...s.visiblePanes, 'ai-notes': true },
        pendingCodexAsk: ask
      }))
    }
  },

  sendToAgy: (prompt, imageDataUrl, pdfPath, page, draftOnly) => {
    const { layoutPreset, detachedPanes, classicSplitAi } = get()
    const ask: PendingAgyAsk = { prompt, imageDataUrl, pdfPath, page, draftOnly, nonce: Date.now() }
    if (draftOnly && (IS_DETACHED_WINDOW || detachedPanes.includes('ai-notes'))) {
      emitCrossWindow(get, { ...aiDraftWindowPatch('agy'), pendingAgyAsk: ask })
      get().showToast('已填入 AGY 输入框，请手动发送', 'info')
      return
    }
    if (detachedPanes.includes('ai-notes')) {
      emitCrossWindow(get, { rightTab: 'agy', lastAiTab: 'agy', pendingAgyAsk: ask })
      get().showToast(prompt.trim() ? '已发送到独立 AGY 窗口' : '已附加到独立 AGY 对话框', 'info')
      return
    }
    if (layoutPreset !== 'classic-3pane' || (draftOnly && classicSplitAi)) {
      set((s) => ({
        rightTab: 'agy',
        lastAiTab: 'agy',
        visiblePanes: { ...s.visiblePanes, 'ai-notes': true },
        pendingAgyAsk: ask
      }))
    } else {
      set((s) => ({
        classicRightTab: 'agy',
        lastAiTab: 'agy',
        visiblePanes: { ...s.visiblePanes, 'ai-notes': true },
        pendingAgyAsk: ask
      }))
    }
  },

  sendPdfFileToAi: async (target) => {
    const { activePdfPath, layoutPreset, detachedPanes } = get()
    if (!activePdfPath) {
      get().showToast('请先打开一篇论文 PDF', 'info')
      return
    }

    if (target === 'codex') {
      get().sendToCodex('', undefined, activePdfPath)
      const name = activePdfPath.split(/[\\/]/).pop() || 'paper.pdf'
      get().showToast(`已将论文源文件「${name}」附加到 Codex 对话框，可直接输入问题`, 'success')
      return
    }

    if (target === 'agy') {
      get().sendToAgy('', undefined, activePdfPath)
      const name = activePdfPath.split(/[\\/]/).pop() || 'paper.pdf'
      get().showToast(`已将论文源文件「${name}」附加到 AGY 对话框，可直接输入问题`, 'success')
      return
    }

    if (target === 'api') {
      try {
        get().showToast('正在提取论文全文附加到 API 对话...', 'info')
        const extracted = await window.paperApi.sidecar.extractText(activePdfPath)
        const ask: PendingApiAsk = { prompt: '', attachedPdf: extracted, nonce: Date.now() }
        if (detachedPanes.includes('ai-notes')) {
          emitCrossWindow(get, { rightTab: 'api', lastAiTab: 'api', pendingApiAsk: ask })
        } else {
          set((s) => ({
            ...(layoutPreset !== 'classic-3pane' ? { rightTab: 'api' as const } : { classicRightTab: 'api' as const }),
            lastAiTab: 'api' as const,
            visiblePanes: { ...s.visiblePanes, 'ai-notes': true },
            pendingApiAsk: ask
          }))
        }
        get().showToast(`已附加论文「${extracted.fileName}」到 API 对话框，可直接输入问题`, 'success')
      } catch (err) {
        get().showToast(`提取论文失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
      }
      return
    }

    // Web AI (DeepSeek / Gemini): attach real source PDF file directly
    const isEdgeBridge = target === 'gemini' && Boolean(get().settings.geminiEdgeBridge)
    if (!isEdgeBridge) {
      if (layoutPreset !== 'classic-3pane') {
        set((s) => ({
          rightTab: target,
          lastAiTab: target,
          visiblePanes: { ...s.visiblePanes, 'ai-notes': true }
        }))
      } else {
        set((s) => ({
          classicRightTab: target,
          lastAiTab: target,
          visiblePanes: { ...s.visiblePanes, 'ai-notes': true }
        }))
      }
      await new Promise((r) => setTimeout(r, 260))
    }
    const label =
      target === 'gemini'
        ? 'Gemini'
        : target === 'deepseek'
          ? 'DeepSeek'
          : target === 'claude'
            ? 'Claude'
            : 'ChatGPT'
    const res = await window.paperApi.webview.attachFile(target, activePdfPath)
    if (res.ok) {
      const name = activePdfPath.split(/[\\/]/).pop() || 'paper.pdf'
      get().showToast(
        res.reason ||
          (res.method === 'reveal'
            ? `已定位论文文件「${name}」，请直接拖入 ${label} 上传`
            : `已将论文源文件「${name}」发送到 ${label} 对话框`),
        'success'
      )
    } else {
      get().showToast(res.reason || `发送 PDF 到 ${label} 失败`, 'error')
    }
  },

  sendNoteToAi: async (notePath) => {
    const { lastAiTab, layoutPreset, detachedPanes, settings } = get()
    const target: AiTabTarget = settings.geminiEdgeBridge ? 'gemini' : lastAiTab || 'api'
    const name = notePath.split(/[\\/]/).pop() || 'note.md'

    if (target === 'codex') {
      const ask: PendingCodexAsk = { prompt: '', notePath, nonce: Date.now() }
      if (detachedPanes.includes('ai-notes')) {
        emitCrossWindow(get, { rightTab: 'codex', lastAiTab: 'codex', pendingCodexAsk: ask })
      } else {
        set((s) => ({
          ...(layoutPreset !== 'classic-3pane' ? { rightTab: 'codex' as const } : { classicRightTab: 'codex' as const }),
          lastAiTab: 'codex' as const,
          visiblePanes: { ...s.visiblePanes, 'ai-notes': true },
          pendingCodexAsk: ask
        }))
      }
      get().showToast(`已将笔记「${name}」导入 Codex 对话框`, 'success')
      return
    }

    if (target === 'agy') {
      const ask: PendingAgyAsk = { prompt: '', notePath, nonce: Date.now() }
      if (detachedPanes.includes('ai-notes')) {
        emitCrossWindow(get, { rightTab: 'agy', lastAiTab: 'agy', pendingAgyAsk: ask })
      } else {
        set((s) => ({
          ...(layoutPreset !== 'classic-3pane' ? { rightTab: 'agy' as const } : { classicRightTab: 'agy' as const }),
          lastAiTab: 'agy' as const,
          visiblePanes: { ...s.visiblePanes, 'ai-notes': true },
          pendingAgyAsk: ask
        }))
      }
      get().showToast(`已将笔记「${name}」导入 AGY 对话框`, 'success')
      return
    }

    const content = await window.paperApi.notes.read(notePath)
    if (target === 'api') {
      const ask: PendingApiAsk = { prompt: '', attachedNote: { name, content }, nonce: Date.now() }
      if (detachedPanes.includes('ai-notes')) {
        emitCrossWindow(get, { rightTab: 'api', lastAiTab: 'api', pendingApiAsk: ask })
      } else {
        set((s) => ({
          ...(layoutPreset !== 'classic-3pane' ? { rightTab: 'api' as const } : { classicRightTab: 'api' as const }),
          lastAiTab: 'api' as const,
          visiblePanes: { ...s.visiblePanes, 'ai-notes': true },
          pendingApiAsk: ask
        }))
      }
      get().showToast(`已将笔记「${name}」导入 API 对话框`, 'success')
      return
    }

    // Gemini / DeepSeek Web
    await get().sendToWebAi(target, `以下是我的论文笔记《${name}》：\n\n${content}`)
  },

  addChatMessage: (msg) => set((s) => ({ chatMessages: [...s.chatMessages, msg] })),
  clearChatMessages: () => set({ chatMessages: [] }),
  consumePendingApiAsk: () => set({ pendingApiAsk: null }),
  consumePendingCodexAsk: () => set({ pendingCodexAsk: null }),
  consumePendingAgyAsk: () => set({ pendingAgyAsk: null }),

  setSettingsOpen: (open) => {
    if (open) window.paperApi.webview.hideAll()
    set({ settingsOpen: open })
  },

  openSettings: (tab) => {
    window.paperApi.webview.hideAll()
    set({ settingsOpen: true, settingsTabRequest: tab ?? null })
  },

  clearSettingsTabRequest: () => set({ settingsTabRequest: null }),

  setCommandPaletteOpen: (open) => {
    if (open) window.paperApi.webview.hideAll()
    set({ commandPaletteOpen: open })
  }
}))

import type {
  AgyConfigInfo,
  AgyRunRequest,
  AgyStreamEvent,
  ApiReasoningEffort,
  AppSettings,
  ChatMessage,
  CitationFormat,
  CodexConfigInfo,
  CodexRunRequest,
  CodexStreamEvent,
  DataDirInfo,
  DataDirMode,
  EditedPdfLinePayload,
  FileTreeNode,
  CircuitProgress,
  CircuitRequest,
  ResourceDownloadEvent,
  SettingsExportOptions,
  SettingsExportResult,
  SettingsImportPreview,
  PaperDetails,
  PaperDetailsRecord,
  PaperWorkspacePreferences,
  NormRect,
  PaneId,
  PaperDataCategory,
  PdfAnnotation,
  PdfMeta,
  PdfTextBlock,
  RegionCropResult,
  SidecarHealth,
  TranslationCacheInfo,
  TranslationJobStatus,
  TranslationJobs,
  VaultDataOverview,
  BrowserIdentityId,
  WebAiTarget,
  WebBrowserIdentityState,
  WebViewBounds
} from '@shared/types'

export interface PaperApi {
  window: {
    minimize: () => Promise<void>
    toggleMaximize: () => Promise<boolean>
    isMaximized: () => Promise<boolean>
    onMaximizedChanged: (callback: (maximized: boolean) => void) => () => void
    close: () => Promise<void>
    toggleAlwaysOnTop: () => Promise<boolean>
  }
  wm: {
    requestSnapshot: () => Promise<void>
    detachPane: (paneId: PaneId) => Promise<PaneId[]>
    dockPane: (paneId: PaneId) => Promise<PaneId[]>
    dockAll: () => Promise<PaneId[]>
    getDetachedPanes: () => Promise<PaneId[]>
    broadcastState: (patch: Record<string, unknown>) => Promise<boolean>
    onDetachedChanged: (cb: (ids: PaneId[]) => void) => () => void
    onStateSync: (cb: (patch: Record<string, unknown>) => void) => () => void
    onRequestSnapshot: (cb: () => void) => () => void
  }
  ui: {
    onZoomShortcut: (cb: (action: 'in' | 'out' | 'reset') => void) => () => void
    setZoomFactor: (factor: number) => number
    getZoomFactor: () => number
    copyImageToClipboard: (dataUrl: string) => Promise<boolean>
    clearCropClipboard: () => Promise<boolean>
  }
  settings: {
    get: () => Promise<AppSettings>
    save: (partial: Partial<AppSettings>) => Promise<AppSettings>
    exportConfig: (options: SettingsExportOptions) => Promise<SettingsExportResult | null>
    pickImportConfig: () => Promise<SettingsImportPreview | null>
    applyImportedConfig: (
      patch: Partial<AppSettings>,
      keepExistingSecrets?: boolean,
      trustChangedBaseUrls?: boolean
    ) => Promise<AppSettings>
  }
  vault: {
    onChanged: (callback: (root: string) => void) => () => void
    pickFolder: () => Promise<string | null>
    scan: (vaultRoot: string) => Promise<FileTreeNode[]>
    readPdfBytes: (filePath: string) => Promise<Uint8Array>
    openInExplorer: (filePath: string) => Promise<void>
    openPaperDataDir: (vaultRoot: string, pdfPath: string) => Promise<string>
    openWithDefault: (filePath: string) => Promise<string>
    createFolder: (parentDir: string, name: string) => Promise<string>
    createMarkdown: (parentDir: string, title: string) => Promise<string>
    rename: (oldPath: string, newName: string) => Promise<string>
    duplicate: (filePath: string) => Promise<string>
    move: (srcPath: string, defaultDir?: string) => Promise<string | null>
    moveToDir: (srcPath: string, destDir: string) => Promise<string>
    copyToDir: (srcPaths: string[], destDir: string) => Promise<string[]>
    setClipboard: (paths: string[]) => Promise<string[]>
    pasteToDir: (destDir: string) => Promise<string[]>
    undo: () => Promise<{
      ok: boolean
      kind?: string
      label?: string
      restoredPaths?: string[]
      removedPaths?: string[]
      renamedFrom?: string
      renamedTo?: string
      error?: string
    }>
    redo: () => Promise<{
      ok: boolean
      kind?: string
      label?: string
      restoredPaths?: string[]
      removedPaths?: string[]
      renamedFrom?: string
      renamedTo?: string
      error?: string
    }>
    trash: (targetPath: string) => Promise<{ ok: boolean; canUndo: boolean }>
    inspectData: (vaultRoot: string) => Promise<VaultDataOverview>
    clearPaperData: (
      vaultRoot: string,
      paperStem: string,
      category: PaperDataCategory
    ) => Promise<{ removedCount: number; freedBytes: number }>
    clearAllDataByCategory: (
      vaultRoot: string,
      category: 'pdfTrans' | 'mdTrans' | 'assets'
    ) => Promise<{ removedCount: number; freedBytes: number }>
    copyText: (text: string) => Promise<boolean>
    startDrag: (targetPath: string) => void
    getPathForFile: (file: File) => string
  }
  annotations: {
    get: (vaultRoot: string, pdfPath: string) => Promise<PdfAnnotation[]>
    save: (vaultRoot: string, pdfPath: string, list: PdfAnnotation[]) => Promise<boolean>
  }
  notes: {
    writeOnClose: (filePath: string, content: string) => string
    getForPdf: (vaultRoot: string, pdfPath: string) => Promise<{ notePath: string; content: string; exists: boolean }>
    read: (filePath: string) => Promise<string>
    write: (filePath: string, content: string) => Promise<boolean>
    appendToPaper: (
      vaultRoot: string,
      pdfPath: string,
      section: string
    ) => Promise<{ notePath: string; content: string }>
    createStandalone: (
      vaultRoot: string,
      title: string,
      body: string,
      sourcePdfPath?: string
    ) => Promise<{ notePath: string; content: string; safeTitle: string }>
    exportAuto: (
      vaultRoot: string,
      body: string,
      sourcePdfPath?: string
    ) => Promise<{ notePath: string; fileName: string; content: string }>
    suggestTitle: (
      vaultRoot: string,
      body: string,
      sourcePdfPath?: string
    ) => Promise<string>
    listForPaper: (
      vaultRoot: string,
      pdfPath?: string
    ) => Promise<{
      dirPath: string
      notes: Array<{
        path: string
        name: string
        stem: string
        isPrimary: boolean
        bytes: number
        mtimeMs: number
      }>
    }>
    saveAsset: (vaultRoot: string, base64: string, prefix?: string) => Promise<string>
  }
  sidecar: {
    health: () => Promise<SidecarHealth>
    start: () => Promise<SidecarHealth>
    onHealthChanged: (cb: (health: SidecarHealth) => void) => () => void
    pdfMeta: (pdfPath: string) => Promise<PdfMeta>
    cropRegion: (payload: {
      pdfPath: string
      page: number
      rect: NormRect
      vaultRoot?: string
    }) => Promise<RegionCropResult>
    textBlocks: (pdfPath: string, page: number) => Promise<{ blocks: PdfTextBlock[] }>
    editLines: (payload: {
      pdfPath: string
      page: number
      lines: EditedPdfLinePayload[]
      vaultRoot?: string
    }) => Promise<{ ok: boolean }>
    editText: (payload: {
      pdfPath: string
      page: number
      rect: NormRect
      newText: string
      newHtml?: string
      fontSize: number
      lineHeightPt?: number
      textIndentPt?: number
      color: string
      fontFamily?: 'serif' | 'sans' | 'mono'
      textAlign?: 'left' | 'justify' | 'center'
      bold?: boolean
      italic?: boolean
      vaultRoot?: string
    }) => Promise<{ ok: boolean; backupPath?: string }>
    undoPdf: (pdfPath: string) => Promise<{ ok: boolean; canUndo: boolean; canRedo: boolean }>
    redoPdf: (pdfPath: string) => Promise<{ ok: boolean; canUndo: boolean; canRedo: boolean }>
    readPdfAnnotations: (pdfPath: string) => Promise<{ annotations: PdfAnnotation[] }>
    writeAnnotationsToPdf: (payload: {
      pdfPath: string
      annotations: PdfAnnotation[]
      vaultRoot?: string
    }) => Promise<{ ok: boolean }>
    translateStart: (payload: {
      pdfPath: string
      vaultRoot: string
      mode: 'page' | 'full'
      page?: number
      engine?: 'pdf2zh' | 'llm-overlay' | 'codex-overlay' | 'agy-overlay'
      service?: string
    }) => Promise<TranslationJobStatus>
    translateStatus: (jobId: string) => Promise<TranslationJobStatus>
    translationJobs: (pdfPath: string, vaultRoot: string) => Promise<TranslationJobs>
    translateCache: (pdfPath: string, vaultRoot: string) => Promise<TranslationCacheInfo>
    translateMdStart: (pdfPath: string, vaultRoot: string) => Promise<TranslationJobStatus>
    translateMdLoad: (
      pdfPath: string,
      vaultRoot?: string
    ) => Promise<{ exists: boolean; mdPath: string | null; content: string }>
    summaryStart: (pdfPath: string, vaultRoot: string) => Promise<TranslationJobStatus>
    summaryLoad: (
      pdfPath: string,
      vaultRoot?: string
    ) => Promise<{ exists: boolean; mdPath: string | null; content: string }>
    extractText: (pdfPath: string) => Promise<{ fileName: string; pageCount: number; text: string }>
    addTextBox: (payload: {
      pdfPath: string
      page: number
      rect: NormRect
      text: string
      fontSize: number
      color: string
      fontFamily?: 'serif' | 'sans' | 'mono'
      bold?: boolean
      italic?: boolean
    }) => Promise<{ ok: boolean }>
  }
  webview: {
    syncBounds: (target: WebAiTarget | null, bounds: WebViewBounds, visible: boolean) => Promise<boolean>
    hideAll: () => Promise<boolean>
    reload: (target: WebAiTarget) => Promise<boolean>
    goHome: (target: WebAiTarget) => Promise<boolean>
    goBack: (target: WebAiTarget) => Promise<boolean>
    openExternal: (target: WebAiTarget) => Promise<boolean>
    readClipboardMarkdown: () => Promise<{ ok: boolean; markdown?: string; reason?: string }>
    injectAsk: (
      target: WebAiTarget,
      prompt: string,
      imageBase64?: string,
      autoSend?: boolean
    ) => Promise<{
      ok: boolean
      reason?: string
      imageAttached?: boolean
      sent?: boolean
      clipboardOnly?: boolean
      bridgedToEdge?: boolean
      launched?: boolean
    }>
    attachFile: (
      target: WebAiTarget,
      filePath: string
    ) => Promise<{ ok: boolean; method?: string; reason?: string }>
    captureLastResponse: (
      target: WebAiTarget
    ) => Promise<{ ok: boolean; markdown?: string; text?: string; reason?: string }>
    clearCache: (target: WebAiTarget | 'all', includeCookies?: boolean) => Promise<WebAiTarget[]>
    identityState: () => Promise<WebBrowserIdentityState>
    setIdentity: (
      target: WebAiTarget | 'all',
      identityId: BrowserIdentityId
    ) => Promise<{
      ok: boolean
      identityId?: BrowserIdentityId
      changed?: boolean
      targets?: WebAiTarget[]
      reason?: string
    }>
  }
  edgeBridge: {
    openGemini: (
      appWindow?: boolean,
      focusIfOpen?: boolean
    ) => Promise<{ ok: boolean; launched?: boolean; reason?: string }>
    tileSideBySide: (appWindow?: boolean) => Promise<{ ok: boolean; launched?: boolean; reason?: string }>
    dockOverPane: (
      rect: { x: number; y: number; width: number; height: number },
      appWindow?: boolean
    ) => Promise<{ ok: boolean; launched?: boolean; reason?: string }>
    status: () => Promise<{ edgeInstalled: boolean; windowOpen: boolean; title?: string }>
  }
  ai: {
    quickTranslate: (selectedText: string, paperTitle?: string) => Promise<string>
    chat: (
      history: ChatMessage[],
      paperTitle?: string,
      options?: { model?: string; reasoningEffort?: ApiReasoningEffort }
    ) => Promise<string>
    generateStructuredNote: (paperTitle: string, excerpts: string[]) => Promise<string>
    listModels: (
      provider?: 'deepseek' | 'gemini' | 'openai' | 'custom',
      overrideConfig?: { apiKey?: string; baseUrl?: string }
    ) => Promise<{ ok: boolean; models: string[]; error?: string }>
  }
  codex: {
    info: () => Promise<CodexConfigInfo>
    run: (req: CodexRunRequest) => Promise<{ ok: boolean; threadId?: string; message?: string; error?: string }>
    cancel: () => Promise<boolean>
    onEvent: (cb: (ev: CodexStreamEvent) => void) => () => void
  }
  agy: {
    info: (forceRefresh?: boolean) => Promise<AgyConfigInfo>
    run: (req: AgyRunRequest) => Promise<{ ok: boolean; threadId?: string; message?: string; error?: string }>
    cancel: () => Promise<boolean>
    onEvent: (cb: (ev: AgyStreamEvent) => void) => () => void
  }
  paperDetails: {
    keywords: (vault: string, pdf: string, input: string) => Promise<string[]>
    load: (vaultPath: string, pdfPath: string) => Promise<PaperDetailsRecord>
    save: (vaultPath: string, pdfPath: string, signature: string, details: PaperDetails) => Promise<string>
    lookupDoi: (doi: string) => Promise<Partial<PaperDetails> | null>
    formatCitation: (details: PaperDetails, format: CitationFormat) => Promise<string>
    copyCitation: (details: PaperDetails, format: CitationFormat) => Promise<string>
  }
  paperWorkspace: {
    load: (vaultPath: string, pdfPath: string) => Promise<PaperWorkspacePreferences>
    save: (vaultPath: string, pdfPath: string, patch: PaperWorkspacePreferences) => Promise<void>
  }
  circuit: {
    cancel: () => Promise<void>
    test: (image?: string) => Promise<string>
    convert: (req: CircuitRequest) => Promise<string>
    status: () => Promise<CircuitProgress | null>
    onProgress: (cb: (event: CircuitProgress) => void) => () => void
  }
  dataDir: {
    getInfo: () => Promise<DataDirInfo>
    pickCustom: (migrateCurrent?: boolean) => Promise<DataDirInfo | null>
    setMode: (mode: DataDirMode, migrateCurrent?: boolean) => Promise<DataDirInfo>
    openFolder: () => Promise<string>
    relaunch: () => Promise<boolean>
  }
  downloads: {
    onProgress: (cb: (ev: ResourceDownloadEvent) => void) => () => void
  }
}

declare global {
  interface Window {
    paperApi: PaperApi
  }
}

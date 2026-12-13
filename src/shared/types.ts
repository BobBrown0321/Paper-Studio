export type LayoutPreset = 'wide-3pane' | 'l-split' | 'classic-3pane'
export type PaneId = 'pdf' | 'bilingual' | 'ai-notes'
export type ThemeMode = 'dark' | 'light'
export type ColorPaletteId =
  | 'agy-midnight'
  | 'obsidian-violet'
  | 'emerald-slate'
  | 'rose-noir'
  | 'graphite-gold'
  | 'deep-ocean'
  | 'indigo-night'
  | 'amber-night'
  | 'paper-light'
  | 'warm-parchment'
  | 'mist-blue'
  | 'mint-fresh'
  | 'peach-cream'
  | 'lavender-mist'
export interface ThemeColors {
  background: string
  foreground: string
  accent: string
}

export interface ThemeProfile {
  preset: ColorPaletteId
  colors?: ThemeColors
  /** 由用户保存的自定义预设 id（仅作标记，实际颜色见 colors） */
  customId?: string
}

export interface CustomThemePreset {
  id: string
  name: string
  mode: ThemeMode
  colors: ThemeColors
}

export interface AppearanceSettings {
  mode: ThemeMode | 'system'
  contrast: 'default' | 'strong'
  light: ThemeProfile
  dark: ThemeProfile
  /** 用户自己保存的配色方案 */
  customPresets?: CustomThemePreset[]
}

export type WebAiTarget = 'gemini' | 'deepseek' | 'claude' | 'chatgpt'
export type SettingsTabId =
  | 'appearance'
  | 'workspace'
  | 'ai'
  | 'browser'
  | 'prompts'
  | 'translate'
  | 'data'
  | 'backup'
  | 'about'
export type RightTab = 'gemini' | 'deepseek' | 'claude' | 'chatgpt' | 'agy' | 'codex' | 'api' | 'notes'
export type ClassicRightTab = 'bilingual' | 'gemini' | 'deepseek' | 'claude' | 'chatgpt' | 'agy' | 'codex' | 'api' | 'notes'
export type AiTabTarget = 'gemini' | 'deepseek' | 'claude' | 'chatgpt' | 'agy' | 'codex' | 'api'
export type CodexReasoningEffort = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra'
export type CodexApprovalMode = 'read-only' | 'on-request' | 'approve-for-me' | 'full-access'
export type AgyApprovalMode = 'default' | 'auto' | 'full-access'
export type ApiReasoningEffort = 'none' | 'low' | 'medium' | 'high'

export interface AgyModelInfo {
  slug: string
  displayName: string
}

export interface AgyConfigInfo {
  available: boolean
  binaryPath: string | null
  defaultModel: string
  models: AgyModelInfo[]
}

export interface AgyRunRequest {
  runId: string
  prompt: string
  model?: string
  approvalMode: AgyApprovalMode
  cwd?: string
  imageDataUrl?: string
  pdfPath?: string
  notePaths?: string[]
  threadId?: string
}

export interface AgyStreamEvent {
  runId: string
  type: 'thread' | 'tool' | 'message' | 'status' | 'done' | 'error'
  threadId?: string
  text?: string
}

export interface CodexModelInfo {
  slug: string
  supportsImage?: boolean
  displayName: string
  efforts: CodexReasoningEffort[]
}

export interface CodexConfigInfo {
  available: boolean
  binaryPath: string | null
  defaultModel: string
  defaultEffort: CodexReasoningEffort
  models: CodexModelInfo[]
}

export interface CodexRunRequest {
  runId: string
  prompt: string
  model?: string
  reasoningEffort: CodexReasoningEffort
  approvalMode: CodexApprovalMode
  cwd?: string
  imageDataUrl?: string
  pdfPath?: string
  threadId?: string
}

export interface CodexStreamEvent {
  runId: string
  type: 'thread' | 'reasoning' | 'tool' | 'message' | 'status' | 'done' | 'error'
  threadId?: string
  text?: string
}

export type PaperDataCategory = 'pdfTrans' | 'mdTrans' | 'notes' | 'assets' | 'metadata' | 'workspace' | 'all'

export interface PaperDataCategoryStats {
  count: number
  bytes: number
}

export interface PaperDataEntry {
  paperStem: string
  dirPath: string
  totalBytes: number
  pdfTrans: PaperDataCategoryStats
  mdTrans: PaperDataCategoryStats
  notes: PaperDataCategoryStats
  assets: PaperDataCategoryStats
  metadata: PaperDataCategoryStats
  workspace: PaperDataCategoryStats
}

export interface VaultDataOverview {
  dataRoot: string
  exists: boolean
  totalBytes: number
  papers: PaperDataEntry[]
  sharedAssets: PaperDataCategoryStats
}
export type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink' | 'purple'

export interface NormRect {
  x: number
  y: number
  w: number
  h: number
}

export interface FileTreeNode {
  name: string
  path: string
  relativePath: string
  type: 'file' | 'folder'
  ext?: string
  children?: FileTreeNode[]
  hasNote?: boolean
  hasTranslation?: boolean
}

export interface PdfOutlineItem {
  title: string
  page: number
  level: number
}

export interface PdfMeta {
  page_count: number
  title: string
  author: string
  subject: string
  outline: PdfOutlineItem[]
  sha256: string
}

export interface PdfAnnotation {
  id: string
  pdfPath: string
  page: number
  type: 'highlight' | 'underline' | 'note' | 'region'
  color: HighlightColor
  rects: NormRect[]
  selectedText: string
  comment?: string
  translation?: string
  imageRelativePath?: string
  createdAt: string
  updatedAt: string
}

export interface PdfTextLine {
  id: string
  rect: NormRect
  text: string
  html: string
  fontSize: number
  color: string
}

export interface PdfTextBlock {
  id: string
  page: number
  rect: NormRect
  text: string
  html?: string
  lines?: PdfTextLine[]
  fontSize: number
  lineHeightPt?: number
  textIndentPt?: number
  color: string
  fontFamily?: 'serif' | 'sans' | 'mono'
  textAlign?: 'left' | 'justify' | 'center'
}

export interface EditedPdfLinePayload {
  rect: NormRect
  newText: string
  newHtml: string
  fontSize: number
  color: string
  fontFamily?: 'serif' | 'sans' | 'mono'
  bold?: boolean
  italic?: boolean
}

export interface RegionCropResult {
  imageBase64: string
  extractedText: string
  contextText: string
  page: number
  savedRelativePath?: string
}

export interface TranslationDownloadInfo {
  resource: string
  percent?: number
  speedText?: string
  transferredText?: string
}

export interface TranslationJobStatus {
  jobId: string
  pdfPath: string
  mode: 'page' | 'full' | 'md' | 'summary'
  engine: 'pdf2zh' | 'llm-overlay' | 'codex-overlay' | 'agy-overlay' | 'llm-markdown' | 'llm-summary'
  service: string
  status: 'queued' | 'running' | 'completed' | 'error'
  progress: number
  message: string
  monoPath?: string
  dualPath?: string
  mdPath?: string
  mdContent?: string
  page?: number
  downloadInfo?: TranslationDownloadInfo | null
}

export type TranslationJobs = Partial<Record<'pdf' | 'md' | 'summary', TranslationJobStatus>>

export interface TranslationCacheInfo {
  sha256: string
  fullMonoPath?: string
  fullDualPath?: string
  mdPath?: string
  pages: Record<string, { monoPath?: string; dualPath?: string }>
}

export interface PaneShortcuts {
  toggleSidebar: string
  togglePdf: string
  toggleBilingual: string
  toggleAiNotes: string
}

export type CitationFormat = 'gbt7714' | 'ieee' | 'bibtex' | 'apa'

export interface PaperDetails {
  title: string
  authors: string[]
  doi?: string
  type?: string
  container?: string
  conference?: string
  location?: string
  publisher?: string
  date?: string
  volume?: string
  issue?: string
  pages?: string
  pageCount?: number
  isbn?: string[]
  issn?: string[]
  keywords?: string[]
  language?: string
  url?: string
  license?: string
  source: 'PDF' | 'Crossref'
}

export interface PaperDetailsRecord {
  indexTags?: string[]
  signature: string
  dataPath: string
  details?: PaperDetails
}

export interface PaperWorkspacePreferences {
  translationView?: 'pdf' | 'md' | 'summary' | 'notes'
  rightTab?: RightTab
  sidebarTab?: 'files' | 'outline' | 'annotations'
}

export type CircuitMode = 'agy' | 'codex' | 'api' | 'openai' | 'gemini'
export interface CircuitRequest {
  pdfPath: string
  page: number
  image: string
  hint: string
  provider: 'agy' | 'codex' | 'api' | 'configured'
}

export interface CircuitProgress {
  page: number
  label: string
  percent: number
  model?: string
  paper?: string
  state: 'running' | 'done' | 'failed' | 'cancelled'
  directory?: string
}

export interface WorkspaceSession {
  vaultPath: string
  pdfPath: string | null
  notePath?: string | null
  sidebarCollapsed: boolean
  layoutPreset: LayoutPreset
  visiblePanes: Record<PaneId, boolean>
  detachedPanes: PaneId[]
}

export type WorkspaceWindow = 'main' | PaneId

export interface WindowPlacement {
  bounds: { x: number; y: number; width: number; height: number }
  maximized: boolean
}

export interface AppSettings {
  /** 是否在划词/框选菜单中显示「转为电路图」入口（默认关闭） */
  circuitDrawingEnabled?: boolean
  circuitMode?: CircuitMode
  circuitBaseUrl?: string
  circuitApiKey?: string
  circuitProtocol?: 'openai' | 'gemini'
  circuitModel?: string
  circuitCodexModel?: string
  circuitAgyModel?: string
  agyOverlayModel?: string
  generalEngine?: 'api' | 'agy'
  circuitTimeoutSec?: number
  circuitCodexEffort?: CodexReasoningEffort
  circuitApiReasoningEffort?: ApiReasoningEffort
  circuitApiModels?: Partial<Record<AppSettings['activeProvider'], string>>
  activeProvider: 'deepseek' | 'gemini' | 'openai'
  deepseekApiKey: string
  deepseekBaseUrl: string
  deepseekModel: string
  geminiApiKey: string
  geminiBaseUrl: string
  geminiModel: string
  openaiApiKey: string
  openaiBaseUrl: string
  openaiModel: string
  pdf2zhService: string
  translationEngine: 'pdf2zh' | 'llm-overlay' | 'codex-overlay' | 'agy-overlay'
  mdTranslationProvider: 'api' | 'agy' | 'codex' | 'deepseek' | 'gemini' | 'openai'
  mdTranslationModel?: string
  mdApiReasoningEffort: ApiReasoningEffort
  codexTranslateEffort: CodexReasoningEffort
  summaryProvider: 'agy' | 'codex' | 'deepseek' | 'gemini' | 'openai'
  summaryModel: string
  summaryCodexEffort: CodexReasoningEffort
  summaryApiReasoningEffort: ApiReasoningEffort
  codexModel: string
  codexEffort: CodexReasoningEffort
  codexApprovalMode: CodexApprovalMode
  agyModel?: string
  agyApprovalMode?: AgyApprovalMode
  apiReasoningEffort: ApiReasoningEffort
  lastRightTab?: RightTab
  bilingualMode: 'mono' | 'dual'
  hfMirror: boolean
  autoSendWebAi: boolean
  geminiEdgeBridge?: boolean
  geminiEdgeAutoPaste?: boolean
  geminiEdgeAutoSend?: boolean
  geminiEdgeAppWindow?: boolean
  geminiEdgeAutoLaunch?: boolean
  geminiEdgeAutoHideRightPane?: boolean
  selectionAskTemplate: string
  customPrompts?: Partial<Record<PromptTemplateKey, string>>
  layoutPreset: LayoutPreset
  theme: ThemeMode
  colorPalette: ColorPaletteId
  appearance?: AppearanceSettings
  uiZoom: number
  shortcuts: PaneShortcuts
  enabledRightTabs: RightTab[]
  lastVaultPath: string
  lastWorkspace?: WorkspaceSession
  windowPlacements?: Partial<Record<WorkspaceWindow, WindowPlacement>>
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  imageDataUrl?: string
  page?: number
  timestamp: string
}

export interface SiteAdapterConfig {
  id: WebAiTarget
  name: string
  url: string
  inputSelectors: string[]
  sendButtonSelectors: string[]
  responseSelectors: string[]
}

export interface SidecarHealth {
  ok: boolean
  port: number
  pymupdf?: string
  pdf2zh_available?: boolean
  pdf2zh_bin?: string | null
  translation_jobs_available?: boolean
  error?: string
}

export interface WebViewBounds {
  x: number
  y: number
  width: number
  height: number
}

export type DataDirMode = 'portable' | 'custom' | 'system'

export interface DataDirInfo {
  activePath: string
  mode: DataDirMode
  portablePath: string
  systemPath: string
  pendingPath?: string
  pendingMode?: DataDirMode
  restartRequired: boolean
}

export type SettingsConfigSection = 'appearance' | 'workspace' | 'ai' | 'secrets'

export interface SettingsExportOptions {
  sections: SettingsConfigSection[]
  includeSecrets?: boolean
}

export interface SettingsExportResult {
  path: string
  keyCount: number
  sections: SettingsConfigSection[]
  includesSecrets: boolean
}

export type PromptTemplateKey =
  | 'selectionAsk'
  | 'quickTranslate'
  | 'apiChat'
  | 'structuredNote'
  | 'paperSummary'
  | 'mdTranslation'

export interface SettingsConfigChangedBaseUrl {
  provider: 'deepseek' | 'gemini' | 'openai' | 'circuit'
  label: string
  from: string
  to: string
}

export interface SettingsImportPreview {
  filePath: string
  fileName: string
  exportedAt?: string
  sections: SettingsConfigSection[]
  includesSecrets: boolean
  changedBaseUrls?: SettingsConfigChangedBaseUrl[]
  keyCount: number
  settings: Partial<AppSettings>
}

export interface ResourceDownloadEvent {
  id: string
  category: 'model' | 'file'
  title: string
  resource: string
  percent: number
  speedBps?: number
  speedText?: string
  downloadedBytes?: number
  totalBytes?: number
  transferredText?: string
  status: 'downloading' | 'completed' | 'error' | 'cancelled'
  error?: string
}

/* ------------------------------------------------------------------ *
 * 内嵌网页的浏览器身份（UA / 客户端提示 / navigator 指纹伪装）
 * ------------------------------------------------------------------ */

export type BrowserIdentityId =
  | 'ipad-safari'
  | 'iphone-safari'
  | 'chrome-desktop'
  | 'default'

export interface BrowserUserAgentDataOverride {
  mobile: boolean
  platform: string
  brands?: Array<{ brand: string; version: string }>
  /**
   * 高熵 Client Hints 的值。必须与 Sec-CH-UA-Full-Version-List / Platform-Version
   * 等请求头保持一致，否则页面里 getHighEntropyValues() 的结果和请求头对不上，
   * 会被 Google BotGuard 判定为伪造环境（典型症状：登录成功、第一轮正常、之后全部失败）。
   */
  fullVersionList?: Array<{ brand: string; version: string }>
  uaFullVersion?: string
  architecture?: string
  bitness?: string
  model?: string
  platformVersion?: string
  wow64?: boolean
  formFactors?: string[]
}

export interface BrowserIdentity {
  id: BrowserIdentityId
  /** 界面显示用的名称 */
  label: string
  /** null = 不修改，沿用本机 Electron 原值 */
  userAgent: string | null
  /** navigator.appVersion，一般等于 UA 去掉开头的 "Mozilla/" */
  appVersion?: string | null
  /** navigator.platform，例如 'Win32' / 'MacIntel' / 'iPad' */
  platform?: string | null
  /** navigator.vendor，Safari 是 'Apple Computer, Inc.' */
  vendor?: string | null
  /** navigator.maxTouchPoints（iPad/iPhone 按扩展里写的是 5） */
  maxTouchPoints?: number | null
  /** true = navigator.userAgentData 变成 undefined（Safari 形态） */
  hideUserAgentData?: boolean
  /** Chrome 系身份的 userAgentData 伪装 */
  userAgentData?: BrowserUserAgentDataOverride
  /** 'strip' = 删除全部 Sec-CH-UA-*（Safari / iOS 不发送客户端提示） */
  clientHints?: 'keep' | 'strip'
  /** Chrome 系身份：把客户端提示改写成与 UA 一致的值 */
  clientHintOverrides?: Record<string, string>
  /**
   * true = 让页面以为该浏览器不支持通行密钥（WebAuthn）。
   * 不指定时：只要这个身份带 userAgent（即伪装身份）就默认 true。
   * 原因：Google 看到 iPad Safari 会发起「跨设备通行密钥」，在 Electron 里必然失败，
   * 并弹出 Windows 安全中心（iPhone/iPad/Android 设备 / 安全密钥）导致登录卡死。
   */
  hideWebAuthn?: boolean
}

export interface WebBrowserIdentityState {
  identities: BrowserIdentity[]
  defaultIdentityId: BrowserIdentityId
  targets: Record<WebAiTarget, BrowserIdentityId>
}

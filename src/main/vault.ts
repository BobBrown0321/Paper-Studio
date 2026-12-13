import { registerPapers, paperFolder } from './paperFolders'
import { app, clipboard, safeStorage, shell } from 'electron'
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import {
  AppSettings,
  FileTreeNode,
  PaperDataCategory,
  PaperDataEntry,
  PdfAnnotation,
  SettingsConfigChangedBaseUrl,
  SettingsConfigSection,
  SettingsExportOptions,
  SettingsImportPreview,
  VaultDataOverview
} from '@shared/types'

export const DEFAULT_SETTINGS: AppSettings = {
  activeProvider: 'deepseek',
  circuitDrawingEnabled: false,
  circuitMode: 'codex', circuitModel: '', circuitCodexModel: '', circuitTimeoutSec: 150,
  circuitBaseUrl: '', circuitApiKey: '',
  circuitCodexEffort: 'low', circuitApiReasoningEffort: 'none', circuitApiModels: {},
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
  agyModel: '', generalEngine: 'api', agyOverlayModel: '', circuitAgyModel: '',
  agyApprovalMode: 'default',
  apiReasoningEffort: 'medium',
  lastRightTab: undefined,
  bilingualMode: 'mono',
  hfMirror: true,
  autoSendWebAi: false,
  geminiEdgeBridge: false,
  geminiEdgeAutoPaste: true,
  geminiEdgeAutoSend: false,
  geminiEdgeAppWindow: true,
  geminiEdgeAutoLaunch: true,
  geminiEdgeAutoHideRightPane: true,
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

const IGNORED_DIRS = new Set(['.paperstudio', '.obsidian', '.git', 'node_modules', '__pycache__', '.venv'])
const SECRET_SETTING_KEYS: Array<keyof AppSettings> = [
  'deepseekApiKey',
  'geminiApiKey',
  'openaiApiKey',
  'circuitApiKey'
]
let sessionCircuitKey = ''
const ENC_PREFIX = 'enc:v1:'

function encryptSecretValue(raw: string): string {
  const trimmed = (raw || '').trim()
  if (!trimmed) return ''
  try {
    if (safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable()) {
      return ENC_PREFIX + safeStorage.encryptString(trimmed).toString('base64')
    }
  } catch {
    // fallback to plaintext when OS keystore unavailable (e.g. headless test)
  }
  return trimmed
}

function decryptSecretValue(stored: unknown): string {
  if (typeof stored !== 'string') return ''
  const trimmed = stored.trim()
  if (!trimmed) return ''
  if (!trimmed.startsWith(ENC_PREFIX)) return trimmed
  try {
    if (safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable()) {
      const buf = Buffer.from(trimmed.slice(ENC_PREFIX.length), 'base64')
      return safeStorage.decryptString(buf)
    }
  } catch {
    // Key encrypted on another Windows user/machine cannot be decrypted -> fail closed to empty string
    return ''
  }
  return ''
}

function settingsPath(): string {
  return path.join(app.getPath('userData'), 'paper-studio-settings.json')
}

export function loadSettings(): AppSettings {
  try {
    const p = settingsPath()
    if (fs.existsSync(p)) {
      const raw = JSON.parse(fs.readFileSync(p, 'utf-8')) as Record<string, unknown>
      const hydrated: Record<string, unknown> = { ...raw }
      for (const k of SECRET_SETTING_KEYS) {
        if (k in hydrated) {
          hydrated[k] = decryptSecretValue(hydrated[k])
        }
      }
      return {
        ...DEFAULT_SETTINGS,
        ...(hydrated as Partial<AppSettings>),
        ...(sessionCircuitKey ? { circuitApiKey: sessionCircuitKey } : {}),
        shortcuts: { ...DEFAULT_SETTINGS.shortcuts, ...((raw.shortcuts as AppSettings['shortcuts']) || {}) }
      }
    }
  } catch {
    // fallback to defaults
  }
  return { ...DEFAULT_SETTINGS }
}

export function saveSettings(partial: Partial<AppSettings>): AppSettings {
  const cleaned: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(partial)) {
    if (v !== undefined) cleaned[k] = v
  }
  const current = loadSettings()
  const next: AppSettings = {
    ...current,
    ...(cleaned as Partial<AppSettings>),
    shortcuts: {
      ...current.shortcuts,
      ...((cleaned.shortcuts as AppSettings['shortcuts'] | undefined) || {})
    }
  }
  if ((next.circuitBaseUrl !== current.circuitBaseUrl || next.circuitMode !== current.circuitMode &&
      ['gemini','openai'].includes(next.circuitMode || '') && ['gemini','openai'].includes(current.circuitMode || ''))
      && (!Object.hasOwn(cleaned, 'circuitApiKey') || next.circuitApiKey === current.circuitApiKey)) {
    next.circuitApiKey = ''
  }
  const toPersist: Record<string, unknown> = { ...next }
  for (const k of SECRET_SETTING_KEYS) {
    if (typeof toPersist[k] === 'string') {
      toPersist[k] = encryptSecretValue(toPersist[k] as string)
    }
  }
  const volatile = Boolean(toPersist.circuitApiKey && !String(toPersist.circuitApiKey).startsWith(ENC_PREFIX))
  if (volatile) toPersist.circuitApiKey = ''
  const p = settingsPath()
  fs.mkdirSync(path.dirname(p), { recursive: true })
  writePaperRecord(p, toPersist)
  sessionCircuitKey = volatile ? next.circuitApiKey || '' : ''
  return next
}

/* ==================== Portable Settings Config Export & Import ==================== */

const SETTINGS_SECTION_KEYS: Record<SettingsConfigSection, Array<keyof AppSettings>> = {
  appearance: ['theme', 'colorPalette', 'appearance', 'uiZoom'],
  workspace: [
    'layoutPreset',
    'shortcuts',
    'enabledRightTabs',
    'lastRightTab',
    'autoSendWebAi',
    'geminiEdgeBridge',
    'geminiEdgeAutoPaste',
    'geminiEdgeAutoSend',
    'geminiEdgeAppWindow',
    'geminiEdgeAutoLaunch',
    'geminiEdgeAutoHideRightPane',
    'selectionAskTemplate',
    'customPrompts',
    'bilingualMode',
    'pdf2zhService',
    'translationEngine',
    'hfMirror'
  ],
  ai: [
    'activeProvider',
    'deepseekBaseUrl',
    'deepseekModel',
    'geminiBaseUrl',
    'geminiModel',
    'openaiBaseUrl',
    'openaiModel',
    'mdTranslationProvider',
    'mdTranslationModel',
    'mdApiReasoningEffort',
    'codexTranslateEffort',
    'summaryProvider',
    'summaryModel',
    'summaryCodexEffort',
    'summaryApiReasoningEffort',
    'generalEngine', 'agyModel', 'agyOverlayModel', 'circuitAgyModel',
    'codexModel',
    'codexEffort',
    'codexApprovalMode',
    'apiReasoningEffort',
    'circuitMode', 'circuitProtocol', 'circuitBaseUrl', 'circuitModel', 'circuitCodexModel', 'circuitTimeoutSec',
    'circuitCodexEffort', 'circuitApiReasoningEffort', 'circuitApiModels',
  ],
  secrets: ['deepseekApiKey', 'geminiApiKey', 'openaiApiKey', 'circuitApiKey']
}

const ALL_EXPORTABLE_KEYS = new Set<keyof AppSettings>([
  ...SETTINGS_SECTION_KEYS.appearance,
  ...SETTINGS_SECTION_KEYS.workspace,
  ...SETTINGS_SECTION_KEYS.ai,
  ...SETTINGS_SECTION_KEYS.secrets
])

export function buildSettingsExportBundle(options: SettingsExportOptions): {
  format: 'paperstudio-config'
  version: 1
  exportedAt: string
  sections: SettingsConfigSection[]
  includesSecrets: boolean
  settings: Partial<AppSettings>
} {
  const current = loadSettings()
  const includeSecrets = Boolean(options.includeSecrets || options.sections.includes('secrets'))
  const chosenSections = new Set<SettingsConfigSection>(
    (options.sections || ['appearance', 'workspace', 'ai']).filter((s) => s !== 'secrets')
  )
  if (includeSecrets) chosenSections.add('secrets')

  const exported: Record<string, unknown> = {}
  for (const sec of chosenSections) {
    for (const key of SETTINGS_SECTION_KEYS[sec]) {
      const val = current[key]
      if (val !== undefined) {
        exported[key] = val
      }
    }
  }

  return {
    format: 'paperstudio-config',
    version: 1,
    exportedAt: new Date().toISOString(),
    sections: Array.from(chosenSections),
    includesSecrets: includeSecrets && SETTINGS_SECTION_KEYS.secrets.some((k) => Boolean(exported[k])),
    settings: exported as Partial<AppSettings>
  }
}

export function parseSettingsConfigFile(filePath: string): SettingsImportPreview {
  const stat = fs.lstatSync(filePath)
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error('所选路径不是有效的配置文件')
  }
  if (stat.size > 2 * 1024 * 1024) {
    throw new Error('配置文件体积超出安全限制（最大 2 MB）')
  }
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, '')) as Record<string, unknown>
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('配置文件格式无效：根节点必须是 JSON 对象')
  }

  // Support both versioned paperstudio-config bundle AND raw paper-studio-settings.json
  const sourceObj =
    raw.format === 'paperstudio-config' && raw.settings && typeof raw.settings === 'object' && !Array.isArray(raw.settings)
      ? (raw.settings as Record<string, unknown>)
      : raw

  const sanitized: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(sourceObj)) {
    if (!ALL_EXPORTABLE_KEYS.has(k as keyof AppSettings)) continue
    if (v === undefined) continue
    sanitized[k] = v
  }

  const keyCount = Object.keys(sanitized).length
  if (keyCount === 0) {
    throw new Error('文件中未识别到任何有效的 PaperStudio 配置项')
  }

  const detectedSections: SettingsConfigSection[] = []
  for (const sec of ['appearance', 'workspace', 'ai', 'secrets'] as SettingsConfigSection[]) {
    const hasAny = SETTINGS_SECTION_KEYS[sec].some((k) => {
      if (!(k in sanitized)) return false
      if (sec === 'secrets') return typeof sanitized[k] === 'string' && String(sanitized[k]).trim().length > 0
      return true
    })
    if (hasAny) detectedSections.push(sec)
  }

  const BASE_URL_PROVIDERS: Array<{
    provider: SettingsConfigChangedBaseUrl['provider']
    label: string
    urlKey: keyof AppSettings
    secretKey: keyof AppSettings
  }> = [
    { provider: 'deepseek', label: 'DeepSeek API', urlKey: 'deepseekBaseUrl', secretKey: 'deepseekApiKey' },
    { provider: 'gemini', label: 'Gemini API', urlKey: 'geminiBaseUrl', secretKey: 'geminiApiKey' },
    { provider: 'openai', label: 'OpenAI 兼容 API', urlKey: 'openaiBaseUrl', secretKey: 'openaiApiKey' },
    { provider: 'circuit', label: '电路图识别', urlKey: 'circuitBaseUrl', secretKey: 'circuitApiKey' },
  ]

  const current = loadSettings()
  const normUrl = (u: unknown) => (typeof u === 'string' ? u.trim().replace(/\/+$/, '').toLowerCase() : '')
  const changedBaseUrls: SettingsConfigChangedBaseUrl[] = []
  for (const item of BASE_URL_PROVIDERS) {
    if (!(item.urlKey in sanitized)) continue
    const nextUrl = typeof sanitized[item.urlKey] === 'string' ? String(sanitized[item.urlKey]).trim() : ''
    const prevUrl = typeof current[item.urlKey] === 'string' ? String(current[item.urlKey]).trim() : ''
    if (nextUrl && normUrl(nextUrl) !== normUrl(prevUrl)) {
      changedBaseUrls.push({
        provider: item.provider,
        label: item.label,
        from: prevUrl || '（空）',
        to: nextUrl
      })
    }
  }

  return {
    filePath,
    fileName: path.basename(filePath),
    exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : undefined,
    sections: detectedSections,
    includesSecrets: detectedSections.includes('secrets'),
    changedBaseUrls,
    keyCount,
    settings: sanitized as Partial<AppSettings>
  }
}

export function applyImportedSettingsConfig(
  incoming: Partial<AppSettings>,
  keepExistingSecrets = true,
  trustChangedBaseUrls = false
): AppSettings {
  const current = loadSettings()
  const sanitized: Record<string, unknown> = {}
  const secretSet = new Set<string>(SETTINGS_SECTION_KEYS.secrets)

  for (const [k, v] of Object.entries(incoming || {})) {
    if (!ALL_EXPORTABLE_KEYS.has(k as keyof AppSettings)) continue
    if (v === undefined) continue
    if (secretSet.has(k)) {
      const str = typeof v === 'string' ? v.trim() : ''
      if (!str && keepExistingSecrets && current[k as keyof AppSettings]) {
        continue
      }
      sanitized[k] = str
    } else {
      sanitized[k] = v
    }
  }

  // Security (Base URL hijack defense): If an imported config changes a provider's Base URL
  // without providing a new key for that provider, NEVER carry over the user's existing local
  // API key to the new endpoint unless the user explicitly opted into trustChangedBaseUrls!
  if (!trustChangedBaseUrls) {
    const normUrl = (u: unknown) => (typeof u === 'string' ? u.trim().replace(/\/+$/, '').toLowerCase() : '')
    const pairs: Array<[keyof AppSettings, keyof AppSettings]> = [
      ['deepseekBaseUrl', 'deepseekApiKey'],
      ['geminiBaseUrl', 'geminiApiKey'],
      ['openaiBaseUrl', 'openaiApiKey'],
      ['circuitBaseUrl', 'circuitApiKey'],
    ]
    for (const [urlKey, secretKey] of pairs) {
      if (!(urlKey in sanitized)) continue
      const nextUrl = normUrl(sanitized[urlKey])
      const prevUrl = normUrl(current[urlKey])
      const incomingSecret =
        typeof incoming?.[secretKey] === 'string' ? String(incoming[secretKey]).trim() : ''
      if (nextUrl && nextUrl !== prevUrl && !incomingSecret) {
        sanitized[secretKey] = ''
      }
    }
  }

  return saveSettings(sanitized as Partial<AppSettings>)
}

export function getVaultDataRoot(vaultRoot: string): string {
  const clean = path.resolve(vaultRoot)
  const vaultName = path.basename(clean) || 'vault'
  return path.join(clean, `${vaultName}_data`)
}

export function getVaultImagesDir(vaultRoot: string): string {
  return path.join(getVaultDataRoot(vaultRoot), '图片')
}

const SAFE_VAULT_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.avif'])

export function resolveVaultImageFile(vaultRoot: string, relPath: string): string | null {
  if (!vaultRoot || !relPath || relPath.includes('\0')) return null
  const cleanVault = path.resolve(vaultRoot)
  if (!fs.existsSync(cleanVault)) return null

  let normalized = relPath.trim().replace(/\\/g, '/').replace(/^\/+/, '')
  try {
    normalized = decodeURIComponent(normalized)
  } catch {
    // keep original if partially encoded
  }
  if (!normalized || normalized.startsWith('..') || normalized.includes('/../')) return null

  const candidates: string[] = [path.resolve(cleanVault, normalized)]
  // Obsidian shorthand: ![[Pasted_image_xxx.png]] searches <vaultName>_data/图片 first
  if (!normalized.includes('/')) {
    candidates.push(path.resolve(getVaultImagesDir(cleanVault), normalized))
    candidates.push(path.resolve(getVaultDataRoot(cleanVault), 'assets', normalized))
  }

  let realVault: string
  try {
    realVault = fs.realpathSync(cleanVault)
  } catch {
    realVault = cleanVault
  }

  for (const cand of candidates) {
    if (!isSubPathOrSame(cleanVault, cand)) continue
    const ext = path.extname(cand).toLowerCase()
    if (!SAFE_VAULT_IMAGE_EXTS.has(ext)) continue
    try {
      if (!fs.existsSync(cand) || !fs.statSync(cand).isFile()) continue
      const realCand = fs.realpathSync(cand)
      if (!isSubPathOrSame(realVault, realCand)) continue
      return realCand
    } catch {
      continue
    }
  }
  return null
}

export function getPaperDataDir(vaultRoot: string, pdfPath: string): string {
  return path.join(getVaultDataRoot(vaultRoot), paperFolder(vaultRoot, path.relative(vaultRoot, pdfPath)))
}

export function getPaperRecordPath(vaultPath: string, pdfPath: string, kind: 'metadata' | 'workspace' | 'keywords'): string {
  const relative = path.relative(vaultPath, pdfPath)
  if (!vaultPath || !relative || relative === '..' || relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative) || path.extname(pdfPath).toLowerCase() !== '.pdf') {
    throw new Error('论文需要位于当前文献库内。')
  }
  if (!fs.statSync(pdfPath).isFile()) throw new Error('找不到指定论文。')
  const fileKey = process.platform === 'win32' ? relative.toLowerCase() : relative
  const id = crypto.createHash('sha256').update(fileKey).digest('hex').slice(0, 16)
  return path.join(getPaperDataDir(vaultPath, pdfPath), `${kind}-${id}.json`)
}

export function writePaperRecord(filePath: string, record: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tempPath = `${filePath}.${crypto.randomUUID()}.tmp`
  try {
    fs.writeFileSync(tempPath, JSON.stringify(record, null, 2), 'utf-8')
    fs.renameSync(tempPath, filePath)
  } finally {
    fs.rmSync(tempPath, { force: true })
  }
}

function isGeneratedMarkdown(fileName: string): boolean {
  return /^(?:md-zh|summary-zh)-.+\.md$|-(?:md-zh|summary-zh)\.md$/i.test(fileName)
}

export function ensureVaultMetaDirs(vaultRoot: string): void {
  fs.mkdirSync(path.join(vaultRoot, '.paperstudio', 'annotations'), { recursive: true })
}

export function scanVault(vaultRoot: string): FileTreeNode[] {
  if (!vaultRoot || !fs.existsSync(vaultRoot)) return []
  ensureVaultMetaDirs(vaultRoot)

  const notesDir = path.join(vaultRoot, 'notes')
  const existingNoteStems = new Set<string>()
  if (fs.existsSync(notesDir)) {
    for (const f of fs.readdirSync(notesDir)) {
      if (f.toLowerCase().endsWith('.md')) {
        existingNoteStems.add(path.parse(f).name.toLowerCase())
      }
    }
  }

  const tree = new Map<string, fs.Dirent[]>()
  const originals: string[] = []
  const collect = (dir: string) => {
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    tree.set(dir, entries)
    for (const item of entries) {
      if (item.name.startsWith('.') || item.isSymbolicLink() || IGNORED_DIRS.has(item.name)) continue
      const file = path.join(dir, item.name)
      if (item.isDirectory()) {
        if (dir !== getVaultDataRoot(vaultRoot) || item.name !== '索引') collect(file)
      } else if (/\.pdf$/i.test(item.name) && !/^(mono-|dual-)|-(mono|dual)\.pdf$/i.test(item.name)
          && !file.startsWith(getVaultDataRoot(vaultRoot) + path.sep)) originals.push(path.relative(vaultRoot, file))
    }
  }
  collect(vaultRoot)
  registerPapers(vaultRoot, originals)

  function walk(dir: string): FileTreeNode[] {
    const entries = tree.get(dir) || []
    const folders: FileTreeNode[] = []
    const files: FileTreeNode[] = []

    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink() || IGNORED_DIRS.has(entry.name)) continue
      const fullPath = path.join(dir, entry.name)
      if (entry.name === '索引' && dir === getVaultDataRoot(vaultRoot)) continue
      const rel = path.relative(vaultRoot, fullPath).replace(/\\/g, '/')

      if (entry.isDirectory()) {
        const children = walk(fullPath)
        folders.push({
          name: entry.name,
          path: fullPath,
          relativePath: rel,
          type: 'folder',
          children
        })
      } else {
        const ext = path.extname(entry.name).toLowerCase()
        if (ext === '.pdf' || ext === '.md') {
          const stem = path.parse(entry.name).name
          const paperDataDir = getPaperDataDir(vaultRoot, fullPath)
          const siblingMd = path.join(dir, `${stem}.md`)
          const hasNote =
            ext === '.pdf' &&
            (fs.existsSync(resolveNotePathForPdf(vaultRoot, fullPath)) ||
              existingNoteStems.has(stem.toLowerCase()) ||
              fs.existsSync(siblingMd))
          const legacyTransDir = path.join(dir, stem)
          const hasTranslation =
            ext === '.pdf' &&
            (fs.existsSync(path.join(paperDataDir, `mono-${stem}.pdf`)) ||
              fs.existsSync(path.join(paperDataDir, `dual-${stem}.pdf`)) ||
              fs.existsSync(path.join(paperDataDir, `md-zh-${stem}.md`)) ||
              fs.existsSync(path.join(paperDataDir, `${stem}-mono.pdf`)) ||
              fs.existsSync(path.join(paperDataDir, `${stem}-dual.pdf`)) ||
              fs.existsSync(path.join(paperDataDir, `${stem}-md-zh.md`)) ||
              fs.existsSync(path.join(paperDataDir, 'pages')) ||
              fs.existsSync(path.join(legacyTransDir, `${stem}-mono.pdf`)) ||
              fs.existsSync(path.join(legacyTransDir, `${stem}-dual.pdf`)) ||
              fs.existsSync(path.join(legacyTransDir, `${stem}-md-zh.md`)))
          files.push({
            name: entry.name,
            path: fullPath,
            relativePath: rel,
            type: 'file',
            ext,
            hasNote,
            hasTranslation
          })
        }
      }
    }

    folders.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
    files.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
    return [...folders, ...files]
  }

  return walk(vaultRoot)
}

export function readFileBytes(filePath: string): Uint8Array {
  const buf = fs.readFileSync(filePath)
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
}

function annotationKeyForPdf(pdfPath: string): string {
  return crypto.createHash('sha1').update(path.resolve(pdfPath).toLowerCase()).digest('hex').slice(0, 16)
}

export function getAnnotations(vaultRoot: string, pdfPath: string): PdfAnnotation[] {
  const file = path.join(vaultRoot, '.paperstudio', 'annotations', `${annotationKeyForPdf(pdfPath)}.json`)
  if (!fs.existsSync(file)) return []
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8')) as PdfAnnotation[]
  } catch {
    return []
  }
}

export function saveAnnotations(vaultRoot: string, pdfPath: string, list: PdfAnnotation[]): void {
  ensureVaultMetaDirs(vaultRoot)
  const file = path.join(vaultRoot, '.paperstudio', 'annotations', `${annotationKeyForPdf(pdfPath)}.json`)
  fs.writeFileSync(file, JSON.stringify(list, null, 2), 'utf-8')
}

export function resolveNotePathForPdf(vaultRoot: string, pdfPath: string): string {
  const { name } = path.parse(pdfPath)
  const dataDir = getPaperDataDir(vaultRoot, pdfPath)
  const primary = path.join(dataDir, `主笔记-${name}.md`)
  const oldNote = path.join(dataDir, `${name}.md`)
  return fs.existsSync(primary) || !fs.existsSync(oldNote) ? primary : oldNote
}

export function buildDefaultPaperNote(vaultRoot: string, pdfPath: string): string {
  const parsed = path.parse(pdfPath)
  const relPdf = path.relative(vaultRoot, pdfPath).replace(/\\/g, '/')
  const today = new Date().toISOString().slice(0, 10)
  return `---
title: "${parsed.name.replace(/"/g, '\\"')}"
pdf: "[[${relPdf}]]"
created: ${today}
tags: [paper, reading]
status: reading
---

# ${parsed.name}

> 原文链接：[[${relPdf}]]

## 核心问题与动机
- 

## 核心方法与创新点
- 

## 实验与关键图表
- 

## 精读摘录与 AI 问答
`
}

export function getOrInitPaperNote(vaultRoot: string, pdfPath: string): { notePath: string; content: string; exists: boolean } {
  ensureVaultMetaDirs(vaultRoot)
  const notePath = resolveNotePathForPdf(vaultRoot, pdfPath)
  if (fs.existsSync(notePath)) {
    return {
      notePath,
      content: fs.readFileSync(notePath, 'utf-8'),
      exists: true
    }
  }
  return {
    notePath,
    content: buildDefaultPaperNote(vaultRoot, pdfPath),
    exists: false
  }
}

export function readMarkdownFile(filePath: string): string {
  if (!fs.existsSync(filePath)) return ''
  return fs.readFileSync(filePath, 'utf-8')
}

export function writeMarkdownFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = filePath + '.' + crypto.randomUUID() + '.tmp'
  try {
    fs.writeFileSync(tmp, content, { encoding: 'utf8', flag: 'wx' })
    fs.renameSync(tmp, filePath)
  } finally { fs.rmSync(tmp, { force: true }) }
}

export function appendToPaperNote(
  vaultRoot: string,
  pdfPath: string,
  markdownSection: string
): { notePath: string; content: string } {
  const { notePath, content, exists } = getOrInitPaperNote(vaultRoot, pdfPath)
  const base = exists ? content.trimEnd() : content.trimEnd()
  const next = `${base}\n\n${markdownSection.trim()}\n`
  writeMarkdownFile(notePath, next)
  return { notePath, content: next }
}

export function createStandaloneNote(
  vaultRoot: string,
  title: string,
  bodyMarkdown: string,
  sourcePdfPath?: string
): { notePath: string; content: string; safeTitle: string } {
  ensureVaultMetaDirs(vaultRoot)
  const safeTitle = title
    .replace(/[<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || `Note_${Date.now()}`

  const targetDir = sourcePdfPath ? getPaperDataDir(vaultRoot, sourcePdfPath) : getVaultDataRoot(vaultRoot)
  fs.mkdirSync(targetDir, { recursive: true })
  const fileStem = /^笔记(?:\d|[-_])/.test(safeTitle) ? safeTitle : `笔记-${safeTitle}`
  let target = path.join(targetDir, `${fileStem}.md`)
  let counter = 1
  while (fs.existsSync(target)) {
    target = path.join(targetDir, `${fileStem}_${counter}.md`)
    counter += 1
  }

  const today = new Date().toISOString().slice(0, 10)
  const sourceRel = sourcePdfPath ? path.relative(vaultRoot, sourcePdfPath).replace(/\\/g, '/') : ''
  const frontmatter = `---
title: "${safeTitle.replace(/"/g, '\\"')}"
created: ${today}
${sourceRel ? `source: "[[${sourceRel}]]"\n` : ''}tags: [note, ai-capture]
---

# ${safeTitle}

${bodyMarkdown.trim()}
`
  writeMarkdownFile(target, frontmatter)

  // The renderer adds the backlink to the current draft after creation.
  return { notePath: target, content: frontmatter, safeTitle: path.parse(target).name }
}

function summarizeNoteSnippet(bodyMarkdown: string): string {
  const lines = bodyMarkdown
    .replace(/```[\s\S]*?```/g, ' ')
    .split(/\r?\n/)
    .map((ln) =>
      ln
        .replace(/^#+\s*/, '')
        .replace(/^[-*>\d.)\s]+/, '')
        .replace(/[*_`~[\]()$]/g, '')
        .replace(/https?:\/\/\S+/g, '')
        .replace(/[<>:"/\\|?*，。！？、；：“”‘’（）【】《》,.!?;:'"\s]+/g, '')
        .trim()
    )
    .filter((ln) => ln.length >= 2)

  const first = lines[0] || ''
  return Array.from(first).slice(0, 10).join('')
}

export function suggestAutoNoteTitle(
  vaultRoot: string,
  bodyMarkdown: string,
  sourcePdfPath?: string
): string {
  const targetDir = sourcePdfPath ? getPaperDataDir(vaultRoot, sourcePdfPath) : getVaultDataRoot(vaultRoot)
  let maxNum = 0
  if (fs.existsSync(targetDir)) {
    try {
      for (const f of fs.readdirSync(targetDir)) {
        const m = f.match(/^笔记(\d+)/)
        if (m) {
          const n = parseInt(m[1], 10)
          if (!isNaN(n) && n > maxNum) maxNum = n
        }
      }
    } catch {
      // ignore
    }
  }
  const nextNum = maxNum + 1
  const summary = summarizeNoteSnippet(bodyMarkdown)
  return summary ? `笔记${nextNum}_${summary}` : `笔记${nextNum}`
}

export function listNotesForPaper(
  vaultRoot: string,
  pdfPath?: string
): {
  dirPath: string
  notes: Array<{
    path: string
    name: string
    stem: string
    isPrimary: boolean
    bytes: number
    mtimeMs: number
  }>
} {
  if (!vaultRoot) return { dirPath: '', notes: [] }
  const dirPath = pdfPath ? getPaperDataDir(vaultRoot, pdfPath) : getVaultDataRoot(vaultRoot)
  if (!fs.existsSync(dirPath)) return { dirPath, notes: [] }

  const primaryName = pdfPath ? path.basename(resolveNotePathForPdf(vaultRoot, pdfPath)).toLowerCase() : ''
  const notes: Array<{
    path: string
    name: string
    stem: string
    isPrimary: boolean
    bytes: number
    mtimeMs: number
  }> = []

  try {
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      if (!entry.isFile()) continue
      const lower = entry.name.toLowerCase()
      if (!lower.endsWith('.md') || isGeneratedMarkdown(lower)) continue
      const full = path.join(dirPath, entry.name)
      const st = fs.statSync(full)
      const stem = path.parse(entry.name).name
      notes.push({
        path: full,
        name: entry.name,
        stem,
        isPrimary: lower === primaryName,
        bytes: st.size,
        mtimeMs: st.mtimeMs
      })
    }
  } catch {
    // ignore
  }

  notes.sort((a, b) => {
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1
    return b.mtimeMs - a.mtimeMs
  })

  return { dirPath, notes }
}

export function exportAutoNamedNote(
  vaultRoot: string,
  bodyMarkdown: string,
  sourcePdfPath?: string
): { notePath: string; fileName: string; content: string } {
  ensureVaultMetaDirs(vaultRoot)
  const targetDir = sourcePdfPath ? getPaperDataDir(vaultRoot, sourcePdfPath) : getVaultDataRoot(vaultRoot)
  fs.mkdirSync(targetDir, { recursive: true })

  // Find next sequential index: 笔记1, 笔记2, 笔记3...
  let maxNum = 0
  try {
    for (const f of fs.readdirSync(targetDir)) {
      const m = f.match(/^笔记(\d+)/)
      if (m) {
        const n = parseInt(m[1], 10)
        if (!isNaN(n) && n > maxNum) maxNum = n
      }
    }
  } catch {
    // ignore
  }
  const nextNum = maxNum + 1
  const summary = summarizeNoteSnippet(bodyMarkdown)
  const baseTitle = summary ? `笔记${nextNum}_${summary}` : `笔记${nextNum}`

  let target = path.join(targetDir, `${baseTitle}.md`)
  let counter = 2
  while (fs.existsSync(target)) {
    target = path.join(targetDir, `${baseTitle}_${counter}.md`)
    counter += 1
  }

  const today = new Date().toISOString().slice(0, 10)
  const sourceRel = sourcePdfPath ? path.relative(vaultRoot, sourcePdfPath).replace(/\\/g, '/') : ''
  const finalStem = path.parse(target).name
  const fullContent = `---
title: "${finalStem.replace(/"/g, '\\"')}"
created: ${today}
${sourceRel ? `source: "[[${sourceRel}]]"\n` : ''}tags: [note, ai-export]
---

# ${finalStem}

${bodyMarkdown.trim()}
`
  writeMarkdownFile(target, fullContent)
  return { notePath: target, fileName: path.basename(target), content: fullContent }
}

export function saveBase64Asset(vaultRoot: string, base64DataUrl: string, prefix = 'Pasted_image'): string {
  ensureVaultMetaDirs(vaultRoot)
  const mimeMatch = /^data:image\/([a-zA-Z0-9.+-]+);base64,/i.exec(base64DataUrl)
  const rawExt = (mimeMatch?.[1] || 'png').toLowerCase()
  const ext =
    rawExt === 'jpeg' ? 'jpg' : rawExt === 'png' || rawExt === 'jpg' || rawExt === 'gif' || rawExt === 'webp' || rawExt === 'bmp' ? rawExt : 'png'
  const raw = base64DataUrl.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/i, '')

  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  const safePrefix = (prefix || 'Pasted_image').replace(/[<>:"/\\|?*\s]+/g, '_').replace(/^_+|_+$/g, '') || 'Pasted_image'
  const imagesDir = getVaultImagesDir(vaultRoot)
  fs.mkdirSync(imagesDir, { recursive: true })

  let fileName = `${safePrefix}_${stamp}.${ext}`
  let fullPath = path.join(imagesDir, fileName)
  let seq = 1
  while (fs.existsSync(fullPath)) {
    fileName = `${safePrefix}_${stamp}_${seq++}.${ext}`
    fullPath = path.join(imagesDir, fileName)
  }

  fs.writeFileSync(fullPath, Buffer.from(raw, 'base64'))
  return path.relative(vaultRoot, fullPath).replace(/\\/g, '/')
}

// Pure in-memory Vault Undo/Redo stack (zero hidden disk cache, bounded to 15 ops & 150 MB RAM)
interface RamFileEntry {
  relPath: string
  isDir: boolean
  data?: Buffer
}

interface RamSnapshot {
  targetPath: string
  isDir: boolean
  entries: RamFileEntry[]
  bytes: number
}

type VaultHistoryOp =
  | { kind: 'trash'; label: string; snapshots: RamSnapshot[] }
  | { kind: 'create'; label: string; paths: string[]; snapshots?: RamSnapshot[] }
  | { kind: 'rename'; label: string; oldPath: string; newPath: string }
  | { kind: 'move'; label: string; oldPath: string; newPath: string }

export interface VaultUndoRedoResult {
  ok: boolean
  kind?: VaultHistoryOp['kind']
  label?: string
  restoredPaths?: string[]
  removedPaths?: string[]
  renamedFrom?: string
  renamedTo?: string
  error?: string
}

const MAX_VAULT_UNDO = 15
const MAX_VAULT_UNDO_BYTES = 150 * 1024 * 1024
const vaultUndoStack: VaultHistoryOp[] = []
let vaultRedoStack: VaultHistoryOp[] = []
let vaultClipboardPaths: string[] = []

function totalUndoBytes(): number {
  let sum = 0
  for (const op of vaultUndoStack) {
    const snaps = op.kind === 'trash' ? op.snapshots : op.kind === 'create' ? op.snapshots || [] : []
    for (const s of snaps) sum += s.bytes
  }
  return sum
}

function pushVaultUndo(op: VaultHistoryOp): void {
  vaultUndoStack.push(op)
  vaultRedoStack = []
  while (vaultUndoStack.length > MAX_VAULT_UNDO || (vaultUndoStack.length > 1 && totalUndoBytes() > MAX_VAULT_UNDO_BYTES)) {
    vaultUndoStack.shift()
  }
}

function captureRamSnapshot(targetPath: string, budgetBytes = MAX_VAULT_UNDO_BYTES): RamSnapshot | null {
  if (!fs.existsSync(targetPath)) return null
  const stat = fs.statSync(targetPath)
  if (stat.isFile()) {
    if (stat.size > budgetBytes) return null
    const data = fs.readFileSync(targetPath)
    return {
      targetPath,
      isDir: false,
      entries: [{ relPath: '', isDir: false, data }],
      bytes: data.length
    }
  }
  if (stat.isDirectory()) {
    const entries: RamFileEntry[] = [{ relPath: '', isDir: true }]
    let bytes = 0
    const walk = (dir: string, relBase: string): boolean => {
      const items = fs.readdirSync(dir, { withFileTypes: true })
      for (const item of items) {
        const full = path.join(dir, item.name)
        const rel = relBase ? path.join(relBase, item.name) : item.name
        if (item.isDirectory()) {
          entries.push({ relPath: rel, isDir: true })
          if (!walk(full, rel)) return false
        } else if (item.isFile()) {
          const st = fs.statSync(full)
          bytes += st.size
          if (bytes > budgetBytes) return false
          entries.push({ relPath: rel, isDir: false, data: fs.readFileSync(full) })
        }
      }
      return true
    }
    if (!walk(targetPath, '')) return null
    return { targetPath, isDir: true, entries, bytes }
  }
  return null
}

function restoreRamSnapshot(snap: RamSnapshot): string {
  if (!snap.isDir) {
    fs.mkdirSync(path.dirname(snap.targetPath), { recursive: true })
    const entry = snap.entries[0]
    fs.writeFileSync(snap.targetPath, entry?.data ?? Buffer.alloc(0))
    return snap.targetPath
  }
  fs.mkdirSync(snap.targetPath, { recursive: true })
  for (const entry of snap.entries) {
    const full = entry.relPath ? path.join(snap.targetPath, entry.relPath) : snap.targetPath
    if (entry.isDir) {
      fs.mkdirSync(full, { recursive: true })
    } else {
      fs.mkdirSync(path.dirname(full), { recursive: true })
      fs.writeFileSync(full, entry.data ?? Buffer.alloc(0))
    }
  }
  return snap.targetPath
}

function resolveUniqueTarget(destDir: string, baseName: string, isDir: boolean): string {
  let candidate = path.join(destDir, baseName)
  if (!fs.existsSync(candidate)) return candidate
  if (isDir) {
    let i = 1
    candidate = path.join(destDir, `${baseName} 副本`)
    while (fs.existsSync(candidate)) {
      i += 1
      candidate = path.join(destDir, `${baseName} 副本 ${i}`)
    }
    return candidate
  }
  const parsed = path.parse(baseName)
  let i = 1
  candidate = path.join(destDir, `${parsed.name} 副本${parsed.ext}`)
  while (fs.existsSync(candidate)) {
    i += 1
    candidate = path.join(destDir, `${parsed.name} 副本 ${i}${parsed.ext}`)
  }
  return candidate
}

function isSubPathOrSame(parentDir: string, childPath: string): boolean {
  const rel = path.relative(path.resolve(parentDir), path.resolve(childPath))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

export function createFolderInVault(parentDir: string, folderName: string): string {
  const safe = folderName.replace(/[<>:"/\\|?*]+/g, ' ').trim()
  if (!safe) throw new Error('文件夹名称不能为空')
  const target = path.join(parentDir, safe)
  if (fs.existsSync(target)) throw new Error(`文件夹已存在：${safe}`)
  fs.mkdirSync(target, { recursive: true })
  pushVaultUndo({ kind: 'create', label: safe, paths: [target] })
  return target
}

export function createMarkdownInDir(parentDir: string, title: string): string {
  const safe = title.replace(/[<>:"/\\|?*]+/g, ' ').trim() || `新建笔记_${Date.now()}`
  const finalName = safe.toLowerCase().endsWith('.md') ? safe : `${safe}.md`
  let target = path.join(parentDir, finalName)
  let i = 1
  const parsed = path.parse(finalName)
  while (fs.existsSync(target)) {
    target = path.join(parentDir, `${parsed.name}_${i}${parsed.ext}`)
    i += 1
  }
  const stem = path.parse(target).name
  fs.writeFileSync(target, `# ${stem}\n\n`, 'utf-8')
  pushVaultUndo({ kind: 'create', label: path.basename(target), paths: [target] })
  return target
}

export function renameVaultEntry(oldPath: string, newBaseName: string): string {
  const safe = newBaseName.replace(/[<>:"/\\|?*]+/g, '').trim()
  if (!safe) throw new Error('名称不能为空')
  const dir = path.dirname(oldPath)
  const stat = fs.statSync(oldPath)
  let finalName = safe
  if (stat.isFile()) {
    const oldExt = path.extname(oldPath)
    if (oldExt && !safe.toLowerCase().endsWith(oldExt.toLowerCase())) {
      finalName = `${safe}${oldExt}`
    }
  }
  const newPath = path.join(dir, finalName)
  if (path.resolve(newPath).toLowerCase() === path.resolve(oldPath).toLowerCase()) {
    return oldPath
  }
  if (fs.existsSync(newPath)) {
    throw new Error(`目标名称已存在：${finalName}`)
  }
  fs.renameSync(oldPath, newPath)
  pushVaultUndo({
    kind: 'rename',
    label: `${path.basename(oldPath)} → ${path.basename(newPath)}`,
    oldPath,
    newPath
  })
  return newPath
}

export function duplicateVaultFile(filePath: string): string {
  const stat = fs.statSync(filePath)
  const dir = path.dirname(filePath)
  const name = path.basename(filePath)
  const candidate = resolveUniqueTarget(dir, name, stat.isDirectory())
  if (stat.isDirectory()) {
    fs.cpSync(filePath, candidate, { recursive: true })
  } else {
    fs.copyFileSync(filePath, candidate)
  }
  pushVaultUndo({ kind: 'create', label: path.basename(candidate), paths: [candidate] })
  return candidate
}

export function moveVaultEntry(srcPath: string, destDir: string): string {
  if (!fs.existsSync(srcPath)) throw new Error('源文件不存在')
  if (!fs.existsSync(destDir) || !fs.statSync(destDir).isDirectory()) {
    throw new Error('目标目录不存在')
  }
  if (fs.statSync(srcPath).isDirectory() && isSubPathOrSame(srcPath, destDir)) {
    throw new Error('不能将文件夹移动到自身或子文件夹内')
  }
  const name = path.basename(srcPath)
  const target = path.join(destDir, name)
  if (path.resolve(target).toLowerCase() === path.resolve(srcPath).toLowerCase()) return srcPath
  if (fs.existsSync(target)) throw new Error(`目标目录已存在同名项：${name}`)
  fs.renameSync(srcPath, target)
  pushVaultUndo({ kind: 'move', label: name, oldPath: srcPath, newPath: target })
  return target
}

export function copyPathsToDir(srcPaths: string[], destDir: string): string[] {
  if (!fs.existsSync(destDir) || !fs.statSync(destDir).isDirectory()) {
    throw new Error('目标目录不存在')
  }
  const created: string[] = []
  for (const src of srcPaths) {
    if (!src || !fs.existsSync(src)) continue
    const st = fs.statSync(src)
    if (st.isDirectory() && isSubPathOrSame(src, destDir)) {
      throw new Error(`不能将文件夹「${path.basename(src)}」复制到自身内部`)
    }
    const target = resolveUniqueTarget(destDir, path.basename(src), st.isDirectory())
    if (st.isDirectory()) {
      fs.cpSync(src, target, { recursive: true })
    } else {
      fs.copyFileSync(src, target)
    }
    created.push(target)
  }
  if (created.length > 0) {
    const label = created.length === 1 ? path.basename(created[0]) : `${created.length} 个项目`
    pushVaultUndo({ kind: 'create', label, paths: created })
  }
  return created
}

export async function trashVaultEntry(targetPath: string): Promise<{ ok: boolean; canUndo: boolean }> {
  if (!fs.existsSync(targetPath)) return { ok: false, canUndo: false }
  const snapshot = captureRamSnapshot(targetPath)
  await shell.trashItem(targetPath)
  if (snapshot) {
    pushVaultUndo({
      kind: 'trash',
      label: path.basename(targetPath),
      snapshots: [snapshot]
    })
    return { ok: true, canUndo: true }
  }
  return { ok: true, canUndo: false }
}

export function setVaultClipboardPaths(paths: string[]): string[] {
  vaultClipboardPaths = paths.filter((p) => p && fs.existsSync(p))
  return vaultClipboardPaths
}

function readOsClipboardFilePaths(): string[] {
  try {
    const raw = clipboard.readBuffer('FileNameW')
    if (raw && raw.length >= 2) {
      const decoded = raw.toString('utf16le').replace(/\0+$/, '').trim()
      if (decoded && fs.existsSync(decoded)) return [decoded]
    }
  } catch {
    // ignore OS clipboard probe errors
  }
  return []
}

export function pasteVaultClipboardToDir(destDir: string): string[] {
  const validInternal = vaultClipboardPaths.filter((p) => fs.existsSync(p))
  const sources = validInternal.length > 0 ? validInternal : readOsClipboardFilePaths()
  if (sources.length === 0) return []
  return copyPathsToDir(sources, destDir)
}

export async function undoVaultAction(): Promise<VaultUndoRedoResult> {
  const op = vaultUndoStack.pop()
  if (!op) return { ok: false }

  try {
    if (op.kind === 'trash') {
      const restoredPaths: string[] = []
      for (const snap of op.snapshots) {
        if (fs.existsSync(snap.targetPath)) {
          throw new Error(`原位置已存在同名项：${path.basename(snap.targetPath)}`)
        }
        restoredPaths.push(restoreRamSnapshot(snap))
      }
      vaultRedoStack.push(op)
      return { ok: true, kind: 'trash', label: op.label, restoredPaths }
    }

    if (op.kind === 'rename' || op.kind === 'move') {
      if (!fs.existsSync(op.newPath)) {
        throw new Error(`找不到目标路径：${path.basename(op.newPath)}`)
      }
      if (fs.existsSync(op.oldPath)) {
        throw new Error(`原位置已存在同名项：${path.basename(op.oldPath)}`)
      }
      fs.mkdirSync(path.dirname(op.oldPath), { recursive: true })
      fs.renameSync(op.newPath, op.oldPath)
      vaultRedoStack.push(op)
      return { ok: true, kind: op.kind, label: op.label, renamedFrom: op.newPath, renamedTo: op.oldPath }
    }

    if (op.kind === 'create') {
      const snapshots: RamSnapshot[] = []
      const removedPaths: string[] = []
      for (const p of op.paths) {
        if (fs.existsSync(p)) {
          const snap = captureRamSnapshot(p)
          if (snap) snapshots.push(snap)
          await shell.trashItem(p)
          removedPaths.push(p)
        }
      }
      op.snapshots = snapshots
      vaultRedoStack.push(op)
      return { ok: true, kind: 'create', label: op.label, removedPaths }
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
  return { ok: false }
}

export async function redoVaultAction(): Promise<VaultUndoRedoResult> {
  const op = vaultRedoStack.pop()
  if (!op) return { ok: false }

  try {
    if (op.kind === 'trash') {
      const removedPaths: string[] = []
      for (const snap of op.snapshots) {
        if (fs.existsSync(snap.targetPath)) {
          await shell.trashItem(snap.targetPath)
          removedPaths.push(snap.targetPath)
        }
      }
      vaultUndoStack.push(op)
      return { ok: true, kind: 'trash', label: op.label, removedPaths }
    }

    if (op.kind === 'rename' || op.kind === 'move') {
      if (!fs.existsSync(op.oldPath)) {
        throw new Error(`找不到原路径：${path.basename(op.oldPath)}`)
      }
      if (fs.existsSync(op.newPath)) {
        throw new Error(`目标位置已存在同名项：${path.basename(op.newPath)}`)
      }
      fs.mkdirSync(path.dirname(op.newPath), { recursive: true })
      fs.renameSync(op.oldPath, op.newPath)
      vaultUndoStack.push(op)
      return { ok: true, kind: op.kind, label: op.label, renamedFrom: op.oldPath, renamedTo: op.newPath }
    }

    if (op.kind === 'create') {
      const restoredPaths: string[] = []
      for (const snap of op.snapshots || []) {
        if (!fs.existsSync(snap.targetPath)) {
          restoredPaths.push(restoreRamSnapshot(snap))
        }
      }
      vaultUndoStack.push(op)
      return { ok: true, kind: 'create', label: op.label, restoredPaths }
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
  return { ok: false }
}

// =========================================================================
// <vaultName>_data Inspection & Per-Paper Selective Cleanup (Recycle Bin safe)
// =========================================================================

function measurePathRecursive(targetPath: string): { count: number; bytes: number } {
  if (!fs.existsSync(targetPath)) return { count: 0, bytes: 0 }
  const st = fs.statSync(targetPath)
  if (st.isFile()) return { count: 1, bytes: st.size }
  if (!st.isDirectory()) return { count: 0, bytes: 0 }
  let count = 0
  let bytes = 0
  for (const item of fs.readdirSync(targetPath, { withFileTypes: true })) {
    const sub = measurePathRecursive(path.join(targetPath, item.name))
    count += sub.count
    bytes += sub.bytes
  }
  return { count, bytes }
}

interface CategorizedPaperPaths {
  pdfTrans: string[]
  mdTrans: string[]
  notes: string[]
  assets: string[]
  metadata: string[]
  workspace: string[]
}

function classifyPaperDataDir(dirPath: string): CategorizedPaperPaths {
  const result: CategorizedPaperPaths = { pdfTrans: [], mdTrans: [], notes: [], assets: [], metadata: [], workspace: [] }
  if (!fs.existsSync(dirPath)) return result

  for (const item of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, item.name)
    const lower = item.name.toLowerCase()

    if (item.isDirectory()) {
      if (lower === 'pages') {
        result.pdfTrans.push(full)
      } else if (lower === 'assets') {
        result.assets.push(full)
      }
      continue
    }

    if (lower.endsWith('-mono.pdf') || lower.endsWith('-dual.pdf') || lower.endsWith('.pdf')) {
      result.pdfTrans.push(full)
    } else if (isGeneratedMarkdown(lower)) {
      result.mdTrans.push(full)
    } else if (lower.endsWith('.md')) {
      result.notes.push(full)
    } else if (/\.(png|jpe?g|webp|gif|svg)$/i.test(lower)) {
      result.assets.push(full)
    } else if (/^metadata-[a-f0-9]{16}\.json$/.test(lower)) {
      result.metadata.push(full)
    } else if (/^workspace-[a-f0-9]{16}\.json$/.test(lower)) {
      result.workspace.push(full)
    }
  }
  return result
}

function sumPaths(paths: string[]): { count: number; bytes: number } {
  let count = 0
  let bytes = 0
  for (const p of paths) {
    const m = measurePathRecursive(p)
    count += m.count
    bytes += m.bytes
  }
  return { count, bytes }
}

export function inspectVaultData(vaultRoot: string): VaultDataOverview {
  const dataRoot = vaultRoot ? getVaultDataRoot(vaultRoot) : ''
  if (!dataRoot || !fs.existsSync(dataRoot)) {
    return {
      dataRoot,
      exists: false,
      totalBytes: 0,
      papers: [],
      sharedAssets: { count: 0, bytes: 0 }
    }
  }

  const papers: PaperDataEntry[] = []
  let sharedAssets = { count: 0, bytes: 0 }
  let totalBytes = 0

  for (const entry of fs.readdirSync(dataRoot, { withFileTypes: true })) {
    const full = path.join(dataRoot, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '索引') continue
      if (entry.name.toLowerCase() === 'assets' || entry.name === '图片') {
        const stats = measurePathRecursive(full)
        sharedAssets = {
          count: sharedAssets.count + stats.count,
          bytes: sharedAssets.bytes + stats.bytes
        }
        totalBytes += stats.bytes
        continue
      }
      const cls = classifyPaperDataDir(full)
      const pdfTrans = sumPaths(cls.pdfTrans)
      const mdTrans = sumPaths(cls.mdTrans)
      const notes = sumPaths(cls.notes)
      const assets = sumPaths(cls.assets)
      const metadata = sumPaths(cls.metadata)
      const workspace = sumPaths(cls.workspace)
      const dirTotal = pdfTrans.bytes + mdTrans.bytes + notes.bytes + assets.bytes + metadata.bytes + workspace.bytes
      const hasAny = pdfTrans.count + mdTrans.count + notes.count + assets.count + metadata.count + workspace.count > 0
      if (hasAny) {
        papers.push({
          paperStem: entry.name,
          dirPath: full,
          totalBytes: dirTotal,
          pdfTrans,
          mdTrans,
          notes,
          assets,
          metadata,
          workspace
        })
        totalBytes += dirTotal
      }
    } else if (entry.isFile()) {
      try {
        totalBytes += fs.statSync(full).size
      } catch {
        // ignore
      }
    }
  }

  papers.sort((a, b) => b.totalBytes - a.totalBytes)
  return {
    dataRoot,
    exists: true,
    totalBytes,
    papers,
    sharedAssets
  }
}

function pruneEmptyDir(dirPath: string): void {
  try {
    if (fs.existsSync(dirPath) && fs.readdirSync(dirPath).length === 0) {
      fs.rmdirSync(dirPath)
    }
  } catch {
    // ignore
  }
}

export async function clearPaperDataCategory(
  vaultRoot: string,
  paperStem: string,
  category: PaperDataCategory
): Promise<{ removedCount: number; freedBytes: number }> {
  const dataRoot = getVaultDataRoot(vaultRoot)
  const paperDir = path.join(dataRoot, paperStem)
  // Guard against path traversal outside <vaultName>_data
  if (path.dirname(paperDir) !== dataRoot || paperDir === path.join(dataRoot, '索引') || !isSubPathOrSame(dataRoot, paperDir) || !fs.existsSync(paperDir)) {
    return { removedCount: 0, freedBytes: 0 }
  }

  if (category === 'all') {
    const m = measurePathRecursive(paperDir)
    await shell.trashItem(paperDir)
    return { removedCount: m.count, freedBytes: m.bytes }
  }

  const cls = classifyPaperDataDir(paperDir)
  const targets = cls[category] || []
  let removedCount = 0
  let freedBytes = 0

  for (const t of targets) {
    if (!fs.existsSync(t)) continue
    const m = measurePathRecursive(t)
    await shell.trashItem(t)
    removedCount += m.count
    freedBytes += m.bytes
  }
  pruneEmptyDir(paperDir)
  return { removedCount, freedBytes }
}

export async function clearAllVaultDataByCategory(
  vaultRoot: string,
  category: 'pdfTrans' | 'mdTrans' | 'assets'
): Promise<{ removedCount: number; freedBytes: number }> {
  const overview = inspectVaultData(vaultRoot)
  if (!overview.exists) return { removedCount: 0, freedBytes: 0 }

  let removedCount = 0
  let freedBytes = 0
  for (const p of overview.papers) {
    const res = await clearPaperDataCategory(vaultRoot, p.paperStem, category)
    removedCount += res.removedCount
    freedBytes += res.freedBytes
  }
  if (category === 'assets') {
    for (const folderName of ['图片', 'assets']) {
      const sharedDir = path.join(overview.dataRoot, folderName)
      if (fs.existsSync(sharedDir)) {
        const m = measurePathRecursive(sharedDir)
        await shell.trashItem(sharedDir)
        removedCount += m.count
        freedBytes += m.bytes
      }
    }
  }
  return { removedCount, freedBytes }
}

// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Bob Brown

import { convertCircuit, testCircuit, circuitLabel } from './circuitConversion'
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, net, protocol, shell } from 'electron'
import fs from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'
import { electronApp, is, optimizer } from '@electron-toolkit/utils'
import { formatPaperCitation } from '@shared/citation'
import {
  AgyRunRequest,
  ApiReasoningEffort,
  AppSettings,
  BrowserIdentityId,
  ChatMessage,
  CitationFormat,
  CircuitProgress,
  CircuitRequest,
  CodexRunRequest,
  DataDirMode,
  EditedPdfLinePayload,
  NormRect,
  PaneId,
  PaperDataCategory,
  PaperDetails,
  PdfAnnotation,
  ResourceDownloadEvent,
  SettingsExportOptions,
  WebAiTarget,
  WebViewBounds
} from '@shared/types'
import {
  appendToPaperNote,
  applyImportedSettingsConfig,
  buildSettingsExportBundle,
  clearAllVaultDataByCategory,
  clearPaperDataCategory,
  copyPathsToDir,
  createFolderInVault,
  createMarkdownInDir,
  createStandaloneNote,
  duplicateVaultFile,
  exportAutoNamedNote,
  getAnnotations,
  getOrInitPaperNote,
  getPaperDataDir,
  getPaperRecordPath,
  writePaperRecord,
  inspectVaultData,
  listNotesForPaper,
  loadSettings,
  moveVaultEntry,
  parseSettingsConfigFile,
  pasteVaultClipboardToDir,
  readFileBytes,
  readMarkdownFile,
  redoVaultAction,
  renameVaultEntry,
  resolveVaultImageFile,
  saveAnnotations,
  saveBase64Asset,
  saveSettings,
  scanVault,
  setVaultClipboardPaths,
  suggestAutoNoteTitle,
  trashVaultEntry,
  undoVaultAction,
  writeMarkdownFile
} from './vault'
import { sidecarManager } from './sidecar'
import { webViewManager } from './webviews'
import { windowManager } from './windowManager'
import { chatWithPaper, generateStructuredNote, listProviderModels, quickTranslateSelection } from './aiClient'
import { codexCliManager } from './codexClient'
import { agyCliManager } from './agyClient'
import { edgeBridgeManager } from './edgeBridge'
import { loadPaperDetails, lookupPaperDoi, savePaperDetails } from './paperDetails'
import { currentPaperTags, stopWatchingVault, watchVault } from './vaultWatcher'
import { loadPaperWorkspace, savePaperWorkspace } from './paperWorkspace'
import { getWindowPlacement, trackWindowPlacement } from './windowPlacement'
import {
  bootstrapDataDirectory,
  getDataDirInfo,
  relaunchForDataDir,
  setDataDirPreference
} from './dataDir'

// Redirect userData / sessionData / cache BEFORE app.whenReady() when running in portable or custom data mode
bootstrapDataDirectory()

// 规避自动化指纹：Electron 默认会被 Google BotGuard 视作受控浏览器，
// 表现为「登录成功、第一轮正常、之后 StreamGenerate 全部失败但不掉登录」。
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled')

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'vault-asset',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true
    }
  }
])

let mainWindow: BrowserWindow | null = null
let cropClipboardActive = false

function getAppIconPath(): string | undefined {
  const candidates = [
    path.join(app.getAppPath(), 'resources', 'paperstudio-book.ico'),
    path.join(app.getAppPath(), 'resources', 'icon.ico'),
    path.join(app.getAppPath(), 'resources', 'icon.png'),
    path.join(process.cwd(), 'resources', 'paperstudio-book.ico'),
    path.join(__dirname, '../../resources/paperstudio-book.ico')
  ]
  return candidates.find((p) => fs.existsSync(p))
}

function applyWindowsTaskbarIdentity(win: BrowserWindow, iconPath?: string): void {
  if (process.platform !== 'win32') return
  try {
    win.setAppDetails({
      appId: 'com.paperstudio.desktop',
      ...(iconPath ? { appIconPath: iconPath, appIconIndex: 0 } : {}),
      relaunchCommand: `"${process.execPath}" "${app.getAppPath()}"`,
      relaunchDisplayName: 'PaperStudio'
    })
  } catch {
    // ignore
  }
}

const dragIconCache = new Map<string, Electron.NativeImage>()
function getDragIcon(kind: 'pdf' | 'md' | 'folder'): Electron.NativeImage {
  const cached = dragIconCache.get(kind)
  if (cached) return cached
  const size = 32
  const buf = Buffer.alloc(size * size * 4, 0)
  // BGRA color palette for crisp 32x32 native Windows drag badge
  const [r, g, b] = kind === 'pdf' ? [225, 65, 95] : kind === 'folder' ? [217, 140, 45] : [124, 92, 250]
  for (let y = 3; y < 29; y++) {
    for (let x = 5; x < 27; x++) {
      const idx = (y * size + x) * 4
      const border = y === 3 || y === 28 || x === 5 || x === 26
      const stripe = !border && y >= 11 && y <= 22 && y % 4 === 0 && x >= 9 && x <= 22
      buf[idx] = stripe ? 255 : border ? Math.max(0, b - 45) : b
      buf[idx + 1] = stripe ? 255 : border ? Math.max(0, g - 45) : g
      buf[idx + 2] = stripe ? 255 : border ? Math.max(0, r - 45) : r
      buf[idx + 3] = 235
    }
  }
  const img = nativeImage.createFromBitmap(buf, { width: size, height: size })
  dragIconCache.set(kind, img)
  return img
}

function createWindow(): void {
  const placement = getWindowPlacement('main', 1120, 700)
  const iconPath = getAppIconPath()
  mainWindow = new BrowserWindow({
    width: 1620,
    height: 980,
    minWidth: 1120,
    minHeight: 700,
    ...placement?.bounds,
    show: false,
    frame: false,
    backgroundColor: '#D9E6F2',
    title: 'PaperStudio',
    ...(iconPath ? { icon: iconPath } : {}),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true
    }
  })

  applyWindowsTaskbarIdentity(mainWindow, iconPath)
  webViewManager.attachWindow(mainWindow)
  webViewManager.onDownloadProgress(broadcastDownloadEvent)
  trackWindowPlacement(mainWindow, 'main')
  windowManager.setMainWindow(mainWindow, iconPath)
  windowManager.onDetachedClosed((paneId) => {
    if (paneId === 'ai-notes' && mainWindow && !mainWindow.isDestroyed()) {
      webViewManager.reattachToWindow(mainWindow)
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
    if (placement?.maximized) mainWindow?.maximize()
  })

  // Push Sidecar health changes live to all windows
  const unsubscribeHealth = sidecarManager.onHealthChange((health) => {
    for (const w of windowManager.getAllWindows()) {
      w.webContents.send('sidecar:healthChanged', health)
    }
  })

  mainWindow.on('closed', () => {
    unsubscribeHealth()
    windowManager.closeAllDetached()
    webViewManager.destroyAll()
    mainWindow = null
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    try {
      const parsed = new URL(details.url)
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        shell.openExternal(parsed.href)
      }
    } catch {
      // ignore invalid URLs
    }
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

function registerIpcHandlers(): void {
  // Window controls for frameless titlebar (works for BOTH main window and detached pop-out windows!)
  ipcMain.handle('window:minimize', (e) => {
    BrowserWindow.fromWebContents(e.sender)?.minimize()
  })
  ipcMain.handle('window:toggleMaximize', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return false
    if (win.isMaximized()) {
      win.unmaximize()
      return false
    } else {
      win.maximize()
      return true
    }
  })
  ipcMain.handle('window:isMaximized', (e) => BrowserWindow.fromWebContents(e.sender)?.isMaximized() ?? false)
  ipcMain.handle('window:close', (e) => {
    BrowserWindow.fromWebContents(e.sender)?.close()
  })
  ipcMain.handle('window:toggleAlwaysOnTop', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return false
    return windowManager.toggleAlwaysOnTop(win)
  })

  // Multi-monitor detached window manager & cross-window state sync
  ipcMain.handle('wm:detachPane', (_e, paneId: PaneId) => windowManager.detachPane(paneId))
  ipcMain.handle('wm:dockPane', (_e, paneId: PaneId) => windowManager.dockPane(paneId))
  ipcMain.handle('wm:dockAll', () => windowManager.dockAll())
  ipcMain.handle('wm:getDetachedPanes', () => windowManager.getDetachedPaneIds())
  ipcMain.handle('wm:requestSnapshot', (e) => {
    const target = BrowserWindow.fromWebContents(e.sender)
    if (target) windowManager.requestInitialSnapshot(target)
  })
  ipcMain.handle('wm:broadcastState', (e, patch: Record<string, unknown>) => {
    windowManager.broadcastState(e.sender.id, patch)
    return true
  })

  // Settings
  ipcMain.handle('settings:get', () => loadSettings())
  ipcMain.handle('settings:save', (_e, partial: Partial<AppSettings>) => {
    const saved = saveSettings(partial)
    if (partial.lastVaultPath !== undefined) activateVaultWatch(saved.lastVaultPath)
    if (partial.geminiEdgeBridge === false) {
      void edgeBridgeManager.captureBoundsOnce()
    }
    return saved
  })
  ipcMain.handle('settings:exportConfig', async (_e, options: SettingsExportOptions) => {
    if (!mainWindow) return null
    webViewManager.hideAll(mainWindow)
    const bundle = buildSettingsExportBundle(options)
    const today = new Date().toISOString().slice(0, 10)
    const res = await dialog.showSaveDialog(mainWindow, {
      title: '导出 PaperStudio 配置文件 (.json)',
      defaultPath: `paperstudio-config-${today}.json`,
      filters: [{ name: 'PaperStudio 配置文件 (.json)', extensions: ['json'] }]
    })
    if (res.canceled || !res.filePath) return null
    fs.writeFileSync(res.filePath, JSON.stringify(bundle, null, 2), 'utf-8')
    return {
      path: res.filePath,
      keyCount: Object.keys(bundle.settings).length,
      sections: bundle.sections,
      includesSecrets: bundle.includesSecrets
    }
  })
  ipcMain.handle('settings:pickImportConfig', async () => {
    if (!mainWindow) return null
    webViewManager.hideAll(mainWindow)
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择要导入的 PaperStudio 配置文件 (.json)',
      properties: ['openFile'],
      filters: [{ name: 'JSON 配置文件 (.json)', extensions: ['json'] }]
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return parseSettingsConfigFile(res.filePaths[0])
  })
  ipcMain.handle(
    'settings:applyImportedConfig',
    (_e, patch: Partial<AppSettings>, keepExistingSecrets = true, trustChangedBaseUrls = false) => {
      const saved = applyImportedSettingsConfig(patch, keepExistingSecrets, trustChangedBaseUrls)
      return saved
    }
  )

  // Vault & Filesystem
  ipcMain.handle('vault:pickFolder', async () => {
    if (!mainWindow) return null
    webViewManager.hideAll(mainWindow)
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择本地论文目录（支持已有 Obsidian 仓库）',
      properties: ['openDirectory']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    const chosen = res.filePaths[0]
    saveSettings({ lastVaultPath: chosen })
    activateVaultWatch(chosen)
    return chosen
  })

  ipcMain.handle('vault:scan', (_e, vaultRoot: string) => scanVault(vaultRoot))
  ipcMain.handle('vault:readPdfBytes', (_e, filePath: string) => readFileBytes(filePath))
  ipcMain.handle('vault:openInExplorer', (_e, filePath: string) => {
    shell.showItemInFolder(filePath)
  })
  ipcMain.handle('vault:openPaperDataDir', async (_e, vaultRoot: string, pdfPath: string) => {
    const dir = getPaperDataDir(vaultRoot, pdfPath)
    fs.mkdirSync(dir, { recursive: true })
    await shell.openPath(dir)
    return dir
  })
  ipcMain.handle('vault:openWithDefault', (_e, filePath: string) => shell.openPath(filePath))
  ipcMain.handle('vault:createFolder', (_e, parentDir: string, name: string) =>
    createFolderInVault(parentDir, name)
  )
  ipcMain.handle('vault:createMarkdown', (_e, parentDir: string, title: string) =>
    createMarkdownInDir(parentDir, title)
  )
  ipcMain.handle('vault:rename', (_e, oldPath: string, newName: string) =>
    renameVaultEntry(oldPath, newName)
  )
  ipcMain.handle('vault:duplicate', (_e, filePath: string) => duplicateVaultFile(filePath))
  ipcMain.handle('vault:move', async (_e, srcPath: string, defaultDir?: string) => {
    if (!mainWindow) return null
    webViewManager.hideAll(mainWindow)
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择要移动到的目标文件夹',
      defaultPath: defaultDir,
      properties: ['openDirectory']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return moveVaultEntry(srcPath, res.filePaths[0])
  })
  ipcMain.handle('vault:moveToDir', (_e, srcPath: string, destDir: string) =>
    moveVaultEntry(srcPath, destDir)
  )
  ipcMain.handle('vault:copyToDir', (_e, srcPaths: string[], destDir: string) =>
    copyPathsToDir(srcPaths, destDir)
  )
  ipcMain.handle('vault:setClipboard', (_e, paths: string[]) => setVaultClipboardPaths(paths))
  ipcMain.handle('vault:pasteToDir', (_e, destDir: string) => pasteVaultClipboardToDir(destDir))
  ipcMain.handle('vault:undo', () => undoVaultAction())
  ipcMain.handle('vault:redo', () => redoVaultAction())
  ipcMain.handle('vault:trash', (_e, targetPath: string) => trashVaultEntry(targetPath))
  ipcMain.handle('vault:inspectData', (_e, vaultRoot: string) => inspectVaultData(vaultRoot))
  ipcMain.handle(
    'vault:clearPaperData',
    (_e, vaultRoot: string, paperStem: string, category: PaperDataCategory) =>
      clearPaperDataCategory(vaultRoot, paperStem, category)
  )
  ipcMain.handle(
    'vault:clearAllDataByCategory',
    (_e, vaultRoot: string, category: 'pdfTrans' | 'mdTrans' | 'assets') =>
      clearAllVaultDataByCategory(vaultRoot, category)
  )
  ipcMain.handle('vault:copyText', (_e, text: string) => {
    cropClipboardActive = false
    clipboard.writeText(text)
    return true
  })
  ipcMain.handle('ui:copyImageToClipboard', (_e, dataUrl: string) => {
    try {
      const img = nativeImage.createFromDataURL(dataUrl)
      if (img.isEmpty()) return false
      clipboard.writeImage(img)
      cropClipboardActive = true
      return true
    } catch {
      return false
    }
  })
  ipcMain.handle('ui:clearCropClipboard', () => {
    if (!cropClipboardActive) return false
    cropClipboardActive = false
    try {
      if (!clipboard.readImage().isEmpty()) {
        clipboard.clear()
        return true
      }
    } catch {
      // ignore
    }
    return false
  })
  ipcMain.on('vault:startDrag', (e, targetPath: string) => {
    if (!targetPath || !fs.existsSync(targetPath)) return
    let kind: 'pdf' | 'md' | 'folder' = 'md'
    try {
      const st = fs.statSync(targetPath)
      if (st.isDirectory()) kind = 'folder'
      else if (targetPath.toLowerCase().endsWith('.pdf')) kind = 'pdf'
    } catch {
      return
    }
    e.sender.startDrag({
      file: targetPath,
      icon: getDragIcon(kind)
    })
  })

  // Annotations
  ipcMain.handle('annotations:get', (_e, vaultRoot: string, pdfPath: string) =>
    getAnnotations(vaultRoot, pdfPath)
  )
  ipcMain.handle('annotations:save', (_e, vaultRoot: string, pdfPath: string, list: PdfAnnotation[]) => {
    saveAnnotations(vaultRoot, pdfPath, list)
    return true
  })

  // Markdown / Obsidian Notes
  ipcMain.handle('notes:getForPdf', (_e, vaultRoot: string, pdfPath: string) =>
    getOrInitPaperNote(vaultRoot, pdfPath)
  )
  ipcMain.handle('notes:read', (_e, filePath: string) => readMarkdownFile(filePath))
  ipcMain.on('notes:writeOnClose', (event, file: string, content: string) => {
    try {
      if (!/\.md$/i.test(file)) throw Error('仅支持 Markdown 笔记')
      writeMarkdownFile(file, content)
      event.returnValue = ''
    } catch (error) { event.returnValue = String(error) }
  })
  ipcMain.handle('notes:write', (_e, filePath: string, content: string) => {
    writeMarkdownFile(filePath, content)
    return true
  })
  ipcMain.handle('notes:appendToPaper', (_e, vaultRoot: string, pdfPath: string, section: string) =>
    appendToPaperNote(vaultRoot, pdfPath, section)
  )
  ipcMain.handle(
    'notes:createStandalone',
    (_e, vaultRoot: string, title: string, body: string, sourcePdfPath?: string) =>
      createStandaloneNote(vaultRoot, title, body, sourcePdfPath)
  )
  ipcMain.handle(
    'notes:exportAuto',
    (_e, vaultRoot: string, body: string, sourcePdfPath?: string) =>
      exportAutoNamedNote(vaultRoot, body, sourcePdfPath)
  )
  ipcMain.handle(
    'notes:suggestTitle',
    (_e, vaultRoot: string, body: string, sourcePdfPath?: string) =>
      suggestAutoNoteTitle(vaultRoot, body, sourcePdfPath)
  )
  ipcMain.handle('notes:listForPaper', (_e, vaultRoot: string, pdfPath?: string) =>
    listNotesForPaper(vaultRoot, pdfPath)
  )
  ipcMain.handle('notes:saveAsset', (_e, vaultRoot: string, base64: string, prefix?: string) =>
    saveBase64Asset(vaultRoot, base64, prefix)
  )

  // Python Sidecar (PyMuPDF + pdf2zh)
  ipcMain.handle('sidecar:health', () => sidecarManager.checkHealth())
  ipcMain.handle('sidecar:start', () => sidecarManager.start())
  ipcMain.handle('sidecar:pdfMeta', (_e, pdfPath: string) =>
    sidecarManager.request('/pdf/meta', 'POST', { pdfPath })
  )
  ipcMain.handle(
    'sidecar:cropRegion',
    (_e, payload: { pdfPath: string; page: number; rect: NormRect; vaultRoot?: string }) => {
      // Keep crop strictly in memory — zero disk files written unless the user explicitly pastes/saves into a note!
      return sidecarManager.request('/pdf/crop', 'POST', {
        pdfPath: payload.pdfPath,
        page: payload.page,
        rect: payload.rect,
        dpi: 240,
        vaultRoot: payload.vaultRoot
      })
    }
  )
  ipcMain.handle('sidecar:textBlocks', (_e, pdfPath: string, page: number) =>
    sidecarManager.request('/pdf/text-blocks', 'POST', { pdfPath, page })
  )
  ipcMain.handle(
    'sidecar:editLines',
    (_e, payload: { pdfPath: string; page: number; lines: EditedPdfLinePayload[]; vaultRoot?: string }) =>
      sidecarManager.request('/pdf/edit-lines', 'POST', payload)
  )
  ipcMain.handle(
    'sidecar:editText',
    (
      _e,
      payload: {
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
      }
    ) => sidecarManager.request('/pdf/edit-text', 'POST', payload)
  )
  ipcMain.handle('sidecar:undoPdf', (_e, pdfPath: string) =>
    sidecarManager.request('/pdf/undo', 'POST', { pdfPath })
  )
  ipcMain.handle('sidecar:redoPdf', (_e, pdfPath: string) =>
    sidecarManager.request('/pdf/redo', 'POST', { pdfPath })
  )
  ipcMain.handle('sidecar:readPdfAnnotations', (_e, pdfPath: string) =>
    sidecarManager.request('/pdf/read-annotations', 'POST', { pdfPath })
  )
  ipcMain.handle(
    'sidecar:writeAnnotationsToPdf',
    (_e, payload: { pdfPath: string; annotations: PdfAnnotation[]; vaultRoot?: string }) =>
      sidecarManager.request('/pdf/sync-annotations', 'POST', payload)
  )
  ipcMain.handle(
    'sidecar:translateStart',
    (
      _e,
      payload: {
        pdfPath: string
        vaultRoot: string
        mode: 'page' | 'full'
        page?: number
        engine?: 'pdf2zh' | 'llm-overlay' | 'codex-overlay' | 'agy-overlay'
        service?: string
      }
    ) => {
      const settings = loadSettings()
      return sidecarManager.request('/translate/start', 'POST', {
        pdfPath: payload.pdfPath,
        vaultRoot: payload.vaultRoot,
        mode: payload.mode,
        page: payload.page,
        engine: payload.engine || settings.translationEngine,
        service: payload.service || settings.pdf2zhService,
        hfMirror: settings.hfMirror,
        apiConfig: { ...settings, circuitApiKey: undefined }
      })
    }
  )
  ipcMain.handle('sidecar:translateStatus', (_e, jobId: string) =>
    sidecarManager.request(`/translate/status/${encodeURIComponent(jobId)}`, 'GET')
  )
  let circuitStatus: CircuitProgress | null = null
  let conversion: AbortController | undefined
  ipcMain.handle('circuit:cancel', () => conversion?.abort())
  ipcMain.handle('circuit:test', (_e, image?: string) => testCircuit(loadSettings(), app.getAppPath(), image))
  ipcMain.handle('circuit:status', () => circuitStatus)
  ipcMain.handle('circuit:convert', async (_event, req: CircuitRequest) => {
    if (circuitStatus?.state === 'running') throw new Error('已有电路正在转换，请稍候。')
    const settings = loadSettings()
    const task = new AbortController()
    conversion = task
    let model = ''
    let current = 0
    const publish = (percent: number, label: string, state: CircuitProgress['state'] = 'running', directory?: string) => {
      current = percent
      circuitStatus = { page: req.page, percent, label, state, directory, model, paper: path.basename(req.pdfPath || '') }
      for (const w of windowManager.getAllWindows()) {
        if (!w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send('circuit:progress', circuitStatus)
      }
    }
    try {
      model = circuitLabel(settings, req)
      const result = await convertCircuit(settings, req, (percent, label, selected) => {
        if (selected) model = selected
        publish(percent, label)
      }, task.signal, app.getAppPath())
      const summary = result.layout === 'native-layout' ? '原图排版已复验'
        : '排版复验失败，已导出普通图'
      publish(100, summary + (result.warnings ? '，' + result.warnings + ' 项待核对' : '与网表，请核对'), 'done', result.dir)
      return result.dir
    } catch (error) {
      const phase = current < 16 ? '转换准备' : current < 40 ? 'AI 识别' : current < 48 ? '识别校验' : '本地绘图与导出'
      const detail = (error instanceof Error ? error.message : String(error))
        .replace(/data:image\/\S+|(?:Bearer\s+|(?:api[_-]?key|token|password)[=: ]+)\S+|sk-[\w-]+/ig, '[已隐藏]').slice(0, 210)
      const message = task.signal.aborted ? '已取消转换' : phase + '失败。' + detail
      publish(current, message, task.signal.aborted ? 'cancelled' : 'failed')
      throw Error(message)
    } finally { conversion = undefined }
  })
  ipcMain.handle('sidecar:translationJobs', (_e, pdfPath: string, vaultRoot: string) =>
    sidecarManager.request('/translate/jobs', 'POST', { pdfPath, vaultRoot })
  )
  ipcMain.handle('sidecar:translateCache', (_e, pdfPath: string, vaultRoot: string) =>
    sidecarManager.request('/translate/cache', 'POST', { pdfPath, vaultRoot })
  )
  ipcMain.handle('sidecar:translateMdStart', (_e, pdfPath: string, vaultRoot: string) => {
    const settings = loadSettings()
    return sidecarManager.request('/translate/md/start', 'POST', {
      pdfPath,
      vaultRoot,
      apiConfig: { ...settings, circuitApiKey: undefined }
    })
  })
  ipcMain.handle('sidecar:translateMdLoad', (_e, pdfPath: string, vaultRoot?: string) =>
    sidecarManager.request('/translate/md/load', 'POST', { pdfPath, vaultRoot: vaultRoot || '' })
  )
  ipcMain.handle('sidecar:summaryStart', (_e, pdfPath: string, vaultRoot: string) => {
    const settings = loadSettings()
    return sidecarManager.request('/translate/summary/start', 'POST', {
      pdfPath,
      vaultRoot,
      apiConfig: { ...settings, circuitApiKey: undefined }
    })
  })
  ipcMain.handle('sidecar:summaryLoad', (_e, pdfPath: string, vaultRoot?: string) =>
    sidecarManager.request('/translate/summary/load', 'POST', { pdfPath, vaultRoot: vaultRoot || '' })
  )
  ipcMain.handle('sidecar:extractText', (_e, pdfPath: string) =>
    sidecarManager.request('/pdf/extract-text', 'POST', { pdfPath })
  )
  ipcMain.handle(
    'sidecar:addTextBox',
    (
      _e,
      payload: {
        pdfPath: string
        page: number
        rect: NormRect
        text: string
        fontSize: number
        color: string
        fontFamily?: 'serif' | 'sans' | 'mono'
        bold?: boolean
        italic?: boolean
      }
    ) => sidecarManager.request('/pdf/add-textbox', 'POST', payload)
  )

  // Embedded WebView AI (Gemini / DeepSeek)
  ipcMain.handle(
    'webview:syncBounds',
    (e, target: WebAiTarget | null, bounds: WebViewBounds, visible: boolean) => {
      const senderWin = BrowserWindow.fromWebContents(e.sender)
      webViewManager.syncBounds(target, bounds, visible, senderWin)
      return true
    }
  )
  ipcMain.handle('webview:hideAll', (e) => {
    const senderWin = BrowserWindow.fromWebContents(e.sender)
    webViewManager.hideAll(senderWin)
    return true
  })
  ipcMain.handle('webview:reload', (_e, target: WebAiTarget) => {
    webViewManager.reload(target)
    return true
  })
  ipcMain.handle('webview:goHome', (_e, target: WebAiTarget) => {
    webViewManager.goHome(target)
    return true
  })
  ipcMain.handle('webview:goBack', (_e, target: WebAiTarget) => {
    webViewManager.goBack(target)
    return true
  })
  ipcMain.handle('webview:openExternal', (_e, target: WebAiTarget) => {
    webViewManager.openExternal(target)
    return true
  })
  ipcMain.handle('webview:readClipboardMarkdown', () => webViewManager.readClipboardAsMarkdown())
  ipcMain.handle(
    'webview:injectAsk',
    (_e, target: WebAiTarget, prompt: string, imageBase64?: string, autoSend?: boolean) => {
      const settings = loadSettings()
      if (target === 'gemini' && settings.geminiEdgeBridge) {
        return edgeBridgeManager.sendAskToEdgeGemini({
          prompt,
          imageBase64,
          autoPaste: settings.geminiEdgeAutoPaste !== false,
          autoSend: Boolean(autoSend ?? settings.geminiEdgeAutoSend),
          appWindow: settings.geminiEdgeAppWindow !== false,
          mainWin: mainWindow
        })
      }
      return webViewManager.injectAsk(
        target,
        prompt,
        imageBase64,
        autoSend ?? settings.autoSendWebAi
      )
    }
  )
  ipcMain.handle('webview:captureLastResponse', (_e, target: WebAiTarget) =>
    webViewManager.captureLastResponse(target)
  )
  ipcMain.handle(
    'webview:clearCache',
    (_e, target: WebAiTarget | 'all', includeCookies = true) =>
      webViewManager.clearSiteCache(target, includeCookies)
  )
  ipcMain.handle('webview:attachFile', (_e, target: WebAiTarget, filePath: string) => {
    const settings = loadSettings()
    if (target === 'gemini' && settings.geminiEdgeBridge) {
      return edgeBridgeManager.attachFileToEdgeGemini({
        filePath,
        autoPaste: settings.geminiEdgeAutoPaste !== false,
        appWindow: settings.geminiEdgeAppWindow !== false,
        mainWin: mainWindow
      })
    }
    return webViewManager.attachFile(target, filePath)
  })
  ipcMain.handle('edgeBridge:openGemini', (_e, appWindow?: boolean, focusIfOpen = false) => {
    const settings = loadSettings()
    return edgeBridgeManager.openOrFocusGeminiEdge(
      appWindow ?? settings.geminiEdgeAppWindow !== false,
      Boolean(focusIfOpen)
    )
  })
  ipcMain.handle('edgeBridge:tileSideBySide', (_e, appWindow?: boolean) => {
    const settings = loadSettings()
    return edgeBridgeManager.tileSideBySide(mainWindow, appWindow ?? settings.geminiEdgeAppWindow !== false)
  })
  ipcMain.handle(
    'edgeBridge:dockOverPane',
    (_e, rect: { x: number; y: number; width: number; height: number }, appWindow?: boolean) => {
      const settings = loadSettings()
      return edgeBridgeManager.dockOverPane(mainWindow, rect, appWindow ?? settings.geminiEdgeAppWindow !== false)
    }
  )
  ipcMain.handle('edgeBridge:status', () => edgeBridgeManager.getGeminiWindowStatus())

  // 内嵌网页浏览器身份：切换 UA / Sec-CH-UA 客户端提示 / navigator 指纹（设置 → 网页身份与指纹）
  ipcMain.handle('webview:identityState', () => webViewManager.getIdentityState())
  ipcMain.handle(
    'webview:setIdentity',
    (_e, target: WebAiTarget | 'all', identityId: BrowserIdentityId) =>
      target === 'all'
        ? webViewManager.setBrowserIdentityForAll(identityId)
        : webViewManager.setBrowserIdentity(target, identityId)
  )

  // Hybrid Direct AI API
  ipcMain.handle('ai:quickTranslate', (_e, selectedText: string, paperTitle?: string) =>
    quickTranslateSelection(loadSettings(), selectedText, paperTitle)
  )
  ipcMain.handle(
    'ai:chat',
    (
      _e,
      history: ChatMessage[],
      paperTitle?: string,
      options?: { model?: string; reasoningEffort?: ApiReasoningEffort }
    ) => chatWithPaper(loadSettings(), history, paperTitle, options)
  )
  ipcMain.handle('ai:generateStructuredNote', (_e, paperTitle: string, excerpts: string[]) =>
    generateStructuredNote(loadSettings(), paperTitle, excerpts)
  )
  ipcMain.handle(
    'ai:listModels',
    (
      _e,
      provider?: 'deepseek' | 'gemini' | 'openai' | 'custom',
      overrideConfig?: { apiKey?: string; baseUrl?: string }
    ) => listProviderModels(loadSettings(), provider, overrideConfig)
  )

  // Local Codex CLI Bridge (model + reasoning effort + approval/sandbox policy)
  ipcMain.handle('codex:info', () => codexCliManager.getConfigInfo())
  ipcMain.handle('codex:cancel', () => codexCliManager.cancel())
  ipcMain.handle('codex:run', (e, req: CodexRunRequest) =>
    codexCliManager.runTurn(req, (ev) => {
      if (!e.sender.isDestroyed()) {
        e.sender.send('codex:event', ev)
      }
    })
  )

  // Local Antigravity CLI (agy) Bridge
  ipcMain.handle('agy:info', (_e, forceRefresh = false) => agyCliManager.getConfigInfo(Boolean(forceRefresh)))
  ipcMain.handle('agy:cancel', () => agyCliManager.cancel())
  ipcMain.handle('agy:run', (e, req: AgyRunRequest) =>
    agyCliManager.runTurn(req, (ev) => {
      if (!e.sender.isDestroyed()) {
        e.sender.send('agy:event', ev)
      }
    })
  )

  ipcMain.handle('paperDetails:keywords', (_e, vault: string, pdf: string, input: string) => {
    const tags = [...new Set(input.split(/[,，、;；\n]/).map(t => t.trim()).filter(Boolean))]
    if (tags.length && (tags.length < 3 || tags.length > 5 || tags.some(t => t.length > 36))) {
      throw Error('请填写 3～5 个不同的关键词，每个最多 36 字。清空可恢复自动提取。')
    }
    writePaperRecord(getPaperRecordPath(vault, pdf, 'keywords'), tags)
    return tags
  })
  ipcMain.handle('paperDetails:load', (_e, vaultPath: string, pdfPath: string) => ({
    ...loadPaperDetails(vaultPath, pdfPath),
    indexTags: currentPaperTags(vaultPath, pdfPath)
  }))
  ipcMain.handle('paperDetails:save', (_e, vaultPath: string, pdfPath: string, signature: string, details: PaperDetails) =>
    savePaperDetails(vaultPath, pdfPath, signature, details)
  )
  ipcMain.handle('paperDetails:lookupDoi', (_e, doi: string) => lookupPaperDoi(doi))
  ipcMain.handle('paperDetails:formatCitation', (_e, details: PaperDetails, format: CitationFormat) =>
    formatPaperCitation(details, format)
  )
  ipcMain.handle('paperDetails:copyCitation', (_e, details: PaperDetails, format: CitationFormat) => {
    const text = formatPaperCitation(details, format)
    clipboard.writeText(text)
    return text
  })
  ipcMain.handle('paperWorkspace:load', (_e, vaultPath: string, pdfPath: string) =>
    loadPaperWorkspace(vaultPath, pdfPath)
  )
  ipcMain.handle('paperWorkspace:save', (_e, vaultPath: string, pdfPath: string, patch: unknown) =>
    savePaperWorkspace(vaultPath, pdfPath, patch)
  )

  // Portable / Custom Default Data Directory Management
  ipcMain.handle('dataDir:getInfo', () => getDataDirInfo())
  ipcMain.handle('dataDir:pickCustom', async (_e, migrateCurrent = true) => {
    if (!mainWindow) return getDataDirInfo()
    webViewManager.hideAll(mainWindow)
    const current = getDataDirInfo()
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择 PaperStudio 默认数据目录（存放配置、登录态、记忆与翻译模型缓存）',
      defaultPath: current.activePath,
      properties: ['openDirectory', 'createDirectory']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return setDataDirPreference('custom', res.filePaths[0], migrateCurrent)
  })
  ipcMain.handle('dataDir:setMode', (_e, mode: DataDirMode, migrateCurrent = true) =>
    setDataDirPreference(mode, undefined, migrateCurrent)
  )
  ipcMain.handle('dataDir:openFolder', () => {
    const info = getDataDirInfo()
    fs.mkdirSync(info.activePath, { recursive: true })
    return shell.openPath(info.activePath)
  })
  ipcMain.handle('dataDir:relaunch', () => {
    relaunchForDataDir()
    return true
  })
}

function broadcastDownloadEvent(ev: ResourceDownloadEvent): void {
  for (const w of windowManager.getAllWindows()) {
    if (!w.isDestroyed()) {
      w.webContents.send('downloads:progress', ev)
    }
  }
}

function activateVaultWatch(vaultPath: string): void {
  watchVault(vaultPath, (root) => {
    for (const window of windowManager.getAllWindows()) {
      window.webContents.send('vault:changed', root)
    }
  })
}

app.whenReady().then(async () => {
  electronApp.setAppUserModelId('com.paperstudio.desktop')

  // Serve local vault note images (<vaultName>_data/图片/...) strictly sandboxed inside the active vault
  const VAULT_IMG_MIME: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.bmp': 'image/bmp',
    '.avif': 'image/avif'
  }
  protocol.handle('vault-asset', async (request) => {
    try {
      const urlObj = new URL(request.url)
      const rel = decodeURIComponent(urlObj.pathname).replace(/^\/+/, '')
      const vaultRoot = loadSettings().lastVaultPath
      const fullPath = resolveVaultImageFile(vaultRoot, rel)
      if (!fullPath) {
        return new Response('Not Found', { status: 404 })
      }
      const buf = await fs.promises.readFile(fullPath)
      const ext = path.extname(fullPath).toLowerCase()
      return new Response(buf, {
        status: 200,
        headers: {
          'Content-Type': VAULT_IMG_MIME[ext] || 'application/octet-stream',
          'Cache-Control': 'private, max-age=60'
        }
      })
    } catch {
      return new Response('Forbidden', { status: 403 })
    }
  })

  // On Windows/Linux, clear default hidden menu so Chromium's built-in zoom accelerators don't hijack Ctrl+- / Ctrl+=
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null)
  }

  app.on('browser-window-created', (_, window) => {
    // Allow Ctrl+- / Ctrl+Shift+= to reach renderer & forward OS-level zoom shortcuts reliably
    optimizer.watchWindowShortcuts(window, { zoom: true })
    window.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt) return
      if (input.code === 'Minus' || input.code === 'NumpadSubtract') {
        event.preventDefault()
        window.webContents.send('ui:zoomShortcut', 'out')
      } else if (input.code === 'Equal' || input.code === 'NumpadAdd') {
        event.preventDefault()
        window.webContents.send('ui:zoomShortcut', 'in')
      } else if (input.code === 'Digit0' || input.code === 'Numpad0') {
        event.preventDefault()
        window.webContents.send('ui:zoomShortcut', 'reset')
      }
    })
  })

  registerIpcHandlers()
  createWindow()
  const initialSettings = loadSettings()
  activateVaultWatch(initialSettings.lastVaultPath)

  // Event-driven Edge position capture (zero background polling!): capture only when returning focus to PaperStudio or closing
  if (mainWindow) {
    let focusCaptureTimer: ReturnType<typeof setTimeout> | null = null
    mainWindow.on('focus', () => {
      if (!loadSettings().geminiEdgeBridge) return
      if (focusCaptureTimer) clearTimeout(focusCaptureTimer)
      focusCaptureTimer = setTimeout(() => {
        focusCaptureTimer = null
        void edgeBridgeManager.captureBoundsOnce()
      }, 300)
    })
    mainWindow.on('close', () => {
      if (focusCaptureTimer) clearTimeout(focusCaptureTimer)
      if (loadSettings().geminiEdgeBridge) {
        void edgeBridgeManager.captureBoundsOnce()
      }
    })
  }

  // Launch Python Sidecar asynchronously so window opens instantaneously
  sidecarManager.start().catch(() => {
    // Renderer will inspect health and offer one-click restart if needed
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('will-quit', () => {
  stopWatchingVault()
  sidecarManager.stop()
})

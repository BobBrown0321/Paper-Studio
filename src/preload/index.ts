// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Bob Brown

import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron'
import {
  AgyRunRequest,
  AgyStreamEvent,
  ApiReasoningEffort,
  AppSettings,
  BrowserIdentityId,
  ChatMessage,
  CitationFormat,
  CodexRunRequest,
  DataDirMode,
  CodexStreamEvent,
  EditedPdfLinePayload,
  CircuitProgress,
  CircuitRequest,
  ResourceDownloadEvent,
  SettingsExportOptions,
  PaperDetails,
  PaperWorkspacePreferences,
  NormRect,
  PaneId,
  PaperDataCategory,
  PdfAnnotation,
  WebAiTarget,
  WebViewBounds
} from '@shared/types'

const api = {
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
    onMaximizedChanged: (callback: (maximized: boolean) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, maximized: boolean) => callback(maximized)
      ipcRenderer.on('window:maximizedChanged', listener)
      return () => ipcRenderer.removeListener('window:maximizedChanged', listener)
    },
    close: () => ipcRenderer.invoke('window:close'),
    toggleAlwaysOnTop: () => ipcRenderer.invoke('window:toggleAlwaysOnTop')
  },
  wm: {
    requestSnapshot: () => ipcRenderer.invoke('wm:requestSnapshot'),
    detachPane: (paneId: PaneId) => ipcRenderer.invoke('wm:detachPane', paneId),
    dockPane: (paneId: PaneId) => ipcRenderer.invoke('wm:dockPane', paneId),
    dockAll: () => ipcRenderer.invoke('wm:dockAll'),
    getDetachedPanes: () => ipcRenderer.invoke('wm:getDetachedPanes'),
    broadcastState: (patch: Record<string, unknown>) => ipcRenderer.invoke('wm:broadcastState', patch),
    onDetachedChanged: (cb: (ids: PaneId[]) => void) => {
      const l = (_e: Electron.IpcRendererEvent, ids: PaneId[]) => cb(ids)
      ipcRenderer.on('wm:detachedChanged', l)
      return () => ipcRenderer.removeListener('wm:detachedChanged', l)
    },
    onStateSync: (cb: (patch: Record<string, unknown>) => void) => {
      const l = (_e: Electron.IpcRendererEvent, patch: Record<string, unknown>) => cb(patch)
      ipcRenderer.on('wm:stateSync', l)
      return () => ipcRenderer.removeListener('wm:stateSync', l)
    },
    onRequestSnapshot: (cb: () => void) => {
      const l = () => cb()
      ipcRenderer.on('wm:requestSnapshot', l)
      return () => ipcRenderer.removeListener('wm:requestSnapshot', l)
    }
  },
  ui: {
    onZoomShortcut: (cb: (action: 'in' | 'out' | 'reset') => void) => {
      const listener = (_e: Electron.IpcRendererEvent, action: 'in' | 'out' | 'reset') => cb(action)
      ipcRenderer.on('ui:zoomShortcut', listener)
      return () => ipcRenderer.removeListener('ui:zoomShortcut', listener)
    },
    setZoomFactor: (factor: number) => {
      const clamped = Math.max(0.75, Math.min(1.6, Number(factor) || 1))
      webFrame.setZoomFactor(clamped)
      return clamped
    },
    getZoomFactor: () => webFrame.getZoomFactor(),
    copyImageToClipboard: (dataUrl: string) => ipcRenderer.invoke('ui:copyImageToClipboard', dataUrl),
    clearCropClipboard: () => ipcRenderer.invoke('ui:clearCropClipboard')
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    save: (partial: Partial<AppSettings>) => ipcRenderer.invoke('settings:save', partial),
    exportConfig: (options: SettingsExportOptions) => ipcRenderer.invoke('settings:exportConfig', options),
    pickImportConfig: () => ipcRenderer.invoke('settings:pickImportConfig'),
    applyImportedConfig: (
      patch: Partial<AppSettings>,
      keepExistingSecrets?: boolean,
      trustChangedBaseUrls?: boolean
    ) => ipcRenderer.invoke('settings:applyImportedConfig', patch, keepExistingSecrets, trustChangedBaseUrls)
  },
  vault: {
    onChanged: (callback: (root: string) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, root: string) => callback(root)
      ipcRenderer.on('vault:changed', listener)
      return () => ipcRenderer.removeListener('vault:changed', listener)
    },
    pickFolder: () => ipcRenderer.invoke('vault:pickFolder'),
    scan: (vaultRoot: string) => ipcRenderer.invoke('vault:scan', vaultRoot),
    readPdfBytes: (filePath: string) => ipcRenderer.invoke('vault:readPdfBytes', filePath),
    openInExplorer: (filePath: string) => ipcRenderer.invoke('vault:openInExplorer', filePath),
    openPaperDataDir: (vaultRoot: string, pdfPath: string) =>
      ipcRenderer.invoke('vault:openPaperDataDir', vaultRoot, pdfPath),
    openWithDefault: (filePath: string) => ipcRenderer.invoke('vault:openWithDefault', filePath),
    createFolder: (parentDir: string, name: string) => ipcRenderer.invoke('vault:createFolder', parentDir, name),
    createMarkdown: (parentDir: string, title: string) => ipcRenderer.invoke('vault:createMarkdown', parentDir, title),
    rename: (oldPath: string, newName: string) => ipcRenderer.invoke('vault:rename', oldPath, newName),
    duplicate: (filePath: string) => ipcRenderer.invoke('vault:duplicate', filePath),
    move: (srcPath: string, defaultDir?: string) => ipcRenderer.invoke('vault:move', srcPath, defaultDir),
    moveToDir: (srcPath: string, destDir: string) => ipcRenderer.invoke('vault:moveToDir', srcPath, destDir),
    copyToDir: (srcPaths: string[], destDir: string) => ipcRenderer.invoke('vault:copyToDir', srcPaths, destDir),
    setClipboard: (paths: string[]) => ipcRenderer.invoke('vault:setClipboard', paths),
    pasteToDir: (destDir: string) => ipcRenderer.invoke('vault:pasteToDir', destDir),
    undo: () => ipcRenderer.invoke('vault:undo'),
    redo: () => ipcRenderer.invoke('vault:redo'),
    trash: (targetPath: string) => ipcRenderer.invoke('vault:trash', targetPath),
    inspectData: (vaultRoot: string) => ipcRenderer.invoke('vault:inspectData', vaultRoot),
    clearPaperData: (vaultRoot: string, paperStem: string, category: PaperDataCategory) =>
      ipcRenderer.invoke('vault:clearPaperData', vaultRoot, paperStem, category),
    clearAllDataByCategory: (vaultRoot: string, category: 'pdfTrans' | 'mdTrans' | 'assets') =>
      ipcRenderer.invoke('vault:clearAllDataByCategory', vaultRoot, category),
    copyText: (text: string) => ipcRenderer.invoke('vault:copyText', text),
    startDrag: (targetPath: string) => ipcRenderer.send('vault:startDrag', targetPath),
    getPathForFile: (file: File) => {
      try {
        return webUtils.getPathForFile(file)
      } catch {
        return ''
      }
    }
  },
  annotations: {
    get: (vaultRoot: string, pdfPath: string) => ipcRenderer.invoke('annotations:get', vaultRoot, pdfPath),
    save: (vaultRoot: string, pdfPath: string, list: PdfAnnotation[]) =>
      ipcRenderer.invoke('annotations:save', vaultRoot, pdfPath, list)
  },
  notes: {
    writeOnClose: (filePath: string, content: string) => ipcRenderer.sendSync('notes:writeOnClose', filePath, content),
    getForPdf: (vaultRoot: string, pdfPath: string) => ipcRenderer.invoke('notes:getForPdf', vaultRoot, pdfPath),
    read: (filePath: string) => ipcRenderer.invoke('notes:read', filePath),
    write: (filePath: string, content: string) => ipcRenderer.invoke('notes:write', filePath, content),
    appendToPaper: (vaultRoot: string, pdfPath: string, section: string) =>
      ipcRenderer.invoke('notes:appendToPaper', vaultRoot, pdfPath, section),
    createStandalone: (vaultRoot: string, title: string, body: string, sourcePdfPath?: string) =>
      ipcRenderer.invoke('notes:createStandalone', vaultRoot, title, body, sourcePdfPath),
    exportAuto: (vaultRoot: string, body: string, sourcePdfPath?: string) =>
      ipcRenderer.invoke('notes:exportAuto', vaultRoot, body, sourcePdfPath),
    suggestTitle: (vaultRoot: string, body: string, sourcePdfPath?: string) =>
      ipcRenderer.invoke('notes:suggestTitle', vaultRoot, body, sourcePdfPath),
    listForPaper: (vaultRoot: string, pdfPath?: string) =>
      ipcRenderer.invoke('notes:listForPaper', vaultRoot, pdfPath),
    saveAsset: (vaultRoot: string, base64: string, prefix?: string) =>
      ipcRenderer.invoke('notes:saveAsset', vaultRoot, base64, prefix)
  },
  sidecar: {
    health: () => ipcRenderer.invoke('sidecar:health'),
    start: () => ipcRenderer.invoke('sidecar:start'),
    onHealthChanged: (cb: (health: unknown) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, health: unknown) => cb(health)
      ipcRenderer.on('sidecar:healthChanged', listener)
      return () => ipcRenderer.removeListener('sidecar:healthChanged', listener)
    },
    pdfMeta: (pdfPath: string) => ipcRenderer.invoke('sidecar:pdfMeta', pdfPath),
    cropRegion: (payload: { pdfPath: string; page: number; rect: NormRect; vaultRoot?: string }) =>
      ipcRenderer.invoke('sidecar:cropRegion', payload),
    textBlocks: (pdfPath: string, page: number) => ipcRenderer.invoke('sidecar:textBlocks', pdfPath, page),
    editLines: (payload: { pdfPath: string; page: number; lines: EditedPdfLinePayload[]; vaultRoot?: string }) =>
      ipcRenderer.invoke('sidecar:editLines', payload),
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
    }) => ipcRenderer.invoke('sidecar:editText', payload),
    undoPdf: (pdfPath: string) => ipcRenderer.invoke('sidecar:undoPdf', pdfPath),
    redoPdf: (pdfPath: string) => ipcRenderer.invoke('sidecar:redoPdf', pdfPath),
    readPdfAnnotations: (pdfPath: string) => ipcRenderer.invoke('sidecar:readPdfAnnotations', pdfPath),
    writeAnnotationsToPdf: (payload: { pdfPath: string; annotations: PdfAnnotation[]; vaultRoot?: string }) =>
      ipcRenderer.invoke('sidecar:writeAnnotationsToPdf', payload),
    translateStart: (payload: {
      pdfPath: string
      vaultRoot: string
      mode: 'page' | 'full'
      page?: number
      engine?: 'pdf2zh' | 'llm-overlay' | 'codex-overlay' | 'agy-overlay'
      service?: string
    }) => ipcRenderer.invoke('sidecar:translateStart', payload),
    translateStatus: (jobId: string) => ipcRenderer.invoke('sidecar:translateStatus', jobId),
    translationJobs: (pdfPath: string, vaultRoot: string) =>
      ipcRenderer.invoke('sidecar:translationJobs', pdfPath, vaultRoot),
    translateCache: (pdfPath: string, vaultRoot: string) =>
      ipcRenderer.invoke('sidecar:translateCache', pdfPath, vaultRoot),
    translateMdStart: (pdfPath: string, vaultRoot: string) =>
      ipcRenderer.invoke('sidecar:translateMdStart', pdfPath, vaultRoot),
    translateMdLoad: (pdfPath: string, vaultRoot?: string) =>
      ipcRenderer.invoke('sidecar:translateMdLoad', pdfPath, vaultRoot),
    summaryStart: (pdfPath: string, vaultRoot: string) =>
      ipcRenderer.invoke('sidecar:summaryStart', pdfPath, vaultRoot),
    summaryLoad: (pdfPath: string, vaultRoot?: string) =>
      ipcRenderer.invoke('sidecar:summaryLoad', pdfPath, vaultRoot),
    extractText: (pdfPath: string) => ipcRenderer.invoke('sidecar:extractText', pdfPath),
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
    }) => ipcRenderer.invoke('sidecar:addTextBox', payload)
  },
  webview: {
    syncBounds: (target: WebAiTarget | null, bounds: WebViewBounds, visible: boolean) =>
      ipcRenderer.invoke('webview:syncBounds', target, bounds, visible),
    hideAll: () => ipcRenderer.invoke('webview:hideAll'),
    reload: (target: WebAiTarget) => ipcRenderer.invoke('webview:reload', target),
    goHome: (target: WebAiTarget) => ipcRenderer.invoke('webview:goHome', target),
    goBack: (target: WebAiTarget) => ipcRenderer.invoke('webview:goBack', target),
    openExternal: (target: WebAiTarget) => ipcRenderer.invoke('webview:openExternal', target),
    readClipboardMarkdown: () => ipcRenderer.invoke('webview:readClipboardMarkdown'),
    injectAsk: (target: WebAiTarget, prompt: string, imageBase64?: string, autoSend?: boolean) =>
      ipcRenderer.invoke('webview:injectAsk', target, prompt, imageBase64, autoSend),
    attachFile: (target: WebAiTarget, filePath: string) =>
      ipcRenderer.invoke('webview:attachFile', target, filePath),
    captureLastResponse: (target: WebAiTarget) => ipcRenderer.invoke('webview:captureLastResponse', target),
    clearCache: (target: WebAiTarget | 'all', includeCookies?: boolean) =>
      ipcRenderer.invoke('webview:clearCache', target, includeCookies),
    identityState: () => ipcRenderer.invoke('webview:identityState'),
    setIdentity: (target: WebAiTarget | 'all', identityId: BrowserIdentityId) =>
      ipcRenderer.invoke('webview:setIdentity', target, identityId)
  },
  edgeBridge: {
    openGemini: (appWindow?: boolean, focusIfOpen?: boolean) =>
      ipcRenderer.invoke('edgeBridge:openGemini', appWindow, focusIfOpen),
    tileSideBySide: (appWindow?: boolean) => ipcRenderer.invoke('edgeBridge:tileSideBySide', appWindow),
    dockOverPane: (rect: { x: number; y: number; width: number; height: number }, appWindow?: boolean) =>
      ipcRenderer.invoke('edgeBridge:dockOverPane', rect, appWindow),
    status: () => ipcRenderer.invoke('edgeBridge:status')
  },
  ai: {
    quickTranslate: (selectedText: string, paperTitle?: string) =>
      ipcRenderer.invoke('ai:quickTranslate', selectedText, paperTitle),
    chat: (
      history: ChatMessage[],
      paperTitle?: string,
      options?: { model?: string; reasoningEffort?: ApiReasoningEffort }
    ) => ipcRenderer.invoke('ai:chat', history, paperTitle, options),
    generateStructuredNote: (paperTitle: string, excerpts: string[]) =>
      ipcRenderer.invoke('ai:generateStructuredNote', paperTitle, excerpts),
    listModels: (
      provider?: 'deepseek' | 'gemini' | 'openai' | 'custom',
      overrideConfig?: { apiKey?: string; baseUrl?: string }
    ) => ipcRenderer.invoke('ai:listModels', provider, overrideConfig)
  },
  codex: {
    info: () => ipcRenderer.invoke('codex:info'),
    run: (req: CodexRunRequest) => ipcRenderer.invoke('codex:run', req),
    cancel: () => ipcRenderer.invoke('codex:cancel'),
    onEvent: (cb: (ev: CodexStreamEvent) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, ev: CodexStreamEvent) => cb(ev)
      ipcRenderer.on('codex:event', listener)
      return () => ipcRenderer.removeListener('codex:event', listener)
    }
  },
  agy: {
    info: (forceRefresh?: boolean) => ipcRenderer.invoke('agy:info', forceRefresh),
    run: (req: AgyRunRequest) => ipcRenderer.invoke('agy:run', req),
    cancel: () => ipcRenderer.invoke('agy:cancel'),
    onEvent: (cb: (ev: AgyStreamEvent) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, ev: AgyStreamEvent) => cb(ev)
      ipcRenderer.on('agy:event', listener)
      return () => ipcRenderer.removeListener('agy:event', listener)
    }
  },
  paperDetails: {
    keywords: (vault: string, pdf: string, input: string) => ipcRenderer.invoke('paperDetails:keywords', vault, pdf, input),
    load: (vaultPath: string, pdfPath: string) => ipcRenderer.invoke('paperDetails:load', vaultPath, pdfPath),
    save: (vaultPath: string, pdfPath: string, signature: string, details: PaperDetails) =>
      ipcRenderer.invoke('paperDetails:save', vaultPath, pdfPath, signature, details),
    lookupDoi: (doi: string) => ipcRenderer.invoke('paperDetails:lookupDoi', doi),
    formatCitation: (details: PaperDetails, format: CitationFormat) =>
      ipcRenderer.invoke('paperDetails:formatCitation', details, format),
    copyCitation: (details: PaperDetails, format: CitationFormat) =>
      ipcRenderer.invoke('paperDetails:copyCitation', details, format)
  },
  paperWorkspace: {
    load: (vaultPath: string, pdfPath: string) => ipcRenderer.invoke('paperWorkspace:load', vaultPath, pdfPath),
    save: (vaultPath: string, pdfPath: string, patch: PaperWorkspacePreferences) =>
      ipcRenderer.invoke('paperWorkspace:save', vaultPath, pdfPath, patch)
  },
  circuit: {
    cancel: () => ipcRenderer.invoke('circuit:cancel'),
    test: (image?: string) => ipcRenderer.invoke('circuit:test', image),
    convert: (req: CircuitRequest) => ipcRenderer.invoke('circuit:convert', req),
    status: () => ipcRenderer.invoke('circuit:status'),
    onProgress: (cb: (event: CircuitProgress) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, event: CircuitProgress) => cb(event)
      ipcRenderer.on('circuit:progress', listener)
      return () => ipcRenderer.removeListener('circuit:progress', listener)
    }
  },
  dataDir: {
    getInfo: () => ipcRenderer.invoke('dataDir:getInfo'),
    pickCustom: (migrateCurrent?: boolean) => ipcRenderer.invoke('dataDir:pickCustom', migrateCurrent),
    setMode: (mode: DataDirMode, migrateCurrent?: boolean) =>
      ipcRenderer.invoke('dataDir:setMode', mode, migrateCurrent),
    openFolder: () => ipcRenderer.invoke('dataDir:openFolder'),
    relaunch: () => ipcRenderer.invoke('dataDir:relaunch')
  },
  downloads: {
    onProgress: (cb: (ev: ResourceDownloadEvent) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, ev: ResourceDownloadEvent) => cb(ev)
      ipcRenderer.on('downloads:progress', listener)
      return () => ipcRenderer.removeListener('downloads:progress', listener)
    }
  }
}

contextBridge.exposeInMainWorld('paperApi', api)

export type PaperApi = typeof api

import { app, BrowserWindow, screen, shell } from 'electron'
import path from 'path'
import { is } from '@electron-toolkit/utils'
import { PaneId } from '@shared/types'
import { getWindowPlacement, trackWindowPlacement } from './windowPlacement'

const PANE_TITLES: Record<PaneId, string> = {
  pdf: 'PaperStudio — 原文 PDF',
  bilingual: 'PaperStudio — 中英对照 (pdf2zh)',
  'ai-notes': 'PaperStudio — AI 问答与笔记'
}

class WindowManager {
  private mainWin: BrowserWindow | null = null
  private appIconPath: string | undefined
  private detached = new Map<PaneId, BrowserWindow>()
  private onDetachedClosedCb: ((paneId: PaneId, remaining: PaneId[]) => void) | null = null

  public setMainWindow(win: BrowserWindow, iconPath?: string): void {
    this.mainWin = win
    this.appIconPath = iconPath
  }

  public onDetachedClosed(cb: (paneId: PaneId, remaining: PaneId[]) => void): void {
    this.onDetachedClosedCb = cb
  }

  public getMainWindow(): BrowserWindow | null {
    return this.mainWin
  }

  public getDetachedPaneIds(): PaneId[] {
    return Array.from(this.detached.keys())
  }

  public getAllWindows(): BrowserWindow[] {
    const list: BrowserWindow[] = []
    if (this.mainWin && !this.mainWin.isDestroyed()) list.push(this.mainWin)
    for (const w of this.detached.values()) {
      if (!w.isDestroyed()) list.push(w)
    }
    return list
  }

  public broadcastDetachedList(): void {
    const ids = this.getDetachedPaneIds()
    for (const w of this.getAllWindows()) {
      w.webContents.send('wm:detachedChanged', ids)
    }
  }

  public broadcastState(senderWebContentsId: number, patch: Record<string, unknown>): void {
    for (const w of this.getAllWindows()) {
      if (w.webContents.id !== senderWebContentsId) {
        w.webContents.send('wm:stateSync', patch)
      }
    }
  }

  public requestInitialSnapshot(targetWin: BrowserWindow): void {
    if (this.mainWin && !this.mainWin.isDestroyed() && targetWin.id !== this.mainWin.id) {
      this.mainWin.webContents.send('wm:requestSnapshot')
    }
  }

  public detachPane(paneId: PaneId): PaneId[] {
    const existing = this.detached.get(paneId)
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) existing.restore()
      existing.focus()
      return this.getDetachedPaneIds()
    }

    // Smart multi-monitor positioning: if user has a secondary monitor, open cleanly on it!
    let targetX: number | undefined
    let targetY: number | undefined
    const width = 940
    const height = 860

    try {
      const displays = screen.getAllDisplays()
      if (this.mainWin && !this.mainWin.isDestroyed()) {
        const mainBounds = this.mainWin.getBounds()
        const currentDisplay = screen.getDisplayMatching(mainBounds)
        const otherDisplay = displays.find((d) => d.id !== currentDisplay.id)
        if (otherDisplay) {
          const wa = otherDisplay.workArea
          targetX = Math.round(wa.x + (wa.width - width) / 2)
          targetY = Math.round(wa.y + (wa.height - height) / 2)
        } else {
          targetX = mainBounds.x + 80
          targetY = mainBounds.y + 50
        }
      }
    } catch {
      // fallback to OS default placement
    }

    const placement = getWindowPlacement(paneId, 520, 460)
    const win = new BrowserWindow({
      width,
      height,
      x: targetX,
      y: targetY,
      minWidth: 520,
      minHeight: 460,
      ...placement?.bounds,
      show: false,
      frame: false,
      backgroundColor: '#D9E6F2',
      title: PANE_TITLES[paneId],
      ...(this.appIconPath ? { icon: this.appIconPath } : {}),
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true
      }
    })

    if (process.platform === 'win32') {
      try {
        win.setAppDetails({
          appId: 'com.paperstudio.desktop',
          ...(this.appIconPath ? { appIconPath: this.appIconPath, appIconIndex: 0 } : {}),
          relaunchCommand: `"${process.execPath}" "${app.getAppPath()}"`,
          relaunchDisplayName: 'PaperStudio'
        })
      } catch {
        // ignore
      }
    }

    trackWindowPlacement(win, paneId)
    win.on('ready-to-show', () => {
      win.show()
      if (placement?.maximized) win.maximize()
      // Ask main window to push full current reading state to the newly opened detached window
      this.requestInitialSnapshot(win)
    })

    win.webContents.setWindowOpenHandler((details) => {
      try {
        const parsed = new URL(details.url)
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          shell.openExternal(parsed.href)
        }
      } catch {
        // ignore non-http(s) URLs
      }
      return { action: 'deny' }
    })

    win.on('closed', () => {
      this.detached.delete(paneId)
      const remaining = this.getDetachedPaneIds()
      this.onDetachedClosedCb?.(paneId, remaining)
      this.broadcastDetachedList()
    })

    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
      win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}?detached=${encodeURIComponent(paneId)}`)
    } else {
      win.loadFile(path.join(__dirname, '../renderer/index.html'), {
        query: { detached: paneId }
      })
    }

    this.detached.set(paneId, win)
    this.broadcastDetachedList()
    return this.getDetachedPaneIds()
  }

  public dockPane(paneId: PaneId): PaneId[] {
    const win = this.detached.get(paneId)
    if (win && !win.isDestroyed()) {
      win.close()
    } else {
      this.detached.delete(paneId)
      this.broadcastDetachedList()
    }
    return this.getDetachedPaneIds()
  }

  public dockAll(): PaneId[] {
    for (const [, win] of Array.from(this.detached.entries())) {
      if (!win.isDestroyed()) win.close()
    }
    this.detached.clear()
    this.broadcastDetachedList()
    return []
  }

  public toggleAlwaysOnTop(win: BrowserWindow): boolean {
    const next = !win.isAlwaysOnTop()
    win.setAlwaysOnTop(next)
    return next
  }

  public closeAllDetached(): void {
    for (const win of this.detached.values()) {
      if (!win.isDestroyed()) win.close()
    }
    this.detached.clear()
  }
}

export const windowManager = new WindowManager()

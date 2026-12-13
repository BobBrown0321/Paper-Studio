import { BrowserWindow, screen } from 'electron'
import type { WorkspaceWindow, WindowPlacement } from '@shared/types'
import { loadSettings, saveSettings } from './vault'

export function getWindowPlacement(
  key: WorkspaceWindow,
  minWidth: number,
  minHeight: number
): WindowPlacement | undefined {
  const saved = loadSettings().windowPlacements?.[key]
  const bounds = saved?.bounds
  if (!saved || !bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) return
  const area = screen.getDisplayMatching(bounds).workArea
  const width = Math.max(minWidth, Math.min(area.width, bounds.width))
  const height = Math.max(minHeight, Math.min(area.height, bounds.height))
  return {
    maximized: saved.maximized === true,
    bounds: {
      x: Math.max(area.x, Math.min(bounds.x, area.x + area.width - width)),
      y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - height)),
      width,
      height
    }
  }
}

export function trackWindowPlacement(win: BrowserWindow, key: WorkspaceWindow): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const save = () => {
    if (timer) clearTimeout(timer)
    timer = undefined
    if (win.isDestroyed() || win.isMinimized()) return
    const placement: WindowPlacement = { bounds: win.getNormalBounds(), maximized: win.isMaximized() }
    try {
      const current = loadSettings().windowPlacements ?? {}
      if (JSON.stringify(current[key]) !== JSON.stringify(placement)) {
        saveSettings({ windowPlacements: { ...current, [key]: placement } })
      }
    } catch {
      // A window can still close if its profile is temporarily unavailable.
    }
  }
  const schedule = () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(save, 180)
  }
  const maximizedChanged = () => {
    if (!win.webContents.isDestroyed()) win.webContents.send('window:maximizedChanged', win.isMaximized())
    schedule()
  }
  win.on('resize', schedule)
  win.on('move', schedule)
  win.on('maximize', maximizedChanged)
  win.on('unmaximize', maximizedChanged)
  win.on('close', save)
}

import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import type { DataDirInfo, DataDirMode } from '@shared/types'

interface DataDirPointer {
  mode: DataDirMode
  customPath?: string
}

let systemUserDataPath = ''
let portableUserDataPath = ''
let activeUserDataPath = ''
let activeMode: DataDirMode = 'system'
let pendingPath: string | undefined
let pendingMode: DataDirMode | undefined

function getExeDir(): string {
  return path.dirname(process.execPath)
}

function getExePointerFile(): string {
  return path.join(getExeDir(), 'data-path.json')
}

function getSystemPointerFile(): string {
  return path.join(systemUserDataPath, 'data-path.json')
}

function readPointerFile(filePath: string): DataDirPointer | null {
  try {
    if (!fs.existsSync(filePath)) return null
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Partial<DataDirPointer>
    if (raw.mode === 'portable' || raw.mode === 'system') {
      return { mode: raw.mode }
    }
    if (raw.mode === 'custom' && typeof raw.customPath === 'string' && raw.customPath.trim()) {
      return { mode: 'custom', customPath: path.resolve(raw.customPath.trim()) }
    }
  } catch {
    // ignore malformed pointer file
  }
  return null
}

function writePointer(pointer: DataDirPointer): void {
  const payload = JSON.stringify(pointer, null, 2)
  const exePtr = getExePointerFile()
  // Prefer writing pointer beside PaperStudio.exe so USB / portable installs carry their own pointer
  try {
    fs.writeFileSync(exePtr, payload, 'utf-8')
    return
  } catch {
    // fallback if exe dir is read-only (e.g. Program Files)
  }
  fs.mkdirSync(systemUserDataPath, { recursive: true })
  fs.writeFileSync(getSystemPointerFile(), payload, 'utf-8')
}

/**
 * MUST be called at module startup BEFORE app.whenReady() so Chromium initializes
 * Partitions, Local Storage, Cache, and Logs inside the selected data directory.
 */
export function bootstrapDataDirectory(): DataDirInfo {
  if (activeUserDataPath) return getDataDirInfo()

  // Keep the public build independent from any other installation on this computer.
  systemUserDataPath = path.join(app.getPath('appData'), 'PaperStudio-Public')
  fs.mkdirSync(systemUserDataPath, { recursive: true })
  app.setPath('userData', systemUserDataPath)
  app.setPath('sessionData', systemUserDataPath)
  const exeDir = getExeDir()
  portableUserDataPath = path.join(exeDir, 'user-data')

  const hasPortableMarker =
    fs.existsSync(portableUserDataPath) || fs.existsSync(path.join(exeDir, 'portable.flag'))

  const pointer = readPointerFile(getExePointerFile()) || (!hasPortableMarker ? readPointerFile(getSystemPointerFile()) : null)
  if (pointer?.mode === 'custom' && pointer.customPath) {
    activeMode = 'custom'
    activeUserDataPath = pointer.customPath
  } else if (pointer?.mode === 'portable') {
    activeMode = 'portable'
    activeUserDataPath = portableUserDataPath
  } else if (pointer?.mode === 'system') {
    activeMode = 'system'
    activeUserDataPath = systemUserDataPath
  } else if (hasPortableMarker) {
    activeMode = 'portable'
    activeUserDataPath = portableUserDataPath
  } else {
    activeMode = 'system'
    activeUserDataPath = systemUserDataPath
  }

  if (activeMode !== 'system') {
    try {
      fs.mkdirSync(activeUserDataPath, { recursive: true })
      app.setPath('userData', activeUserDataPath)
      app.setPath('sessionData', activeUserDataPath)
      app.setPath('logs', path.join(activeUserDataPath, 'logs'))
    } catch {
      // Fallback to system userData if target path is unreachable (e.g. disconnected drive)
      activeMode = 'system'
      activeUserDataPath = systemUserDataPath
    }
  }

  process.env.PAPERSTUDIO_DATA_DIR = activeUserDataPath
  process.env.PAPERSTUDIO_DATA_MODE = activeMode

  return getDataDirInfo()
}

export function getDataDirInfo(): DataDirInfo {
  const effectivePending = pendingPath && path.resolve(pendingPath) !== path.resolve(activeUserDataPath)
  return {
    activePath: activeUserDataPath || app.getPath('userData'),
    mode: activeMode,
    portablePath: portableUserDataPath || path.join(getExeDir(), 'user-data'),
    systemPath: systemUserDataPath || app.getPath('userData'),
    pendingPath: effectivePending ? pendingPath : undefined,
    pendingMode: effectivePending ? pendingMode : undefined,
    restartRequired: Boolean(effectivePending)
  }
}

function copySafeItem(src: string, dst: string): void {
  if (!fs.existsSync(src)) return
  try {
    const stat = fs.statSync(src)
    if (stat.isDirectory()) {
      fs.mkdirSync(dst, { recursive: true })
      for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
        // Skip Chromium lock/temp cache files that may be held open while running
        if (/^(LOCK|Singleton|Crashpad|GPUCache|Code Cache|Cache|Dawn)/i.test(entry.name)) continue
        copySafeItem(path.join(src, entry.name), path.join(dst, entry.name))
      }
    } else if (stat.isFile()) {
      fs.mkdirSync(path.dirname(dst), { recursive: true })
      fs.copyFileSync(src, dst)
    }
  } catch {
    // Ignore locked Chromium leveldb files during live migration
  }
}

export function setDataDirPreference(
  mode: DataDirMode,
  customPath?: string,
  migrateCurrent = true
): DataDirInfo {
  let targetPath: string
  if (mode === 'custom') {
    const cleaned = (customPath || '').trim()
    if (!cleaned) throw new Error('请选择有效的数据目录路径')
    targetPath = path.resolve(cleaned)
  } else if (mode === 'portable') {
    targetPath = portableUserDataPath
  } else {
    targetPath = systemUserDataPath
  }

  fs.mkdirSync(targetPath, { recursive: true })

  if (migrateCurrent && path.resolve(targetPath) !== path.resolve(activeUserDataPath)) {
    for (const name of ['paper-studio-settings.json', 'Partitions', 'Local Storage']) {
      copySafeItem(path.join(activeUserDataPath, name), path.join(targetPath, name))
    }
  }

  writePointer(mode === 'custom' ? { mode: 'custom', customPath: targetPath } : { mode })

  if (path.resolve(targetPath) !== path.resolve(activeUserDataPath)) {
    pendingPath = targetPath
    pendingMode = mode
  } else {
    pendingPath = undefined
    pendingMode = undefined
  }

  return getDataDirInfo()
}

export function relaunchForDataDir(): void {
  app.relaunch()
  app.exit(0)
}

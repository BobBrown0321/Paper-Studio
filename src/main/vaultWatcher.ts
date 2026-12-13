import fs from 'node:fs'
import path from 'node:path'
import { watch, type FSWatcher } from 'chokidar'

import { indexFolder, PaperIndex } from './paperIndex'

let paperIndex: PaperIndex | undefined
let watcher: FSWatcher | undefined
let timer: ReturnType<typeof setTimeout> | undefined
let currentRoot = ''

export function watchVault(vaultPath: string, notify: (root: string) => void): void {
  const root = vaultPath ? path.resolve(vaultPath) : ''
  if (root === currentRoot && watcher) return
  paperIndex?.stop()
  paperIndex = undefined
  currentRoot = root
  if (timer) clearTimeout(timer)
  timer = undefined
  if (watcher) void watcher.close()
  watcher = undefined
  try {
    if (!root || !fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) return
  } catch {
    return
  }

  const indexPath = indexFolder(root)
  // Chokidar normalizes Windows paths to forward slashes in its ignore callback.
  const isIndexOutput = (target: string) => {
    const file = path.resolve(target)
    return file === indexPath || file.startsWith(indexPath + path.sep)
  }
  paperIndex = new PaperIndex(root)
  const schedule = (event?: string, file?: string) => {
    if (currentRoot !== root || (file && isIndexOutput(file))) return
    const contentChange = file && (/\.md$/i.test(file) || /^(?:metadata|keywords)-[a-f0-9]{16}\.json$/i.test(path.basename(file)))
    if (contentChange) paperIndex?.schedule(file)
    else if (!file || event?.endsWith('Dir') || /\.pdf$/i.test(file)) paperIndex?.schedule()
    // Saving a draft doesn't change the tree. Avoid asking every window to rescan it.
    if (event === 'change' && contentChange) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      if (currentRoot === root) notify(vaultPath)
    }, 170)
  }
  watcher = watch(root, {
    ignoreInitial: true,
    followSymlinks: false,
    ignored: (target, stats) => {
      const relative = path.relative(root, target)
      if (!relative) return false
      if (isIndexOutput(target)) return true
      if (relative.split(path.sep).some((part) =>
        part.startsWith('.') || ['node_modules', '__pycache__'].includes(part)
      )) return true
      return Boolean(stats?.isFile() && !/\.(pdf|md|json|png|jpe?g|webp|gif|svg)$/i.test(target))
    }
  })
    .on('all', schedule)
    .on('ready', schedule)
    .on('error', () => schedule())
}

export function currentPaperTags(vault: string, pdf: string): string[] {
  return vault && currentRoot === path.resolve(vault) ? paperIndex?.tagsFor(pdf) || [] : []
}

export function stopWatchingVault(): void {
  watchVault('', () => {})
}

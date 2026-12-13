import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

const slash = (s: string) => s.replace(/\\/g, '/')
const key = (s: string) => process.platform === 'win32' ? slash(s).toLowerCase() : slash(s)
const registry = (root: string) => path.join(root, '.paperstudio', 'paper-folders.json')
type Bindings = Record<string, string>
type FolderRegistry = { owners: Bindings; conflicts: Record<string, string[]> }
const loaded = new Map<string, FolderRegistry>()

export function folderRegistry(root: string): FolderRegistry {
  const id = path.resolve(root)
  const hit = loaded.get(id)
  if (hit) return hit
  const file = registry(root)
  const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}
  const value = { owners: Object.assign(Object.create(null), state.owners),
    conflicts: Object.assign(Object.create(null), state.conflicts) }
  loaded.set(id, value)
  return value
}

// Bind a unique legacy directory once. Never give it to another PDF if its owner disappears.
export function registerPapers(root: string, pdfs: string[]) {
  const old = folderRegistry(root)
  const owners: Bindings = Object.assign(Object.create(null), old.owners)
  const conflicts: Record<string, string[]> = Object.assign(Object.create(null), old.conflicts)
  const groups = new Map<string, string[]>()
  for (const pdf of pdfs) {
    const stem = path.parse(pdf).name.toLowerCase()
    if (!groups.has(stem)) groups.set(stem, [])
    groups.get(stem)!.push(slash(pdf))
  }
  for (const [stem, paths] of groups) {
    if (owners[stem]) continue
    if (paths.length === 1 && !conflicts[stem]) owners[stem] = paths[0]
    else if (paths.length > 1) conflicts[stem] = paths.sort()
  }
  const next = { owners, conflicts }
  if (JSON.stringify(old) === JSON.stringify(next)) return
  const file = registry(root)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.' + randomUUID() + '.tmp'
  try {
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { flag: 'wx' })
    fs.renameSync(tmp, file)
    loaded.set(path.resolve(root), next)
  } finally { fs.rmSync(tmp, { force: true }) }
}

export function paperFolder(root: string, relative: string) {
  const rel = slash(relative)
  const stem = path.parse(rel).name
  const name = stem.toLowerCase()
  const { owners, conflicts } = folderRegistry(root)
  const owner = owners[name]
  const unique = owner ? key(owner) === key(rel) : !conflicts[name] && !rel.includes('/')
  if (unique && !/^(?:图片|索引|assets|\.|$)|--[a-f0-9]{16}$/i.test(name) && !/[. ]$/.test(stem)) return stem
  const id = createHash('sha256').update(key(rel)).digest('hex').slice(0, 16)
  return Array.from(stem).slice(0, 96).join('').replace(/^[.]+/, '_') + '--' + id
}

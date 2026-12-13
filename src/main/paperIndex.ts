import { folderRegistry, paperFolder, registerPapers } from './paperFolders'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16)
const slash = (s: string) => s.replace(/\\/g, '/')
const key = (s: string) => slash(s).toLowerCase()
const link = (s: string) => '../../' + s.split('/').map(encodeURIComponent).join('/')
const clean = (s: string) => s.replace(/!\[.*?\]\(.*?\)|!\[\[.*?\]\]/g, '').replace(/[*`#]/g, '').trim()
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
const vocabulary: [RegExp, string][] = [
  [/级联同步自举|cascaded synchronous bootstrap/i, '级联同步自举'],
  [/三电平|three[- ]level/i, '三电平变换器'],
  [/开关电容|switched[- ]capacitor/i, '开关电容'],
  [/栅极驱动|gate drive/i, '栅极驱动'],
  [/\bGaN\b|氮化镓/i, '氮化镓（GaN）'],
  [/电压均衡|voltage balancing/i, '电压均衡'],
  [/比例积分|proportional[- ]integral/i, '比例积分控制'],
  [/差分差值放大器|differential difference amplifier|\bDDA\d*/i, '差分差值放大器（DDA）'],
  [/type[- ]?III compensator|三型补偿/i, 'III 型补偿器'],
  [/fast reference[- ]tracking|快速参考跟踪/i, '快速参考跟踪'],
  [/reference[- ]tracking|参考跟踪/i, '参考跟踪'],
  [/fully balanced|全平衡/i, '全平衡结构'],
  [/buck converter|降压变换器/i, '降压变换器'],
  [/delay[- ]insensitive|延时不敏感/i, '延时不敏感控制'],
  [/\b\d+V[- /].*to[- ]?1V\b/i, '大变比降压'],
  [/\bDSD converter/i, 'DSD 变换器'],
  [/\bPWM\b|脉宽调制/i, '脉宽调制（PWM）'],
  [/\bCMOS\b/i, 'CMOS'],
  [/\b(?:amplifier|DDA\d*)\b|放大器/i, '模拟放大电路'],
  [/\bDDA\d*|差分差值放大器/i, '差分信号处理'],
  [/\bADC\b|模数转换/i, '模数转换'],
  [/\bPLL\b|锁相环/i, '锁相环'],
  [/\b(?:DC[-/ ]?DC|buck|boost)\b/i, '直流电源变换']
]

export function extractTags(title: string, headings: string, body: string): string[] {
  const primary = title.replace(/_/g, ' ').slice(0, 600)
  const tags: string[] = []
  const add = (word: string) => {
    const tag = word.trim()
    if (tag.length < 2 || tag.length > 36 || tags.length >= 5 ||
        tags.some(t => t.toLowerCase().includes(tag.toLowerCase()) || tag.toLowerCase().includes(t.toLowerCase()))) return
    tags.push(tag)
  }
  const keywords = /(?:关键词|关键字|key\s*words|index terms)\s*[—:：-]\s*([^\n。]+)/i.exec(body)?.[1]
  if (keywords) keywords.split(/[,;，；、]/).slice(0, 3).forEach(add)
  // Specific mechanisms in section headings take priority over generic title matches.
  for (const field of [primary + '\n' + headings.slice(0, 2000), body.slice(0, 5000)]) {
    for (const [pattern, term] of vocabulary) if (pattern.test(field)) add(term)
    if (tags.length === 5) return tags
  }
  if (tags.length >= 3) return tags
  const scores = new Map<string, number>()
  const stop = /^(?:a|an|of|in|on|or|to|the|with|using|for|and|from|by|based|new|versatile|controlled|application|applications|via|its|this|that|which|are|study|design|paper|proposed|abstract|摘要|引言|参考文献|结论|致谢|笔记\d*|本文|研究|采用|提出|一种|进行|以及|通过|方法|其中|可以|部分|解答|实现|分析|设计|应用|具有|基于|使用|不同|需要|一个|我们|这些|由于|因此|同时|如图|图\d+|\d+)$/i
  for (const [text, weight] of [[primary, 30], [headings.slice(0, 1600), 12], [body.slice(0, 4000), 1]] as const) {
    for (const { segment, isWordLike } of segmenter.segment(clean(text))) {
      if (!isWordLike || /^(?:DDA\d+|\d+(?:V|MHz|kHz)|阅读)$/i.test(segment) || stop.test(segment) || segment.length < 2 || /^[\d.]+$/.test(segment)) continue
      scores.set(segment, (scores.get(segment) || 0) + weight)
    }
  }
  for (const [term, score] of [...scores].sort((a, b) => b[1] - a[1])) {
    if (tags.length >= 3 && score < 8) break
    add(term)
  }
  return tags
}

interface Section { heading: string[]; line: number; text: string }
interface Source { path: string; kind: 'translation' | 'note'; sections: Section[]; sourcePdf?: string }

export function parseSections(raw: string): Section[] {
  const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/)
  const end = lines[0]?.trim() === '---' ? lines.findIndex((s, i) => i > 0 && /^(?:---|\.\.\.)\s*$/.test(s)) : -1
  const sections: Section[] = []
  const stack: string[] = []
  let section: Section = { heading: [], line: end + 2, text: '' }
  let fence = ''
  const push = () => {
    section.text = section.text.trim()
    if (section.heading.length || section.text) sections.push(section)
  }
  for (let i = end + 1; i < lines.length; i++) {
    const line = lines[i]
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
    if (mark) fence = fence ? (mark.startsWith(fence) ? '' : fence) : mark
    const m = !fence && /^ {0,3}(#{1,6})\s+(.+)$/.exec(line)
    if (m) {
      push()
      stack.length = m[1].length - 1
      stack.push(clean(m[2]))
      section = { heading: stack.filter(Boolean), line: i + 1, text: '' }
    } else section.text += line + '\n'
  }
  push()
  return sections
}

async function writeChanged(file: string, value: string) {
  try {
    if ((await fs.lstat(file)).isSymbolicLink()) throw new Error('索引文件不能为链接')
    if (await fs.readFile(file, 'utf8') === value) return
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }
  const tmp = file + '.' + randomUUID() + '.tmp'
  try {
    await fs.writeFile(tmp, value, { flag: 'wx' })
    await fs.rename(tmp, file)
  } finally {
    await fs.rm(tmp, { force: true })
  }
}

export function indexFolder(root: string): string {
  return path.join(root, (path.basename(path.resolve(root)) || 'vault') + '_data', '索引')
}

export class PaperIndex {
  private tags = new Map<string, string[]>()
  tagsFor(pdfPath: string): string[] {
    return this.tags.get(key(path.relative(this.root, pdfPath))) || []
  }

  private cache = new Map<string, { stamp: string; source: Source }>()
  private snapshot?: { papers: string[]; docs: Set<string>; metadata: Set<string> }
  private rendered = new Map<string, { row: string; catalog: string[]; tags: string[]; stamp: string; chunk?: string }>()
  private dirty = new Set<string>()
  private full = true
  private timer?: ReturnType<typeof setTimeout>
  private running = false
  private pending = false
  private stopped = false
  readonly root: string
  constructor(root: string) { this.root = root }

  stop() {
    this.stopped = true
    clearTimeout(this.timer)
  }

  schedule(file?: string) {
    if (this.stopped) return
    if (file) this.dirty.add(slash(path.relative(this.root, file)))
    else this.full = true
    clearTimeout(this.timer)
    this.timer = setTimeout(async () => {
      if (this.running) { this.pending = true; return }
      this.running = true
      try {
        do {
          this.pending = false
          const changes = this.full ? undefined : this.dirty
          this.dirty = new Set()
          this.full = false
          await this.build(changes)
        } while (this.pending && !this.stopped)
      } catch (error) {
        this.full = true
        console.warn('论文索引更新失败', error)
      } finally { this.running = false }
    }, 450)
  }

  async build(changes?: Set<string>) {
    const root = path.resolve(this.root)
    const index = indexFolder(root)
    const data = path.dirname(index)
    const dataName = path.basename(data)
    const incremental = changes && this.snapshot
    const papers = incremental?.papers || []
    const docs = new Set(incremental?.docs)
    const metadata = new Set(incremental?.metadata)
    const eligible = (rel: string) => {
      const parts = rel.split('/')
      const file = parts.at(-1)!
      if (!/\.md$/i.test(file) || /^(?:主笔记(?:-|\.|$)|summary-zh-)|-summary-zh\.md$/i.test(file)) return false
      if (parts.some(p => p.startsWith('.') || ['图片','assets','pages','电路图','node_modules','__pycache__'].includes(p))) return false
      if (parts[0] === dataName) return parts.length === 3 ? parts[1] !== '索引' : parts.length === 2 && /^笔记/.test(file)
      return /^(?:笔记|notes)$/i.test(parts[0]) || /^md-zh-|-md-zh\.md$/i.test(file)
    }
    const isRecord = (rel: string) => /^(?:metadata|keywords)-[a-f0-9]{16}\.json$/i.test(path.basename(rel))
    const walk = async (dir: string) => {
      for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        if (this.stopped) return
        if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
        const file = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          if (file !== index && !['node_modules', '__pycache__', '图片', 'assets', 'pages', '电路图'].includes(entry.name)) await walk(file)
        } else if (entry.isFile()) {
          const rel = slash(path.relative(root, file))
          if (isRecord(rel)) metadata.add(rel)
          if (/\.pdf$/i.test(rel) && !rel.startsWith(dataName + '/') && !/^(?:mono-|dual-)|-(?:mono|dual)\.pdf$/i.test(entry.name)) papers.push(rel)
          if (eligible(rel)) docs.add(rel)
        }
      }
    }
    if (incremental && changes) {
      for (const rel of changes) {
        if (!eligible(rel) && !isRecord(rel)) continue
        const collection = isRecord(rel) ? metadata : docs
        const stat = await fs.lstat(path.join(root, rel)).catch(err => {
          if (err.code !== 'ENOENT') throw err
          return null
        })
        if (stat?.isFile()) collection.add(rel)
        else collection.delete(rel)
      }
    } else {
      await walk(root)
      if (this.stopped) return
      registerPapers(root, papers)
    }
    if (this.stopped) return
    const ownersByFolder = new Map(papers.map(pdf => [key(paperFolder(root, pdf)), pdf]))
    const byPath = new Map(papers.map(pdf => [key(pdf), pdf]))
    const sources = new Map<string, Source[]>()
    const nextCache = new Map<string, { stamp: string; source: Source }>()
    const byStem = new Map<string, string[]>()
    for (const pdf of papers.sort()) {
      const stem = key(path.parse(pdf).name)
      byStem.set(stem, [...(byStem.get(stem) || []), pdf])
      sources.set(pdf, [])
    }
    for (const rel of Array.from(docs).sort()) {
      const file = path.join(root, rel)
      const parts = rel.split('/')
      const name = path.parse(rel).name
      const inData = parts[0] === dataName && parts.length >= 3
      const translation = /^md-zh-|-md-zh$/i.test(name)
      const folderOwner = inData ? ownersByFolder.get(key(parts[1])) : undefined
      if (inData && key(name) === key(folderOwner ? path.parse(folderOwner).name : parts[1])) continue
      if (inData && !folderOwner && !byStem.has(key(parts[1]))) continue
      if (translation && !inData && !byStem.has(key(name.replace(/^md-zh-|-md-zh$/gi, '')))) continue
      let item = this.cache.get(rel)
      if (!item || !incremental || changes?.has(rel)) {
        const st = await fs.lstat(file)
        if (!st.isFile()) continue
        const stamp = [st.size, st.mtimeMs, st.ctimeMs].join(':')
        const raw = await fs.readFile(file, 'utf8')
        const front = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(raw)?.[1] || ''
        if (/^pdf:\s*.*\.pdf/im.test(front) && /^tags:.*\bpaper\b.*\breading\b/im.test(front)) continue
        const sourcePdf = /^(?:source|pdf):\s*["']?(?:\[\[)?(.+?\.pdf)/im.exec(front)?.[1]
        item = { stamp, source: { path: rel, kind: translation ? 'translation' : 'note', sourcePdf, sections: parseSections(raw) } }
      }
      nextCache.set(rel, item)
      const { source } = item
      const ref = slash(source.sourcePdf || '')
      const stem = ref ? path.parse(ref).name : name.replace(/^md-zh-|-md-zh$/gi, '')
      const candidates = byStem.get(key(stem)) || []
      // Explicit links in old shared directories take precedence. Never guess their owner.
      const explicit = byPath.get(key(ref))
      const owner = ref ? explicit : inData ? folderOwner :
        translation && candidates.length === 1 ? candidates[0] : undefined
      if (owner && (!inData || folderOwner === owner || (explicit && key(parts[1]) === key(path.parse(owner).name)))) {
        sources.get(owner)!.push(source)
      } else if (!inData && !translation && !ref) sources.set('note:' + rel, [source])
    }
    this.cache = nextCache
    if (this.stopped) return
    for (const dir of [data, index, path.join(index, '分块')]) {
      await fs.mkdir(dir, { recursive: true })
      if ((await fs.lstat(dir)).isSymbolicLink()) throw new Error('索引目录不能为链接')
    }
    const catalog = ['# 论文与笔记索引', '', '点击标题打开原文件。仅有题名的条目，关键词供初筛。', '', '## 论文', '']
    const conflicts = Object.entries(folderRegistry(root).conflicts)
    if (conflicts.length) catalog.splice(4, 0, '## 同名资料需要核对', '',
      ...conflicts.map(([stem, paths]) => '- ' + stem + ' 旧目录保留，未归属内容不自动收录。候选文件为 ' + paths.join('、')), '')
    const nextRendered: typeof this.rendered = new Map()
    const paperTags = new Map<string, string[]>()
    const rows: string[] = []
    const keep = new Set<string>()
    const previous = new Set<string>()
    const manifest = path.join(index, 'papers.jsonl')
    const existing = incremental ? Array.from(this.rendered.values(), entry => entry.row).join('\n')
      : await fs.readFile(manifest, 'utf8').catch(() => '')
    for (const line of existing.split('\n')) {
      if (!line) continue
      try {
        const { id, chunkPath } = JSON.parse(line)
        if (/^[a-f0-9]{16}$/.test(id) && chunkPath === `分块/${id}.jsonl`) previous.add(id + '.jsonl')
      } catch { /* rebuild interrupted manifests */ }
    }
    let standalone = false
    for (const [owner, list] of sources) {
      if (this.stopped) return
      const id = hash(owner)
      const pdf = owner.startsWith('note:') ? null : owner
      if (!pdf && !standalone) { catalog.push('## 未关联论文的笔记', ''); standalone = true }
      list.sort((a,b) => Number(b.kind === 'translation') - Number(a.kind === 'translation'))
      const stem = path.parse(pdf || list[0].path).name
      const folder = pdf ? paperFolder(root, pdf) : ''
      const signatureId = pdf && hash(process.platform === 'win32' ? pdf.toLowerCase() : pdf)
      const record = [dataName, folder, 'metadata-' + signatureId + '.json'].join('/')
      const manual = [dataName, folder, 'keywords-' + signatureId + '.json'].join('/')
      const stamp = JSON.stringify(list.map(d => [d.path, this.cache.get(d.path)?.stamp]))
      const prev = this.rendered.get(owner)
      if (incremental && prev && prev.stamp === stamp && !changes?.has(record) && !changes?.has(manual)
          && !list.some(d => changes?.has(d.path))) {
        nextRendered.set(owner, prev)
        if (pdf) paperTags.set(key(pdf), prev.tags)
        if (prev.chunk) keep.add(prev.chunk)
        rows.push(prev.row)
        for (const line of prev.catalog) catalog.push(line)
        continue
      }
      const start = catalog.length
      const firstHeading = list.find(s => s.kind === 'translation')?.sections.find(s => s.heading.length)?.heading[0]
      let knownTitle = ''
      let knownKeywords = ''
      if (pdf) {
        if (metadata.has(record)) {
          try {
            const saved = JSON.parse(await fs.readFile(path.join(root, record), 'utf8'))
            const st = await fs.stat(path.join(root, pdf))
            if (saved.signature === `${st.size}:${st.mtimeMs}`) {
              if (typeof saved.details?.title === 'string') knownTitle = saved.details.title.trim()
              if (Array.isArray(saved.details?.keywords)) knownKeywords = saved.details.keywords.join('，')
            }
          } catch { /* stale or incomplete metadata can be regenerated by the paper details dialog */ }
        }
      }
      const title = firstHeading && !/^(摘要|引言|abstract|introduction|目录)$/i.test(firstHeading)
        ? firstHeading : knownTitle || stem.replace(/_/g, ' ')
      const headings = list.flatMap(s => s.sections.map(t => t.heading.at(-1) || '')).join('\n')
      const body = list.flatMap(s => s.sections.slice(0, 8).map(t => t.text.slice(0, 1500))).join('\n')
      let tags = extractTags(title + ' ' + stem, headings, knownKeywords ? body + '\n关键词：' + knownKeywords : body)
      let manualTags = false
      if (pdf && metadata.has(manual)) {
        try {
          const saved = JSON.parse(await fs.readFile(path.join(root, manual), 'utf8'))
          if (Array.isArray(saved) && saved.length >= 3 && saved.length <= 5 &&
              saved.every(t => typeof t === 'string' && t.trim() && t.length <= 36)) {
            tags = saved
            manualTags = true
          }
        } catch { /* use automatic tags until a valid manual entry is saved */ }
      }
      if (pdf) paperTags.set(key(pdf), tags)
      const basis = manualTags ? '手动关键词' : body.trim() || headings.trim() ? '正文与目录' : knownKeywords ? '书目关键词' : '题名初筛'
      catalog.push(`### [${title.replace(/[[\]]/g, '')}](${link(pdf || list[0].path)})`, '',
        `${tags.join(' · ') || '关键词待补充'}　（${basis}${tags.length < 3 ? '，材料不足' : ''}）`, '')
      const chunks: string[] = []
      const documents = list.map(source => {
        const kind = source.kind === 'translation' ? 'MD 译文' : '笔记'
        catalog.push(`- ${kind} [${path.basename(source.path)}](${link(source.path)})`)
        const outline = source.sections.map(({ heading, line, text }) => {
          if (heading.length) catalog.push(`${'  '.repeat(heading.length)}- ${heading.at(-1)}（L${line}）`)
          for (let offset = 0; offset < text.length; offset += 850) {
            const chunkId = hash(`${source.path}:${line}:${offset}`)
            chunks.push(JSON.stringify({ id: chunkId, paperId: id, pdf, title, tags, source: source.path,
              kind: source.kind, heading, line, offset, text: text.slice(offset, offset + 900) }))
            if (offset + 900 >= text.length) break
          }
          return { heading, line }
        })
        return { path: source.path, kind: source.kind, outline }
      })
      catalog.push('')
      const chunkPath = chunks.length ? `分块/${id}.jsonl` : null
      if (chunkPath) {
        keep.add(path.basename(chunkPath))
        await writeChanged(path.join(index, chunkPath), chunks.join('\n') + '\n')
      }
      const row = JSON.stringify({ id, pdf, title, tags, basis, needsKeywords: tags.length < 3,
        ragEligible: Boolean(pdf && chunks.length), documents, chunkPath, chunkCount: chunks.length })
      rows.push(row)
      nextRendered.set(owner, { row, catalog: catalog.slice(start), tags, stamp, chunk: chunkPath ? path.basename(chunkPath) : undefined })
    }
    if (this.stopped) return
    await writeChanged(manifest, rows.join('\n') + (rows.length ? '\n' : ''))
    await writeChanged(path.join(index, '目录.md'), catalog.join('\n'))
    this.tags = paperTags
    this.snapshot = { papers, docs, metadata }
    this.rendered = nextRendered
    for (const name of previous) {
      if (!keep.has(name)) await fs.rm(path.join(index, '分块', name), { force: true })
    }
  }
}

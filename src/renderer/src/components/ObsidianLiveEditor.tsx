import React, { useEffect, useLayoutEffect, useRef } from 'react'
import { EditorSelection, EditorState, Extension, Prec, Range, StateField } from '@codemirror/state'
import {
  Decoration,
  DecorationSet,
  EditorView,
  ViewPlugin,
  ViewUpdate,
  WidgetType,
  keymap,
  placeholder as cmPlaceholder
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, undo } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import katex from 'katex'
import { imageCaption, resolveVaultImageSrc, sanitizeRenderedHtml } from '../utils/markdown'

interface ObsidianLiveEditorProps {
  editorRef?: React.MutableRefObject<EditorView | null>
  noteKey: string
  value: string
  onChange: (next: string) => void
  onJumpToPdfPage: (page: number) => void
  onPasteImage?: (dataUrl: string, fileName?: string) => Promise<string | null>
  onToggleMode?: () => void
  placeholder?: string
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(reader.error || new Error('读取图片失败'))
    reader.readAsDataURL(blob)
  })
}

/* ============================================================================
   Selection helpers
   ============================================================================ */

function selectionIntersects(state: EditorState, from: number, to: number): boolean {
  for (const r of state.selection.ranges) {
    if (r.from <= to && r.to >= from) return true
  }
  return false
}

function insideEmbed(state: EditorState, from: number, to: number): boolean {
  return state.selection.ranges.some(r => r.from < to && r.to > from)
}

function selectionTouchesLines(state: EditorState, from: number, to: number): boolean {
  const startLine = state.doc.lineAt(from)
  const endLine = state.doc.lineAt(Math.max(from, to))
  for (const r of state.selection.ranges) {
    if (r.from <= endLine.to && r.to >= startLine.from) return true
  }
  return false
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/* ============================================================================
   Document-level block scanner (Frontmatter, Fenced Code, Block Math, Tables)
   ============================================================================ */

interface FencedCodeBlock {
  from: number
  to: number
  startLine: number
  endLine: number
  lang: string
  openLineFrom: number
  openLineTo: number
  closeLineFrom: number
  closeLineTo: number
  codeBody: string
}

interface MathBlock {
  from: number
  to: number
  startLine: number
  endLine: number
  expr: string
}

interface TableBlock {
  from: number
  to: number
  startLine: number
  endLine: number
  rawLines: string[]
}

interface FrontmatterBlock {
  from: number
  to: number
  startLine: number
  endLine: number
  lineCount: number
}

interface ParsedBlocks {
  frontmatter: FrontmatterBlock | null
  codeBlocks: FencedCodeBlock[]
  mathBlocks: MathBlock[]
  tables: TableBlock[]
}

const TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/

function isTableRow(line: string): boolean {
  const t = line.trim()
  return t.length > 0 && t.includes('|')
}

function scanDocumentBlocks(state: EditorState): ParsedBlocks {
  const doc = state.doc
  const totalLines = doc.lines
  let frontmatter: FrontmatterBlock | null = null
  const codeBlocks: FencedCodeBlock[] = []
  const mathBlocks: MathBlock[] = []
  const tables: TableBlock[] = []

  let lineNo = 1

  // 1. YAML Frontmatter strictly starting at line 1
  if (totalLines >= 3 && doc.line(1).text.trim() === '---') {
    for (let j = 2; j <= totalLines; j++) {
      const txt = doc.line(j).text.trim()
      if (txt === '---' || txt === '...') {
        frontmatter = {
          from: doc.line(1).from,
          to: doc.line(j).to,
          startLine: 1,
          endLine: j,
          lineCount: j - 2
        }
        lineNo = j + 1
        break
      }
    }
  }

  while (lineNo <= totalLines) {
    const line = doc.line(lineNo)
    const trimmed = line.text.trim()

    // 2. Fenced Code Block (``` or ~~~)
    const fenceMatch = /^(\s*)(`{3,}|~{3,})(.*)$/.exec(line.text)
    if (fenceMatch) {
      const fenceChar = fenceMatch[2][0]
      const fenceLen = fenceMatch[2].length
      const lang = fenceMatch[3].trim().split(/\s+/)[0] || ''
      const closeRe = new RegExp(`^\\s*${fenceChar === '`' ? '`' : '~'}{${fenceLen},}\\s*$`)
      let endNo = -1
      for (let j = lineNo + 1; j <= totalLines; j++) {
        if (closeRe.test(doc.line(j).text)) {
          endNo = j
          break
        }
      }
      if (endNo !== -1) {
        const endLine = doc.line(endNo)
        const bodyLines: string[] = []
        for (let k = lineNo + 1; k < endNo; k++) bodyLines.push(doc.line(k).text)
        codeBlocks.push({
          from: line.from,
          to: endLine.to,
          startLine: lineNo,
          endLine: endNo,
          lang,
          openLineFrom: line.from,
          openLineTo: line.to,
          closeLineFrom: endLine.from,
          closeLineTo: endLine.to,
          codeBody: bodyLines.join('\n')
        })
        lineNo = endNo + 1
        continue
      }
    }

    // 3. Block Math (single-line $$...$$ or multi-line $$\n...\n$$)
    if (trimmed.startsWith('$$')) {
      // Single-line $$ expr $$
      if (trimmed.length > 4 && trimmed.endsWith('$$')) {
        const expr = trimmed.slice(2, -2).trim()
        if (expr) {
          mathBlocks.push({
            from: line.from,
            to: line.to,
            startLine: lineNo,
            endLine: lineNo,
            expr
          })
          lineNo += 1
          continue
        }
      } else if (trimmed === '$$' || trimmed.startsWith('$$')) {
        let endNo = -1
        for (let j = lineNo + 1; j <= totalLines; j++) {
          if (doc.line(j).text.trim().endsWith('$$')) {
            endNo = j
            break
          }
        }
        if (endNo !== -1) {
          const endLine = doc.line(endNo)
          const rawSlice = doc.sliceString(line.from, endLine.to).trim()
          const expr = rawSlice.replace(/^\$\$/, '').replace(/\$\$$/, '').trim()
          mathBlocks.push({
            from: line.from,
            to: endLine.to,
            startLine: lineNo,
            endLine: endNo,
            expr
          })
          lineNo = endNo + 1
          continue
        }
      }
    }

    // 4. GFM Markdown Table (header row + separator row + optional body rows)
    if (
      lineNo + 1 <= totalLines &&
      isTableRow(line.text) &&
      TABLE_SEP_RE.test(doc.line(lineNo + 1).text)
    ) {
      let endNo = lineNo + 1
      while (endNo + 1 <= totalLines && isTableRow(doc.line(endNo + 1).text)) {
        endNo++
      }
      const rawLines: string[] = []
      for (let k = lineNo; k <= endNo; k++) rawLines.push(doc.line(k).text)
      tables.push({
        from: line.from,
        to: doc.line(endNo).to,
        startLine: lineNo,
        endLine: endNo,
        rawLines
      })
      lineNo = endNo + 1
      continue
    }

    lineNo++
  }

  return { frontmatter, codeBlocks, mathBlocks, tables }
}

/* ============================================================================
   Custom Widgets for Obsidian Live Preview
   ============================================================================ */

class FrontmatterPillWidget extends WidgetType {
  constructor(
    readonly lineCount: number,
    readonly targetPos: number
  ) {
    super()
  }
  eq(other: FrontmatterPillWidget): boolean {
    return this.lineCount === other.lineCount && this.targetPos === other.targetPos
  }
  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement('div')
    el.className = 'cm-lp-frontmatter-pill'
    el.textContent = `文档属性 (YAML · ${this.lineCount} 项) — 点击展开编辑`
    el.addEventListener('mousedown', (e) => {
      e.preventDefault()
      view.dispatch({ selection: { anchor: this.targetPos }, scrollIntoView: true })
      view.focus()
    })
    return el
  }
  ignoreEvent(): boolean {
    return true
  }
}

class BlockMathWidget extends WidgetType {
  constructor(
    readonly expr: string,
    readonly editPos: number,
    readonly isPreviewOnly = false
  ) {
    super()
  }
  eq(other: BlockMathWidget): boolean {
    return (
      this.expr === other.expr &&
      this.editPos === other.editPos &&
      this.isPreviewOnly === other.isPreviewOnly
    )
  }
  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div')
    wrap.className = this.isPreviewOnly ? 'cm-lp-math-block cm-lp-math-preview' : 'cm-lp-math-block'
    try {
      wrap.innerHTML = sanitizeRenderedHtml(
        katex.renderToString(this.expr || '\\text{ }', {
          displayMode: true,
          throwOnError: false
        })
      )
    } catch {
      wrap.textContent = `$$ ${this.expr} $$`
    }
    if (!this.isPreviewOnly) {
      wrap.title = '点击编辑公式源码'
      wrap.addEventListener('mousedown', (e) => {
        e.preventDefault()
        view.dispatch({ selection: { anchor: this.editPos }, scrollIntoView: true })
        view.focus()
      })
    }
    return wrap
  }
  ignoreEvent(): boolean {
    return true
  }
}

class InlineMathWidget extends WidgetType {
  constructor(
    readonly expr: string,
    readonly editPos: number
  ) {
    super()
  }
  eq(other: InlineMathWidget): boolean {
    return this.expr === other.expr && this.editPos === other.editPos
  }
  toDOM(view: EditorView): HTMLElement {
    const span = document.createElement('span')
    span.className = 'cm-lp-math-inline'
    try {
      span.innerHTML = sanitizeRenderedHtml(
        katex.renderToString(this.expr, {
          displayMode: false,
          throwOnError: false
        })
      )
    } catch {
      span.textContent = `$${this.expr}$`
    }
    span.title = '点击编辑公式'
    span.addEventListener('mousedown', (e) => {
      e.preventDefault()
      view.dispatch({ selection: { anchor: this.editPos }, scrollIntoView: true })
      view.focus()
    })
    return span
  }
  ignoreEvent(): boolean {
    return true
  }
}

function renderCellInline(raw: string): string {
  let out = escapeHtml(raw.trim())
  // Inline math inside table cells
  out = out.replace(/(?<!\$)\$(?!\s)([^\n$]+?)(?<!\s)\$(?!\$)/g, (_m, expr: string) => {
    try {
      const unescaped = expr
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
      return katex.renderToString(unescaped.trim(), { displayMode: false, throwOnError: false })
    } catch {
      return `$${expr}$`
    }
  })
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>')
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>')
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>')
  return sanitizeRenderedHtml(out)
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return trimmed.split('|')
}

class TableWidget extends WidgetType {
  constructor(
    readonly rawKey: string,
    readonly rawLines: string[],
    readonly editPos: number
  ) {
    super()
  }
  eq(other: TableWidget): boolean {
    return this.rawKey === other.rawKey && this.editPos === other.editPos
  }
  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div')
    wrap.className = 'cm-lp-table-wrap'
    wrap.title = '点击编辑表格源码'

    const headers = splitTableRow(this.rawLines[0] || '')
    const aligns = splitTableRow(this.rawLines[1] || '').map((cell) => {
      const c = cell.trim()
      if (c.startsWith(':') && c.endsWith(':')) return 'center'
      if (c.endsWith(':')) return 'right'
      return 'left'
    })

    const table = document.createElement('table')
    table.className = 'cm-lp-table'
    const thead = document.createElement('thead')
    const headTr = document.createElement('tr')
    headers.forEach((h, idx) => {
      const th = document.createElement('th')
      th.style.textAlign = aligns[idx] || 'left'
      th.innerHTML = renderCellInline(h)
      headTr.appendChild(th)
    })
    thead.appendChild(headTr)
    table.appendChild(thead)

    const tbody = document.createElement('tbody')
    for (let i = 2; i < this.rawLines.length; i++) {
      const cells = splitTableRow(this.rawLines[i])
      const tr = document.createElement('tr')
      for (let c = 0; c < Math.max(headers.length, cells.length); c++) {
        const td = document.createElement('td')
        td.style.textAlign = aligns[c] || 'left'
        td.innerHTML = renderCellInline(cells[c] || '')
        tr.appendChild(td)
      }
      tbody.appendChild(tr)
    }
    table.appendChild(tbody)
    wrap.appendChild(table)

    wrap.addEventListener('mousedown', (e) => {
      e.preventDefault()
      const cell = (e.target as HTMLElement).closest<HTMLTableCellElement>('td,th')
      let anchor = this.editPos
      if (cell) {
        const row = (cell.parentElement as HTMLTableRowElement).rowIndex
        const index = row ? row + 1 : 0
        const line = view.state.doc.line(view.state.doc.lineAt(this.editPos).number + index)
        const columns = [...line.text.matchAll(/[^|]+/g)]
        if (!columns[0]?.[0].trim()) columns.shift()
        const col = columns[cell.cellIndex]
        if (col) {
          const offset = col.index! + col[0].length - col[0].trimStart().length
          anchor = Math.min(line.to, labelHit(e, cell, line.from + offset))
        }
      }
      view.dispatch({ selection: { anchor }, scrollIntoView: true })
      view.focus()
    })
    return wrap
  }
  ignoreEvent(): boolean {
    return true
  }
}

class CodeFenceHeaderWidget extends WidgetType {
  constructor(
    readonly lang: string,
    readonly codeBody: string,
    readonly editPos: number
  ) {
    super()
  }
  eq(other: CodeFenceHeaderWidget): boolean {
    return this.lang === other.lang && this.codeBody === other.codeBody && this.editPos === other.editPos
  }
  toDOM(view: EditorView): HTMLElement {
    const bar = document.createElement('div')
    bar.className = 'cm-lp-code-header'

    const badge = document.createElement('span')
    badge.className = 'cm-lp-code-lang'
    badge.textContent = this.lang || 'code'
    bar.appendChild(badge)

    const copyBtn = document.createElement('button')
    copyBtn.type = 'button'
    copyBtn.className = 'cm-lp-code-copy'
    copyBtn.textContent = '复制'
    copyBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
      void navigator.clipboard?.writeText(this.codeBody).then(() => {
        copyBtn.textContent = '已复制'
        setTimeout(() => {
          copyBtn.textContent = '复制'
        }, 1200)
      })
    })
    bar.appendChild(copyBtn)

    bar.addEventListener('mousedown', (e) => {
      if ((e.target as HTMLElement).closest('button')) return
      e.preventDefault()
      view.dispatch({ selection: { anchor: this.editPos }, scrollIntoView: true })
      view.focus()
    })
    return bar
  }
  ignoreEvent(): boolean {
    return true
  }
}

class CodeFenceFooterWidget extends WidgetType {
  constructor(readonly editPos: number) {
    super()
  }
  eq(other: CodeFenceFooterWidget): boolean {
    return this.editPos === other.editPos
  }
  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement('div')
    el.className = 'cm-lp-code-footer'
    el.addEventListener('mousedown', (e) => {
      e.preventDefault()
      view.dispatch({ selection: { anchor: this.editPos }, scrollIntoView: true })
      view.focus()
    })
    return el
  }
  ignoreEvent(): boolean {
    return true
  }
}

class HorizontalRuleWidget extends WidgetType {
  constructor(readonly editPos: number) {
    super()
  }
  eq(other: HorizontalRuleWidget): boolean {
    return this.editPos === other.editPos
  }
  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('span')
    wrap.className = 'cm-lp-hr-wrap'
    const hr = document.createElement('span')
    hr.className = 'cm-lp-hr'
    wrap.appendChild(hr)
    wrap.addEventListener('mousedown', (e) => {
      e.preventDefault()
      view.dispatch({ selection: { anchor: this.editPos }, scrollIntoView: true })
      view.focus()
    })
    return wrap
  }
  ignoreEvent(): boolean {
    return true
  }
}

class BulletWidget extends WidgetType {
  eq(): boolean {
    return true
  }
  toDOM(): HTMLElement {
    const span = document.createElement('span')
    span.className = 'cm-lp-bullet'
    span.textContent = '• '
    return span
  }
}

class TaskCheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly markerFrom: number,
    readonly markerTo: number
  ) {
    super()
  }
  eq(other: TaskCheckboxWidget): boolean {
    return (
      this.checked === other.checked &&
      this.markerFrom === other.markerFrom &&
      this.markerTo === other.markerTo
    )
  }
  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.checked = this.checked
    box.className = 'cm-lp-checkbox'
    box.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
      view.dispatch({
        changes: {
          from: this.markerFrom,
          to: this.markerTo,
          insert: this.checked ? '[ ]' : '[x]'
        }
      })
    })
    return box
  }
  ignoreEvent(): boolean {
    return true
  }
}

class PdfLinkWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly page: number,
    readonly editPos: number,
    readonly onJump: (page: number) => void
  ) {
    super()
  }
  eq(other: PdfLinkWidget): boolean {
    return this.label === other.label && this.page === other.page && this.editPos === other.editPos
  }
  toDOM(view: EditorView): HTMLElement {
    const a = document.createElement('a')
    a.href = '#'
    a.className = 'cm-lp-pdf-link'
    a.textContent = this.label
    a.title = `点击跳转到原文第 ${this.page} 页（Alt+点击编辑链接）`
    a.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.altKey) {
        view.dispatch({ selection: { anchor: this.editPos }, scrollIntoView: true })
        view.focus()
        return
      }
      this.onJump(this.page)
    })
    return a
  }
  ignoreEvent(): boolean {
    return true
  }
}

function labelHit(e: MouseEvent, label: HTMLElement, start: number): number {
  const range = document.caretRangeFromPoint(e.clientX, e.clientY)
  if (!range || !label.contains(range.startContainer)) return start
  const prefix = document.createRange()
  prefix.selectNodeContents(label)
  prefix.setEnd(range.startContainer, range.startOffset)
  return start + prefix.toString().length
}

class WikiLinkWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly editPos: number
  ) {
    super()
  }
  eq(other: WikiLinkWidget): boolean {
    return this.text === other.text && this.editPos === other.editPos
  }
  toDOM(view: EditorView): HTMLElement {
    const span = document.createElement('span')
    span.className = 'cm-lp-wikilink'
    span.textContent = this.text
    span.title = '点击编辑双链'
    span.addEventListener('mousedown', (e) => {
      e.preventDefault()
      view.dispatch({ selection: { anchor: labelHit(e, span, this.editPos) }, scrollIntoView: true })
      view.focus()
    })
    return span
  }
  ignoreEvent(): boolean {
    return true
  }
}

class MarkdownLinkWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly url: string,
    readonly editPos: number
  ) {
    super()
  }
  eq(other: MarkdownLinkWidget): boolean {
    return this.label === other.label && this.url === other.url && this.editPos === other.editPos
  }
  toDOM(view: EditorView): HTMLElement {
    const span = document.createElement('span')
    span.className = 'cm-lp-md-link'
    span.textContent = this.label
    span.title = `${this.url}（点击编辑链接）`
    span.addEventListener('mousedown', (e) => {
      e.preventDefault()
      view.dispatch({ selection: { anchor: labelHit(e, span, this.editPos) }, scrollIntoView: true })
      view.focus()
    })
    return span
  }
  ignoreEvent(): boolean {
    return true
  }
}

class ImageEmbedWidget extends WidgetType {
  constructor(
    readonly alt: string,
    readonly rawSrc: string,
    readonly editPos: number,
    readonly original: string
  ) { super() }

  eq(other: ImageEmbedWidget): boolean {
    return this.original === other.original && this.editPos === other.editPos
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('span')
    wrap.className = 'cm-lp-img-wrap'
    wrap.title = '点击图片编辑源码，拖动右下角缩放'
    const { label, width } = imageCaption(this.alt)
    const img = document.createElement('img')
    img.src = resolveVaultImageSrc(this.rawSrc)
    img.alt = label || '图片'
    img.draggable = false
    img.className = 'cm-lp-img'
    if (width) img.width = width
    img.onload = () => view.requestMeasure()
    const handle = document.createElement('span')
    handle.className = 'cm-lp-img-handle'
    handle.title = '拖动调整宽度'
    wrap.append(img, handle)
    handle.onpointerdown = (event) => {
      if (event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      const start = img.getBoundingClientRect().width
      const maxWidth = view.contentDOM.clientWidth
      handle.setPointerCapture(event.pointerId)
      let next = Math.round(start)
      handle.onpointermove = (move) => {
        next = Math.round(Math.max(24, Math.min(maxWidth, start + move.clientX - event.clientX)))
        img.width = next
        handle.title = `${next} px`
      }
      handle.onlostpointercapture = () => {
        handle.onpointermove = handle.onlostpointercapture = null
        const from = this.editPos
        const to = from + this.original.length
        if (!handle.isConnected || view.state.sliceDoc(from, to) !== this.original) return
        const sized = label ? `${label}|${next}` : String(next)
        const insert = this.original.startsWith('![[')
          ? `![[${this.rawSrc}|${sized}]]`
          : `![${label}|${next}](${this.rawSrc})`
        view.dispatch({ changes: { from, to, insert }, userEvent: 'input.resize' })
        view.requestMeasure()
        view.focus()
      }
    }
    wrap.onmousedown = (event) => {
      event.preventDefault()
      if (event.target === handle) return
      view.dispatch({ selection: { anchor: this.editPos + 2 }, scrollIntoView: true })
      view.focus()
    }
    return wrap
  }
  ignoreEvent(): boolean { return true }
}

/* ============================================================================
   StateField: Multi-line Block Replacements (Frontmatter, $$ Math, Tables, Code)
   ============================================================================ */

interface BlockStateData {
  blocks: ParsedBlocks
  decorations: DecorationSet
  replacedLines: Set<number>
  codeLines: Set<number>
}

function buildBlockState(state: EditorState): BlockStateData {
  const blocks = scanDocumentBlocks(state)
  const decos: Range<Decoration>[] = []
  const replacedLines = new Set<number>()
  const codeLines = new Set<number>()

  // 1. YAML Frontmatter
  if (blocks.frontmatter) {
    const fm = blocks.frontmatter
    if (!selectionTouchesLines(state, fm.from, fm.to)) {
      decos.push(
        Decoration.replace({
          widget: new FrontmatterPillWidget(fm.lineCount, fm.from + 4),
          block: true
        }).range(fm.from, fm.to)
      )
      for (let ln = fm.startLine; ln <= fm.endLine; ln++) replacedLines.add(ln)
    } else {
      for (let ln = fm.startLine; ln <= fm.endLine; ln++) {
        const l = state.doc.line(ln)
        decos.push(Decoration.line({ class: 'cm-lp-frontmatter-line' }).range(l.from))
        codeLines.add(ln)
      }
    }
  }

  // 2. Block Math $$...$$
  for (const mb of blocks.mathBlocks) {
    const active = selectionTouchesLines(state, mb.from, mb.to)
    if (!active) {
      decos.push(
        Decoration.replace({
          widget: new BlockMathWidget(mb.expr, mb.from + 2, false),
          block: true
        }).range(mb.from, mb.to)
      )
      for (let ln = mb.startLine; ln <= mb.endLine; ln++) replacedLines.add(ln)
    } else {
      for (let ln = mb.startLine; ln <= mb.endLine; ln++) {
        const l = state.doc.line(ln)
        decos.push(Decoration.line({ class: 'cm-lp-math-source-line' }).range(l.from))
        codeLines.add(ln)
      }
      if (mb.expr) {
        decos.push(
          Decoration.widget({
            widget: new BlockMathWidget(mb.expr, mb.from + 2, true),
            block: true,
            side: 1
          }).range(mb.to)
        )
      }
    }
  }

  // 3. Fenced Code Blocks (show ``` when cursor is inside, collapse fences to sleek card header/footer when cursor leaves!)
  for (const cb of blocks.codeBlocks) {
    const active = selectionTouchesLines(state, cb.from, cb.to)
    if (active) {
      for (let ln = cb.startLine; ln <= cb.endLine; ln++) {
        codeLines.add(ln)
        const l = state.doc.line(ln)
        const classes = ['cm-lp-codeblock-line']
        if (ln === cb.startLine) classes.push('cm-lp-codeblock-start', 'cm-lp-codeblock-fence')
        if (ln === cb.endLine) classes.push('cm-lp-codeblock-end', 'cm-lp-codeblock-fence')
        decos.push(Decoration.line({ class: classes.join(' ') }).range(l.from))
      }
    } else {
      for (let ln = cb.startLine; ln <= cb.endLine; ln++) {
        codeLines.add(ln)
      }
      decos.push(
        Decoration.replace({
          widget: new CodeFenceHeaderWidget(cb.lang, cb.codeBody, cb.openLineFrom),
          block: true
        }).range(cb.openLineFrom, cb.openLineTo)
      )
      replacedLines.add(cb.startLine)

      for (let ln = cb.startLine + 1; ln < cb.endLine; ln++) {
        const l = state.doc.line(ln)
        decos.push(Decoration.line({ class: 'cm-lp-codeblock-line cm-lp-codeblock-body' }).range(l.from))
      }

      decos.push(
        Decoration.replace({
          widget: new CodeFenceFooterWidget(cb.closeLineFrom),
          block: true
        }).range(cb.closeLineFrom, cb.closeLineTo)
      )
      replacedLines.add(cb.endLine)
    }
  }

  // 4. GFM Markdown Tables
  for (const tb of blocks.tables) {
    const active = selectionTouchesLines(state, tb.from, tb.to)
    if (!active) {
      decos.push(
        Decoration.replace({
          widget: new TableWidget(tb.rawLines.join('\n'), tb.rawLines, tb.from),
          block: true
        }).range(tb.from, tb.to)
      )
      for (let ln = tb.startLine; ln <= tb.endLine; ln++) replacedLines.add(ln)
    } else {
      for (let ln = tb.startLine; ln <= tb.endLine; ln++) {
        const l = state.doc.line(ln)
        decos.push(Decoration.line({ class: 'cm-lp-table-source-line' }).range(l.from))
      }
    }
  }

  return {
    blocks,
    decorations: Decoration.set(decos, true),
    replacedLines,
    codeLines
  }
}

const blockLivePreviewField = StateField.define<BlockStateData>({
  create(state) {
    return buildBlockState(state)
  },
  update(value, tr) {
    if (tr.docChanged || tr.selection) {
      return buildBlockState(tr.state)
    }
    return value
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.decorations)
})

/* ============================================================================
   ViewPlugin: Single-Line & Inline Obsidian Live Preview
   ============================================================================ */

const HEADING_RE = /^(#{1,6})(\s+)(.*)$/
const HR_RE = /^\s*(?:---+|\*\*\*+|___+)\s*$/
const BLOCKQUOTE_RE = /^(\s*(?:>\s?)+)/
const TASK_LIST_RE = /^(\s*(?:[-*+]|\d+\.)\s+)(\[([ xX])\])(\s+)/
const BULLET_LIST_RE = /^(\s*)([-*+])(\s+)/

function createInlineLivePreviewPlugin(onJumpToPdfPage: (page: number) => void): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet

      constructor(view: EditorView) {
        this.decorations = this.build(view)
      }

      update(update: ViewUpdate): void {
        if (update.docChanged || update.selectionSet || update.viewportChanged) {
          this.decorations = this.build(update.view)
        }
      }

      build(view: EditorView): DecorationSet {
        const state = view.state
        const blockData = state.field(blockLivePreviewField)
        const decos: Range<Decoration>[] = []

        const visitedLines = new Set<number>()

        for (const { from, to } of view.visibleRanges) {
          let lineNo = state.doc.lineAt(from).number
          const endLineNo = state.doc.lineAt(to).number

          for (; lineNo <= endLineNo; lineNo++) {
            if (visitedLines.has(lineNo)) continue
            visitedLines.add(lineNo)

            if (blockData.replacedLines.has(lineNo) || blockData.codeLines.has(lineNo)) {
              continue
            }

            const line = state.doc.line(lineNo)
            const text = line.text
            const lineActive = selectionTouchesLines(state, line.from, line.to)

            // Track occupied inline replace ranges on this line so replacements NEVER overlap
            const occupied: Array<[number, number]> = []
            const canOccupy = (s: number, e: number): boolean => {
              if (e <= s) return false
              return !occupied.some(([a, b]) => s < b && e > a)
            }
            const reserve = (s: number, e: number): void => {
              occupied.push([s, e])
            }

            // A. Horizontal Rule (--- / *** / ___)
            if (HR_RE.test(text) && !lineActive) {
              decos.push(
                Decoration.replace({
                  widget: new HorizontalRuleWidget(line.from)
                }).range(line.from, line.to)
              )
              continue
            }

            // B. Headings (# .. ######)
            const headingMatch = HEADING_RE.exec(text)
            if (headingMatch) {
              const level = headingMatch[1].length
              const markerLen = headingMatch[1].length + headingMatch[2].length
              decos.push(Decoration.line({ class: `cm-lp-h cm-lp-h${level}` }).range(line.from))
              const mFrom = line.from
              const mTo = line.from + markerLen
              if (!lineActive) {
                decos.push(Decoration.replace({}).range(mFrom, mTo))
                reserve(mFrom, mTo)
              } else {
                decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(mFrom, mTo))
              }
            }

            // C. Blockquote (> ...)
            const bqMatch = BLOCKQUOTE_RE.exec(text)
            if (bqMatch) {
              decos.push(Decoration.line({ class: 'cm-lp-blockquote' }).range(line.from))
              const mFrom = line.from
              const mTo = line.from + bqMatch[1].length
              if (!lineActive && canOccupy(mFrom, mTo)) {
                decos.push(Decoration.replace({}).range(mFrom, mTo))
                reserve(mFrom, mTo)
              } else {
                decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(mFrom, mTo))
              }
            }

            // D. Task List (- [ ] / - [x]) or Bullet List (- / * / +)
            const taskMatch = TASK_LIST_RE.exec(text)
            if (taskMatch) {
              const prefixLen = taskMatch[1].length
              const boxFrom = line.from + prefixLen
              const boxTo = boxFrom + taskMatch[2].length
              const checked = taskMatch[3].toLowerCase() === 'x'
              if (checked) {
                decos.push(Decoration.line({ class: 'cm-lp-task-done' }).range(line.from))
              }
              const markerFullFrom = line.from + (text.match(/^\s*/)?.[0].length || 0)
              if (!selectionIntersects(state, markerFullFrom, boxTo) && canOccupy(markerFullFrom, boxTo)) {
                decos.push(
                  Decoration.replace({
                    widget: new TaskCheckboxWidget(checked, boxFrom, boxTo)
                  }).range(markerFullFrom, boxTo)
                )
                reserve(markerFullFrom, boxTo)
              }
            } else {
              const bulletMatch = BULLET_LIST_RE.exec(text)
              if (bulletMatch) {
                const bFrom = line.from + bulletMatch[1].length
                const bTo = bFrom + bulletMatch[2].length + bulletMatch[3].length
                if (!selectionIntersects(state, bFrom, bTo) && canOccupy(bFrom, bTo)) {
                  decos.push(
                    Decoration.replace({
                      widget: new BulletWidget()
                    }).range(bFrom, bTo)
                  )
                  reserve(bFrom, bTo)
                }
              }
            }

            // E. Inline Code (`code`) — scanned FIRST so bold/math inside code are untouched!
            const codeRe = /(`+)([^`\n]+?)\1/g
            let cm: RegExpExecArray | null
            while ((cm = codeRe.exec(text)) !== null) {
              const fullFrom = line.from + cm.index
              const fullTo = fullFrom + cm[0].length
              const ticks = cm[1].length
              if (!canOccupy(fullFrom, fullTo)) continue
              reserve(fullFrom, fullTo)

              if (selectionIntersects(state, fullFrom, fullTo)) {
                decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(fullFrom, fullFrom + ticks))
                decos.push(
                  Decoration.mark({ class: 'cm-lp-inline-code' }).range(fullFrom + ticks, fullTo - ticks)
                )
                decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(fullTo - ticks, fullTo))
              } else {
                decos.push(Decoration.replace({}).range(fullFrom, fullFrom + ticks))
                decos.push(
                  Decoration.mark({ class: 'cm-lp-inline-code' }).range(fullFrom + ticks, fullTo - ticks)
                )
                decos.push(Decoration.replace({}).range(fullTo - ticks, fullTo))
              }
            }

            // F. Inline Math ($...$)
            const inlineMathRe = /(?<!\$)\$(?!\s)([^\n$]+?)(?<!\s)\$(?!\$)/g
            let mm: RegExpExecArray | null
            while ((mm = inlineMathRe.exec(text)) !== null) {
              const fullFrom = line.from + mm.index
              const fullTo = fullFrom + mm[0].length
              if (!canOccupy(fullFrom, fullTo)) continue
              reserve(fullFrom, fullTo)

              if (selectionIntersects(state, fullFrom, fullTo)) {
                decos.push(Decoration.mark({ class: 'cm-lp-math-source' }).range(fullFrom, fullTo))
              } else {
                decos.push(
                  Decoration.replace({
                    widget: new InlineMathWidget(mm[1].trim(), fullFrom + 1)
                  }).range(fullFrom, fullTo)
                )
              }
            }

            // F2. Images: Obsidian ![[img.png]] / ![[path/img.png|alt]] & Markdown ![alt](src)
            const obsidianImgRe = /!\[\[([^\]|]+\.(?:png|jpe?g|gif|webp|bmp|avif))(?:\|([^\]]*))?\]\]/gi
            let oim: RegExpExecArray | null
            while ((oim = obsidianImgRe.exec(text)) !== null) {
              const fullFrom = line.from + oim.index
              const fullTo = fullFrom + oim[0].length
              if (!canOccupy(fullFrom, fullTo)) continue
              reserve(fullFrom, fullTo)
              if (insideEmbed(state, fullFrom, fullTo)) {
                decos.push(Decoration.mark({ class: 'cm-lp-md-link-editing' }).range(fullFrom, fullTo))
              } else {
                decos.push(
                  Decoration.replace({
                    widget: new ImageEmbedWidget((oim[2] || '').trim(), oim[1].trim(), fullFrom, oim[0])
                  }).range(fullFrom, fullTo)
                )
              }
            }

            const mdImgRe = /!\[([^\]]*)\]\(([^)\n]+)\)/g
            let mim: RegExpExecArray | null
            while ((mim = mdImgRe.exec(text)) !== null) {
              const fullFrom = line.from + mim.index
              const fullTo = fullFrom + mim[0].length
              if (!canOccupy(fullFrom, fullTo)) continue
              reserve(fullFrom, fullTo)
              if (insideEmbed(state, fullFrom, fullTo)) {
                decos.push(Decoration.mark({ class: 'cm-lp-md-link-editing' }).range(fullFrom, fullTo))
              } else {
                decos.push(
                  Decoration.replace({
                    widget: new ImageEmbedWidget(mim[1].trim(), mim[2].trim(), fullFrom, mim[0])
                  }).range(fullFrom, fullTo)
                )
              }
            }

            // G. Obsidian PDF Page Links [[file.pdf#page=N]] and Wikilinks [[...]]
            const wikiRe = /\[\[([^\]]+)\]\]/g
            let wm: RegExpExecArray | null
            while ((wm = wikiRe.exec(text)) !== null) {
              const fullFrom = line.from + wm.index
              const fullTo = fullFrom + wm[0].length
              if (!canOccupy(fullFrom, fullTo)) continue
              reserve(fullFrom, fullTo)

              if (selectionIntersects(state, fullFrom, fullTo)) {
                decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(fullFrom, fullFrom + 2))
                decos.push(Decoration.mark({ class: 'cm-lp-wikilink-editing' }).range(fullFrom + 2, fullTo - 2))
                decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(fullTo - 2, fullTo))
              } else {
                const pdfMatch = /^([^#]+\.pdf)#page=(\d+)$/i.exec(wm[1])
                if (pdfMatch) {
                  const page = Number(pdfMatch[2])
                  decos.push(
                    Decoration.replace({
                      widget: new PdfLinkWidget(
                        `📄 ${pdfMatch[1]} · 第 ${page} 页`,
                        page,
                        fullFrom + 2,
                        onJumpToPdfPage
                      )
                    }).range(fullFrom, fullTo)
                  )
                } else {
                  decos.push(
                    Decoration.replace({
                      widget: new WikiLinkWidget(wm[1], fullFrom + 2)
                    }).range(fullFrom, fullTo)
                  )
                }
              }
            }

            // H. Markdown links: [label](paper://page/N) or [label](https://...)
            const mdLinkRe = /(?<!!)\[([^\]]+)\]\(([^)\s]+)\)/g
            let lm: RegExpExecArray | null
            while ((lm = mdLinkRe.exec(text)) !== null) {
              const fullFrom = line.from + lm.index
              const fullTo = fullFrom + lm[0].length
              if (!canOccupy(fullFrom, fullTo)) continue
              reserve(fullFrom, fullTo)

              if (selectionIntersects(state, fullFrom, fullTo)) {
                decos.push(Decoration.mark({ class: 'cm-lp-md-link-editing' }).range(fullFrom, fullTo))
              } else {
                const paperMatch = /^paper:\/\/page\/(\d+)$/i.exec(lm[2])
                if (paperMatch) {
                  decos.push(
                    Decoration.replace({
                      widget: new PdfLinkWidget(lm[1], Number(paperMatch[1]), fullFrom + 1, onJumpToPdfPage)
                    }).range(fullFrom, fullTo)
                  )
                } else {
                  decos.push(
                    Decoration.replace({
                      widget: new MarkdownLinkWidget(lm[1], lm[2], fullFrom + 1)
                    }).range(fullFrom, fullTo)
                  )
                }
              }
            }

            // Keep nested math/code/widgets intact. Only emphasis delimiters must be free.
            let emphasisText = text
            for (const [start, end] of occupied) {
              emphasisText = emphasisText.slice(0, start - line.from) + 'x'.repeat(end - start) + emphasisText.slice(end - line.from)
            }

            // I. Bold + Italic (***text***)
            const boldItalicRe = /(\*\*\*|___)(?=\S)(.+?)(?<=\S)\1/g
            let bim: RegExpExecArray | null
            while ((bim = boldItalicRe.exec(emphasisText)) !== null) {
              const fullFrom = line.from + bim.index
              const fullTo = fullFrom + bim[0].length
              if (!canOccupy(fullFrom, fullFrom + 3) || !canOccupy(fullTo - 3, fullTo)) continue
              reserve(fullFrom, fullTo)
              if (selectionIntersects(state, fullFrom, fullTo)) {
                decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(fullFrom, fullFrom + 3))
                decos.push(Decoration.mark({ class: 'cm-lp-bold-italic' }).range(fullFrom + 3, fullTo - 3))
                decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(fullTo - 3, fullTo))
              } else {
                decos.push(Decoration.replace({}).range(fullFrom, fullFrom + 3))
                decos.push(Decoration.mark({ class: 'cm-lp-bold-italic' }).range(fullFrom + 3, fullTo - 3))
                decos.push(Decoration.replace({}).range(fullTo - 3, fullTo))
              }
            }

            // J. Bold (**text** or __text__)
            const boldRe = /(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g
            let bm: RegExpExecArray | null
            while ((bm = boldRe.exec(emphasisText)) !== null) {
              const fullFrom = line.from + bm.index
              const fullTo = fullFrom + bm[0].length
              if (!canOccupy(fullFrom, fullFrom + 2) || !canOccupy(fullTo - 2, fullTo)) continue
              reserve(fullFrom, fullTo)
              if (selectionIntersects(state, fullFrom, fullTo)) {
                decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(fullFrom, fullFrom + 2))
                decos.push(Decoration.mark({ class: 'cm-lp-bold' }).range(fullFrom + 2, fullTo - 2))
                decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(fullTo - 2, fullTo))
              } else {
                decos.push(Decoration.replace({}).range(fullFrom, fullFrom + 2))
                decos.push(Decoration.mark({ class: 'cm-lp-bold' }).range(fullFrom + 2, fullTo - 2))
                decos.push(Decoration.replace({}).range(fullTo - 2, fullTo))
              }
            }

            // K. Italic (*text*)
            const italicRe = /(?<!\*)\*(?!\s|\*)([^*\n]+?)(?<!\s)\*(?!\*)/g
            let im: RegExpExecArray | null
            while ((im = italicRe.exec(text)) !== null) {
              const fullFrom = line.from + im.index
              const fullTo = fullFrom + im[0].length
              if (!canOccupy(fullFrom, fullTo)) continue
              reserve(fullFrom, fullTo)
              if (selectionIntersects(state, fullFrom, fullTo)) {
                decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(fullFrom, fullFrom + 1))
                decos.push(Decoration.mark({ class: 'cm-lp-italic' }).range(fullFrom + 1, fullTo - 1))
                decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(fullTo - 1, fullTo))
              } else {
                decos.push(Decoration.replace({}).range(fullFrom, fullFrom + 1))
                decos.push(Decoration.mark({ class: 'cm-lp-italic' }).range(fullFrom + 1, fullTo - 1))
                decos.push(Decoration.replace({}).range(fullTo - 1, fullTo))
              }
            }

            // L. Strikethrough (~~text~~)
            const strikeRe = /~~(?=\S)(.+?)(?<=\S)~~/g
            let sm: RegExpExecArray | null
            while ((sm = strikeRe.exec(text)) !== null) {
              const fullFrom = line.from + sm.index
              const fullTo = fullFrom + sm[0].length
              if (!canOccupy(fullFrom, fullTo)) continue
              reserve(fullFrom, fullTo)
              if (selectionIntersects(state, fullFrom, fullTo)) {
                decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(fullFrom, fullFrom + 2))
                decos.push(Decoration.mark({ class: 'cm-lp-strike' }).range(fullFrom + 2, fullTo - 2))
                decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(fullTo - 2, fullTo))
              } else {
                decos.push(Decoration.replace({}).range(fullFrom, fullFrom + 2))
                decos.push(Decoration.mark({ class: 'cm-lp-strike' }).range(fullFrom + 2, fullTo - 2))
                decos.push(Decoration.replace({}).range(fullTo - 2, fullTo))
              }
            }

            // M. Highlight (==text==, Obsidian syntax!)
            const markRe = /==(?=\S)(.+?)(?<=\S)==/g
            let hlm: RegExpExecArray | null
            while ((hlm = markRe.exec(text)) !== null) {
              const fullFrom = line.from + hlm.index
              const fullTo = fullFrom + hlm[0].length
              if (!canOccupy(fullFrom, fullTo)) continue
              reserve(fullFrom, fullTo)
              if (selectionIntersects(state, fullFrom, fullTo)) {
                decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(fullFrom, fullFrom + 2))
                decos.push(Decoration.mark({ class: 'cm-lp-highlight' }).range(fullFrom + 2, fullTo - 2))
                decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(fullTo - 2, fullTo))
              } else {
                decos.push(Decoration.replace({}).range(fullFrom, fullFrom + 2))
                decos.push(Decoration.mark({ class: 'cm-lp-highlight' }).range(fullFrom + 2, fullTo - 2))
                decos.push(Decoration.replace({}).range(fullTo - 2, fullTo))
              }
            }
          }
        }

        return Decoration.set(decos, true)
      }
    },
    {
      decorations: (v) => v.decorations
    }
  )
}

/* ============================================================================
   Subtle Syntax Highlighting & Obsidian Theme
   ============================================================================ */

const obsidianHighlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--accent)' },
  { tag: tags.comment, color: 'var(--text-muted)', fontStyle: 'italic' },
  { tag: tags.string, color: '#10b981' },
  { tag: tags.number, color: '#f59e0b' },
  { tag: tags.monospace, fontFamily: "'JetBrains Mono', Consolas, monospace" }
])

const obsidianEditorTheme = EditorView.theme({
  '&': {
    height: '100%',
    width: '100%',
    maxWidth: '100%',
    overflow: 'hidden',
    backgroundColor: 'var(--bg-primary)',
    color: 'var(--text-primary)',
    fontSize: '14px',
    fontFamily: "Inter, 'Segoe UI', 'Microsoft YaHei', system-ui, sans-serif"
  },
  '.cm-scroller': {
    overflowY: 'auto',
    overflowX: 'hidden',
    width: '100%',
    maxWidth: '100%',
    lineHeight: '1.75',
    padding: '14px 18px 48px',
    fontFamily: 'inherit'
  },
  '.cm-content': {
    width: '100%',
    maxWidth: '100%',
    minWidth: 0,
    flexShrink: 1,
    boxSizing: 'border-box',
    overflowWrap: 'anywhere',
    wordBreak: 'break-word',
    caretColor: 'var(--accent)',
    padding: 0,
    minHeight: '100%'
  },
  '.cm-line': {
    padding: '1px 0',
    maxWidth: '100%',
    overflowWrap: 'anywhere',
    wordBreak: 'break-word'
  },
  '&.cm-focused': {
    outline: 'none'
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--accent)',
    borderLeftWidth: '2px'
  },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'var(--glow-accent)'
  },
  '.cm-placeholder': {
    color: 'var(--text-muted)',
    opacity: 0.72
  }
})

/* ============================================================================
   React Component Wrapper
   ============================================================================ */

// Resolve the original hit before the previous block folds and changes all DOM coordinates.
const stableTextClick = EditorView.mouseSelectionStyle.of((view, down) => {
  if (down.button || down.detail !== 1 || down.ctrlKey || down.metaKey || down.altKey) return null
  const hit = document.caretRangeFromPoint(down.clientX, down.clientY)
  if (!hit || hit.startContainer.nodeType !== Node.TEXT_NODE ||
      !view.contentDOM.contains(hit.startContainer) ||
      hit.startContainer.parentElement?.closest('[contenteditable="false"]')) return null
  let start = view.posAtDOM(hit.startContainer, hit.startOffset)
  let anchor = down.shiftKey ? view.state.selection.main.anchor : start
  return {
    update(update) {
      if (!update.docChanged) return
      start = update.changes.mapPos(start)
      anchor = update.changes.mapPos(anchor)
    },
    get(event) {
      const still = Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < 3
      const head = still ? start : view.posAtCoords({ x: event.clientX, y: event.clientY }, false)
      return EditorSelection.single(anchor, head)
    }
  }
})

function stepLine(view: EditorView, down: boolean, extend: boolean): boolean {
  const { state } = view
  const sel = state.selection.main
  if (!extend && !sel.empty) return false
  const cursor = EditorSelection.cursor(sel.head, sel.assoc, sel.bidiLevel ?? undefined, sel.goalColumn)
  const line = state.doc.lineAt(sel.head)
  const target = line.number + (down ? 1 : -1)
  if (target < 1 || target > state.doc.lines) return false
  const next = view.moveVertically(cursor, down)
  const onEmbed = /^!\[/.test(line.text) && (sel.head === line.from || sel.head === line.to)
  const landed = state.doc.lineAt(next.head).number
  // Preserve CodeMirror's soft-wrap navigation, but never cross a collapsed block.
  if (landed === target || (!onEmbed && landed === line.number && next.head !== sel.head)) return false
  const adjacent = state.doc.line(target)
  const head = Math.min(adjacent.to, adjacent.from + sel.head - line.from)
  view.dispatch({
    selection: extend ? { anchor: sel.anchor, head } : { anchor: head },
    scrollIntoView: true, userEvent: 'select'
  })
  return true
}

function toggleBold(view: EditorView, star = false): boolean {
  const { state } = view
  const sel = state.selection.main
  const blocks = state.field(blockLivePreviewField)
  const changes: { from: number; to: number; insert: string }[] = []
  const first = state.doc.lineAt(sel.from).number
  const last = state.doc.lineAt(sel.to).number
  for (let n = first; n <= last; n++) {
    if (blocks.codeLines.has(n)) continue
    const line = state.doc.line(n)
    let from = Math.max(line.from, sel.from)
    let to = Math.min(line.to, sel.to)
    const raw = state.sliceDoc(from, to)
    if (!sel.empty && !raw.trim()) continue
    from += raw.length - raw.trimStart().length
    to -= raw.length - raw.trimEnd().length
    // Include an entire inline formula when a selection ends inside it.
    for (const m of line.text.matchAll(/(?<!\$)\$[^\n$]+\$(?!\$)/g)) {
      const left = line.from + m.index!
      const right = left + m[0].length
      if (!sel.empty && left < to && right > from) {
        from = Math.min(from, left)
        to = Math.max(to, right)
      }
    }
    const inside = from >= line.from + 2 && state.sliceDoc(from - 2, from) === '**' && state.sliceDoc(to, to + 2) === '**'
    if (inside) { from -= 2; to += 2 }
    const selected = state.sliceDoc(from, to)
    const unwrap = selected.length >= 4 && selected.startsWith('**') && selected.endsWith('**')
    const marker = star ? '*' : '**'
    changes.push({ from, to, insert: unwrap ? selected.slice(2, -2) : marker + selected + marker })
  }
  if (!changes.length) return false
  const set = state.changes(changes)
  const from = changes[0].from
  const to = set.mapPos(changes[changes.length - 1].to, 1)
  view.dispatch({
    changes: set, selection: sel.empty ? { anchor: Math.min(from + 2, to) } : { anchor: from, head: to },
    scrollIntoView: true, userEvent: 'input.format'
  })
  return true
}

export const ObsidianLiveEditor: React.FC<ObsidianLiveEditorProps> = ({
  noteKey,
  editorRef,
  value,
  onChange,
  onJumpToPdfPage,
  onPasteImage,
  onToggleMode,
  placeholder
}) => {
  const hostRef = useRef<HTMLDivElement>(null)
  const ownView = useRef<EditorView | null>(null)
  const viewRef = editorRef || ownView
  const onChangeRef = useRef(onChange)
  const onJumpRef = useRef(onJumpToPdfPage)
  const onPasteImageRef = useRef(onPasteImage)
  const onToggleModeRef = useRef(onToggleMode)
  const currentKeyRef = useRef(noteKey)

  onChangeRef.current = onChange
  onJumpRef.current = onJumpToPdfPage
  onPasteImageRef.current = onPasteImage
  onToggleModeRef.current = onToggleMode

  const insertSavedImages = async (view: EditorView, files: File[], atPos?: number) => {
    const handler = onPasteImageRef.current
    if (!handler || files.length === 0) return
    const snippets: string[] = []
    for (const file of files) {
      try {
        const dataUrl = await readBlobAsDataUrl(file)
        if (!dataUrl.startsWith('data:image/')) continue
        const relPath = await handler(dataUrl, file.name)
        if (!relPath) continue
        const safePath = relPath.replace(/ /g, '%20')
        const alt = file.name && !/^image\./i.test(file.name) ? file.name.replace(/\.[^.]+$/, '') : '截图'
        snippets.push(`![${alt}](${safePath})`)
      } catch {
        // ignore single image failure
      }
    }
    if (snippets.length === 0) return
    const insertText = `${snippets.join('\n')}\n`
    const sel = view.state.selection.main
    const from = typeof atPos === 'number' ? atPos : sel.from
    const to = typeof atPos === 'number' ? atPos : sel.to
    const cursorAfter = from + insertText.length
    view.dispatch({
      changes: { from, to, insert: insertText },
      selection: { anchor: cursorAfter },
      userEvent: 'input.paste',
      scrollIntoView: true
    })
    view.focus()
  }

  const buildExtensions = (): Extension[] => [
    history(),
    stableTextClick,
    EditorView.lineWrapping,
    markdown({ base: markdownLanguage }),
    syntaxHighlighting(obsidianHighlightStyle),
    blockLivePreviewField,
    createInlineLivePreviewPlugin((page) => onJumpRef.current(page)),
    obsidianEditorTheme,
    cmPlaceholder(placeholder || '在此编写笔记（实时预览：输入 Markdown 回车即渲染，支持粘贴截图、$LaTeX$ 与 [[paper.pdf#page=1]]）...'),
    EditorView.domEventHandlers({
      keydown: (event, view) => {
        if (event.key === '*' && !event.isComposing && !event.ctrlKey && !event.metaKey &&
            !view.state.selection.main.empty) return toggleBold(view, true)
        if (!(event.ctrlKey || event.metaKey) || event.altKey) return false
        if (event.code === 'KeyZ' && !event.shiftKey) {
          event.preventDefault()
          event.stopPropagation()
          undo(view)
          return true
        }
        if (event.code === 'KeyY' || (event.code === 'KeyZ' && event.shiftKey)) {
          event.preventDefault()
          event.stopPropagation()
          redo(view)
          return true
        }
        return false
      },
      paste: (event, view) => {
        if (!onPasteImageRef.current) return false
        const items = Array.from(event.clipboardData?.items || [])
        const imageFiles: File[] = []
        for (const item of items) {
          if (item.kind === 'file' && item.type.startsWith('image/')) {
            const f = item.getAsFile()
            if (f) imageFiles.push(f)
          }
        }
        if (imageFiles.length === 0) return false
        event.preventDefault()
        void insertSavedImages(view, imageFiles)
        return true
      },
      drop: (event, view) => {
        if (!onPasteImageRef.current) return false
        const dropped = Array.from(event.dataTransfer?.files || []).filter((f) => f.type.startsWith('image/'))
        if (dropped.length === 0) return false
        event.preventDefault()
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head
        void insertSavedImages(view, dropped, pos)
        return true
      }
    }),
    Prec.highest(
      keymap.of([
        { key: 'Mod-b', run: (v) => toggleBold(v) },
        { key: 'ArrowUp', run: (v) => stepLine(v, false, false), shift: (v) => stepLine(v, false, true) },
        { key: 'ArrowDown', run: (v) => stepLine(v, true, false), shift: (v) => stepLine(v, true, true) },
        { key: 'Mod-z', run: undo, preventDefault: true },
        { key: 'Mod-y', run: redo, preventDefault: true },
        { key: 'Mod-Shift-z', run: redo, preventDefault: true },
        {
          key: 'Mod-e',
          run: () => {
            onToggleModeRef.current?.()
            return true
          }
        }
      ])
    ),
    keymap.of([
      indentWithTab,
      ...defaultKeymap,
      ...historyKeymap
    ]),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        onChangeRef.current(update.state.doc.toString())
      }
    })
  ]

  // Mount CodeMirror 6 instance once (recreate state cleanly when switching notes)
  useLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return

    const view = new EditorView({
      state: EditorState.create({
        doc: value,
        extensions: buildExtensions()
      }),
      parent: host
    })
    viewRef.current = view
    currentKeyRef.current = noteKey

    return () => {
      view.destroy()
      viewRef.current = null
    }
    // Re-create only when switching to a different note file
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteKey])

  // Sync external updates (e.g. "摘录笔记", AI "存笔记", undo) without disturbing user typing
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const current = view.state.doc.toString()
    if (current === value) return

    if (currentKeyRef.current !== noteKey) {
      currentKeyRef.current = noteKey
      view.setState(
        EditorState.create({
          doc: value,
          extensions: buildExtensions()
        })
      )
      return
    }

    // Minimal external update while preserving scroll position
    view.dispatch({
      changes: { from: 0, to: current.length, insert: value }
    })
  }, [value, noteKey])

  return <div ref={hostRef} className="w-full min-w-0 max-w-full h-full overflow-hidden cm-obsidian-host" />
}

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import {
  Bold,
  BoxSelect,
  CircuitBoard,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Edit3,
  ExternalLink,
  Highlighter,
  Italic,
  Languages,
  Loader2,
  MessageSquarePlus,
  MousePointer2,
  Move,
  NotebookPen,
  Paperclip,
  Send,
  Sparkles,
  Trash2,
  Type,
  Underline,
  X
} from 'lucide-react'
import {
  AiTabTarget,
  EditedPdfLinePayload,
  HighlightColor,
  NormRect,
  PdfAnnotation,
  PdfTextBlock,
  PdfTextLine,
  RegionCropResult
} from '@shared/types'
import { IS_DETACHED_WINDOW, useAppStore } from '../store/useAppStore'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

type InteractionMode = 'read' | 'region' | 'textbox' | 'edit'

const MIN_SCALE = 0.4
const MAX_SCALE = 3.5

const HIGHLIGHT_STYLES: Record<HighlightColor, string> = {
  yellow: 'rgba(250, 204, 21, 0.36)',
  green: 'rgba(52, 211, 153, 0.34)',
  blue: 'rgba(56, 189, 248, 0.34)',
  pink: 'rgba(244, 114, 182, 0.36)',
  purple: 'rgba(168, 85, 247, 0.34)'
}

const UNDERLINE_STYLES: Record<HighlightColor, string> = {
  yellow: '#eab308',
  green: '#10b981',
  blue: '#0ea5e9',
  pink: '#ec4899',
  purple: '#a855f7'
}

const WORD_TEXT_COLORS = ['#111111', '#dc2626', '#2563eb', '#15803d', '#7c3aed', '#b45309']

interface SelectionPopover {
  page: number
  text: string
  rects: NormRect[]
  anchorX: number
  anchorY: number
  placement: 'above' | 'below'
  translation?: string
  translating?: boolean
  commentOpen?: boolean
  commentDraft?: string
  commentColor?: HighlightColor
}

interface HighlightInspectorState {
  annotation: PdfAnnotation
  anchorX: number
  anchorY: number
  placement: 'above' | 'below'
  commentDraft: string
}

interface FloatingTextBoxState {
  page: number
  rect: NormRect
  text: string
  fontSize: number
  color: string
  bold: boolean
  italic: boolean
  saving: boolean
}

interface InlineEditState {
  block: PdfTextBlock
  editRect: NormRect
  lines: PdfTextLine[]
  dirtyLineIds: string[]
  lineHtmlMap: Record<string, string>
  lineTextMap: Record<string, string>
  lineFontSizeMap: Record<string, number>
  lineColorMap: Record<string, string>
  draft: string
  html: string
  fontSize: number
  color: string
  bold: boolean
  italic: boolean
  saving: boolean
}

const FONT_STACKS: Record<string, string> = {
  serif: "'Times New Roman', Georgia, 'SimSun', serif",
  sans: "Arial, 'Microsoft YaHei', sans-serif",
  mono: "Consolas, 'JetBrains Mono', monospace"
}

type ResizeHandleDir = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

const HANDLE_SPECS: Array<{ dir: ResizeHandleDir; posClass: string; cursor: string }> = [
  { dir: 'nw', posClass: '-top-1 -left-1', cursor: 'nwse-resize' },
  { dir: 'n', posClass: '-top-1 left-1/2 -translate-x-1/2', cursor: 'ns-resize' },
  { dir: 'ne', posClass: '-top-1 -right-1', cursor: 'nesw-resize' },
  { dir: 'e', posClass: 'top-1/2 -right-1 -translate-y-1/2', cursor: 'ew-resize' },
  { dir: 'se', posClass: '-bottom-1 -right-1', cursor: 'nwse-resize' },
  { dir: 's', posClass: '-bottom-1 left-1/2 -translate-x-1/2', cursor: 'ns-resize' },
  { dir: 'sw', posClass: '-bottom-1 -left-1', cursor: 'nesw-resize' },
  { dir: 'w', posClass: 'top-1/2 -left-1 -translate-y-1/2', cursor: 'ew-resize' }
]

const InlineRichBlockEditor: React.FC<{
  inlineEdit: InlineEditState
  scale: number
  displayW: number
  displayH: number
  onChangeInlineEdit: (next: InlineEditState | null) => void
  onCommitInlineEdit: () => Promise<boolean>
}> = ({ inlineEdit, scale, displayW, displayH, onChangeInlineEdit, onCommitInlineEdit }) => {
  const editorRef = useRef<HTMLDivElement>(null)
  const initializedIdRef = useRef<string | null>(null)
  const inlineEditRef = useRef(inlineEdit)
  inlineEditRef.current = inlineEdit

  // Initialize exact line-locked DOM nodes once per opened block
  useEffect(() => {
    const root = editorRef.current
    if (!root || initializedIdRef.current === inlineEdit.block.id) return
    initializedIdRef.current = inlineEdit.block.id

    root.querySelectorAll<HTMLElement>('[data-line-id]').forEach((el) => {
      const lid = el.getAttribute('data-line-id')
      if (lid && inlineEdit.lineHtmlMap[lid] !== undefined) {
        el.innerHTML = inlineEdit.lineHtmlMap[lid]
      }
    })
    root.focus()
  }, [inlineEdit.block.id, inlineEdit.lineHtmlMap])

  const startResize = (dir: ResizeHandleDir, e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const startX = e.clientX
    const startY = e.clientY
    const orig = { ...inlineEdit.editRect }

    const onMove = (me: MouseEvent) => {
      const dx = (me.clientX - startX) / Math.max(1, displayW)
      const dy = (me.clientY - startY) / Math.max(1, displayH)
      let { x, y, w, h } = orig
      if (dir.includes('e')) w = Math.max(0.05, Math.min(1 - x, orig.w + dx))
      if (dir.includes('s')) h = Math.max(0.02, Math.min(1 - y, orig.h + dy))
      if (dir.includes('w')) {
        const nx = Math.max(0, Math.min(orig.x + orig.w - 0.05, orig.x + dx))
        w = orig.w + (orig.x - nx)
        x = nx
      }
      if (dir.includes('n')) {
        const ny = Math.max(0, Math.min(orig.y + orig.h - 0.02, orig.y + dy))
        h = orig.h + (orig.y - ny)
        y = ny
      }
      onChangeInlineEdit({ ...inlineEditRef.current, editRect: { x, y, w, h } })
    }

    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }

    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const getTouchedLineIds = (): string[] => {
    const root = editorRef.current
    if (!root) return []
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0) return []
    const range = sel.getRangeAt(0)
    const ids: string[] = []
    root.querySelectorAll<HTMLElement>('[data-line-id]').forEach((el) => {
      const lid = el.getAttribute('data-line-id')
      if (!lid) return
      try {
        if (range.intersectsNode(el) || el.contains(range.startContainer) || el.contains(range.endContainer)) {
          ids.push(lid)
        }
      } catch {
        // ignore
      }
    })
    return ids
  }

  const syncDomToState = (extraDirtyIds: string[] = []) => {
    const root = editorRef.current
    const cur = inlineEditRef.current
    if (!root) return

    const nextDirty = new Set<string>([...cur.dirtyLineIds, ...extraDirtyIds])
    const nextHtmlMap = { ...cur.lineHtmlMap }
    const nextTextMap = { ...cur.lineTextMap }

    root.querySelectorAll<HTMLElement>('[data-line-id]').forEach((el) => {
      const lid = el.getAttribute('data-line-id')
      if (!lid) return
      const clone = el.cloneNode(true) as HTMLElement
      clone.querySelectorAll<HTMLElement>('[data-pt]').forEach((node) => {
        const pt = node.getAttribute('data-pt')
        if (pt) node.style.fontSize = `${pt}pt`
      })
      const newHtml = clone.innerHTML
      const newText = el.innerText
      if (newHtml !== cur.lineHtmlMap[lid] || newText !== cur.lineTextMap[lid]) {
        nextDirty.add(lid)
      }
      nextHtmlMap[lid] = newHtml
      nextTextMap[lid] = newText
    })

    onChangeInlineEdit({
      ...cur,
      dirtyLineIds: Array.from(nextDirty),
      lineHtmlMap: nextHtmlMap,
      lineTextMap: nextTextMap
    })
  }

  const hasInnerSelection = (): Range | null => {
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !editorRef.current) return null
    const range = sel.getRangeAt(0)
    if (!editorRef.current.contains(range.commonAncestorContainer)) return null
    return range
  }

  const applyBold = () => {
    const touched = getTouchedLineIds()
    if (hasInnerSelection()) {
      document.execCommand('bold')
      syncDomToState(touched)
    } else if (touched.length > 0) {
      document.execCommand('bold')
      syncDomToState(touched)
    }
  }

  const applyItalic = () => {
    const touched = getTouchedLineIds()
    if (hasInnerSelection()) {
      document.execCommand('italic')
      syncDomToState(touched)
    } else if (touched.length > 0) {
      document.execCommand('italic')
      syncDomToState(touched)
    }
  }

  const applyColor = (hex: string) => {
    const touched = getTouchedLineIds()
    if (hasInnerSelection()) {
      document.execCommand('styleWithCSS', false, 'true')
      document.execCommand('foreColor', false, hex)
      syncDomToState(touched)
    } else if (touched.length > 0) {
      const cur = inlineEditRef.current
      const nextColorMap = { ...cur.lineColorMap }
      touched.forEach((lid) => {
        nextColorMap[lid] = hex
      })
      onChangeInlineEdit({
        ...cur,
        color: hex,
        dirtyLineIds: Array.from(new Set([...cur.dirtyLineIds, ...touched])),
        lineColorMap: nextColorMap
      })
    }
  }

  const applyFontSizeDelta = (delta: number) => {
    const touched = getTouchedLineIds()
    const range = hasInnerSelection()
    const cur = inlineEditRef.current
    const basePt = touched.length > 0 ? cur.lineFontSizeMap[touched[0]] ?? cur.fontSize : cur.fontSize
    const nextPt = Math.max(6, Math.min(48, +(basePt + delta).toFixed(1)))

    if (range) {
      const span = document.createElement('span')
      span.setAttribute('data-pt', String(nextPt))
      span.style.fontSize = `${nextPt * scale}px`
      try {
        span.appendChild(range.extractContents())
        range.insertNode(span)
        syncDomToState(touched)
        return
      } catch {
        // cross-line selection fallback: adjust font size on all touched lines
      }
    }

    if (touched.length > 0) {
      const nextSizeMap = { ...cur.lineFontSizeMap }
      touched.forEach((lid) => {
        nextSizeMap[lid] = nextPt
      })
      onChangeInlineEdit({
        ...cur,
        fontSize: nextPt,
        dirtyLineIds: Array.from(new Set([...cur.dirtyLineIds, ...touched])),
        lineFontSizeMap: nextSizeMap
      })
    }
  }

  const fontStack = FONT_STACKS[inlineEdit.block.fontFamily || 'serif'] || FONT_STACKS.serif
  const barBelow = inlineEdit.editRect.y < 0.08
  const dirtySet = new Set(inlineEdit.dirtyLineIds)

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      style={{
        left: `${inlineEdit.editRect.x * 100}%`,
        top: `${inlineEdit.editRect.y * 100}%`,
        width: `${Math.max(inlineEdit.editRect.w * 100, 8)}%`,
        height: `${Math.max(inlineEdit.editRect.h * 100, 2)}%`
      }}
      className="absolute z-30 bg-transparent"
    >
      {/* Outset 1px Acrobat blue border */}
      <div className="pointer-events-none absolute -inset-[1px] border border-[#3b82f6] z-30" />

      {/* Adobe Acrobat-style 8 circular white-filled blue-ringed resize handles */}
      {HANDLE_SPECS.map((h) => (
        <div
          key={h.dir}
          onMouseDown={(e) => startResize(h.dir, e)}
          style={{ cursor: h.cursor }}
          className={`absolute ${h.posClass} w-2 h-2 rounded-full bg-white border-[1.5px] border-[#3b82f6] z-40 shadow-sm hover:scale-125 transition-transform`}
        />
      ))}

      {/* Floating Word-style Rich-Text Mini Bar */}
      <div
        onMouseDown={(e) => {
          if ((e.target as HTMLElement).tagName !== 'INPUT') e.preventDefault()
        }}
        className={`absolute ${
          barBelow ? '-bottom-11' : '-top-11'
        } left-0 z-40 flex items-center gap-1 px-2 py-1 rounded-lg bg-obsidian-secondary border border-obsidian-border shadow-2xl text-xs whitespace-nowrap`}
      >
        <button
          onClick={() => applyFontSizeDelta(-0.5)}
          className="px-1.5 py-0.5 rounded bg-obsidian-bg border border-obsidian-border text-obsidian-text hover:bg-obsidian-hover"
          title="减小选中文字/当前行字号"
        >
          A-
        </button>
        <span className="w-10 text-center py-0.5 rounded bg-obsidian-bg border border-obsidian-border text-obsidian-text font-mono">
          {inlineEdit.fontSize}
        </span>
        <button
          onClick={() => applyFontSizeDelta(0.5)}
          className="px-1.5 py-0.5 rounded bg-obsidian-bg border border-obsidian-border text-obsidian-text hover:bg-obsidian-hover"
          title="增大选中文字/当前行字号"
        >
          A+
        </button>

        <div className="h-4 w-px bg-obsidian-border mx-0.5" />

        <button
          onClick={applyBold}
          title="加粗选中文字"
          className="p-1 rounded text-obsidian-text hover:bg-obsidian-hover"
        >
          <Bold size={13} />
        </button>
        <button
          onClick={applyItalic}
          title="斜体选中文字"
          className="p-1 rounded text-obsidian-text hover:bg-obsidian-hover"
        >
          <Italic size={13} />
        </button>

        <div className="h-4 w-px bg-obsidian-border mx-0.5" />

        <div className="flex items-center gap-1">
          {WORD_TEXT_COLORS.map((hex) => (
            <button
              key={hex}
              onClick={() => applyColor(hex)}
              title="修改选中文字颜色"
              style={{ backgroundColor: hex }}
              className="w-4 h-4 rounded-full border border-white/40 hover:scale-110 transition-transform"
            />
          ))}
          <input
            type="color"
            value={inlineEdit.color}
            onChange={(e) => applyColor(e.target.value)}
            title="自定义选中文字颜色"
            className="w-5 h-5 p-0 border-0 bg-transparent cursor-pointer"
          />
        </div>
      </div>

      {/* Line-Locked Transparent-Until-Edited Acrobat Surface (100% original PDF pixels until a line is edited!) */}
      <div
        ref={editorRef}
        contentEditable
        suppressContentEditableWarning
        onInput={() => syncDomToState(getTouchedLineIds())}
        className="relative w-full h-full outline-none select-text"
      >
        {inlineEdit.lines.map((line) => {
          const isDirty = dirtySet.has(line.id)
          const relLeftPx = (line.rect.x - inlineEdit.editRect.x) * displayW
          const relTopPx = (line.rect.y - inlineEdit.editRect.y) * displayH
          const lineW = Math.max(16, line.rect.w * displayW)
          const lineH = Math.max(10, line.rect.h * displayH)
          const linePt = inlineEdit.lineFontSizeMap[line.id] ?? line.fontSize
          const lineColor = inlineEdit.lineColorMap[line.id] ?? line.color

          return (
            <div
              key={line.id}
              data-line-id={line.id}
              style={{
                position: 'absolute',
                left: `${relLeftPx}px`,
                top: `${relTopPx}px`,
                minWidth: `${lineW}px`,
                height: `${lineH}px`,
                fontFamily: fontStack,
                fontSize: `${linePt * scale}px`,
                lineHeight: `${lineH}px`,
                color: isDirty ? lineColor : 'transparent',
                backgroundColor: isDirty ? '#ffffff' : 'transparent',
                caretColor: '#111111',
                whiteSpace: 'pre'
              }}
              className={isDirty ? 'pdf-edit-line-dirty z-20' : 'pdf-edit-line-clean z-10'}
            />
          )
        })}
      </div>
    </div>
  )
}

interface RegionAskState {
  pdfPath: string
  page: number
  rect: NormRect
  loading: boolean
  crop?: RegionCropResult
  prompt: string
  error?: string
}

interface AutoScrollState {
  originX: number
  originY: number
}

interface PdfPageItemProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy
  pageNum: number
  scale: number
  renderScale: number
  basePageSize: { width: number; height: number }
  mode: InteractionMode
  annotations: PdfAnnotation[]
  selectedAnnotationId: string | null
  pendingHighlightRects: NormRect[] | null
  pendingHighlightColor: HighlightColor
  textBlocks: PdfTextBlock[]
  inlineEdit: InlineEditState | null
  floatingTextBox: FloatingTextBoxState | null
  onChangeInlineEdit: (next: InlineEditState | null) => void
  onCommitInlineEdit: () => Promise<boolean>
  onPlaceTextBox: (pageNum: number, normX: number, normY: number) => void
  onChangeTextBox: (next: FloatingTextBoxState | null) => void
  onCommitTextBox: () => Promise<boolean>
  onSelectText: (pageNum: number, text: string, rects: NormRect[], rangeRect: DOMRect) => void
  onClickAnnotation: (ann: PdfAnnotation, targetRect: DOMRect) => void
  onRegionSelected: (pageNum: number, rect: NormRect) => void
  onClickEditBlock: (block: PdfTextBlock) => void
  onPageVisible: (pageNum: number) => void
}

const PdfPageCanvas: React.FC<PdfPageItemProps> = React.memo(
  ({
    pdfDoc,
    pageNum,
    scale,
    renderScale,
    basePageSize,
    mode,
    annotations,
    selectedAnnotationId,
    pendingHighlightRects,
    pendingHighlightColor,
    textBlocks,
    inlineEdit,
    floatingTextBox,
    onChangeInlineEdit,
    onCommitInlineEdit,
    onPlaceTextBox,
    onChangeTextBox,
    onCommitTextBox,
    onSelectText,
    onClickAnnotation,
    onRegionSelected,
    onClickEditBlock,
    onPageVisible
  }) => {
    const wrapperRef = useRef<HTMLDivElement>(null)
    const canvasRef = useRef<HTMLCanvasElement>(null)
    const textLayerRef = useRef<HTMLDivElement>(null)
    const [isNearViewport, setIsNearViewport] = useState(pageNum <= 2)
    const [naturalDims, setNaturalDims] = useState(basePageSize)
    const [dragBox, setDragBox] = useState<{ startX: number; startY: number; curX: number; curY: number } | null>(
      null
    )

    const displayW = naturalDims.width * scale
    const displayH = naturalDims.height * scale

    useEffect(() => {
      const el = wrapperRef.current
      if (!el) return
      const obs = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              setIsNearViewport(true)
              if (entry.intersectionRatio > 0.2) {
                onPageVisible(pageNum)
              }
            }
          }
        },
        { rootMargin: '550px 0px 550px 0px', threshold: [0.01, 0.25, 0.5] }
      )
      obs.observe(el)
      return () => obs.disconnect()
    }, [pageNum, onPageVisible])

    useEffect(() => {
      if (!isNearViewport) return
      let cancelled = false
      let renderTask: pdfjsLib.RenderTask | null = null

      async function renderPage() {
        try {
          const page = await pdfDoc.getPage(pageNum)
          if (cancelled) return

          const baseVp = page.getViewport({ scale: 1 })
          setNaturalDims({ width: baseVp.width, height: baseVp.height })

          const viewport = page.getViewport({ scale: renderScale })
          const canvas = canvasRef.current
          if (!canvas) return

          // Oversample HiDPI bitmap especially when zoomed out so small academic fonts remain razor-sharp
          const deviceDpr = window.devicePixelRatio || 1
          const minCrispWidth = 1280
          const adaptiveFactor = viewport.width < minCrispWidth ? minCrispWidth / Math.max(viewport.width, 200) : 1
          const outputScale = Math.min(3.0, Math.max(deviceDpr * 1.25, adaptiveFactor, 2.0))

          const targetW = Math.floor(viewport.width * outputScale)
          const targetH = Math.floor(viewport.height * outputScale)

          // Double-buffer offscreen canvas so resizing never clears the visible canvas (ZERO white flash on zoom!)
          const offscreen = document.createElement('canvas')
          offscreen.width = targetW
          offscreen.height = targetH
          const offCtx = offscreen.getContext('2d', { alpha: false })
          if (!offCtx) return
          offCtx.fillStyle = '#ffffff'
          offCtx.fillRect(0, 0, targetW, targetH)

          renderTask = page.render({
            canvasContext: offCtx,
            viewport,
            transform: [outputScale, 0, 0, outputScale, 0, 0],
            annotationMode: pdfjsLib.AnnotationMode.DISABLE
          })
          await renderTask.promise
          if (cancelled) return

          // Single atomic frame blit onto visible canvas
          canvas.width = targetW
          canvas.height = targetH
          const ctx = canvas.getContext('2d', { alpha: false })
          if (ctx) {
            ctx.drawImage(offscreen, 0, 0)
          }

          const textDiv = textLayerRef.current
          if (textDiv) {
            textDiv.innerHTML = ''
            textDiv.style.setProperty('--scale-factor', String(renderScale))
            const textContent = await page.getTextContent()
            if (cancelled) return
            const tl = new pdfjsLib.TextLayer({
              textContentSource: textContent,
              container: textDiv,
              viewport
            })
            await tl.render()
            // Official PDF.js endOfContent guard prevents accidental full-page selection when dragging across whitespace
            const eoc = document.createElement('div')
            eoc.className = 'endOfContent'
            textDiv.appendChild(eoc)
          }
        } catch {
          // ignore cancellation
        }
      }

      renderPage()
      return () => {
        cancelled = true
        try {
          renderTask?.cancel()
        } catch {
          // ignore
        }
      }
    }, [pdfDoc, pageNum, renderScale, isNearViewport])

    const handleMouseDown = (e: React.MouseEvent) => {
      if (e.button === 1) return
      if (mode === 'textbox' && e.button === 0) {
        // Place textbox on click (not mousedown) so release click doesn't bubble and immediately close it!
        e.stopPropagation()
        return
      }
      const wantRegion = mode === 'region' || (mode === 'read' && e.altKey)
      if (!wantRegion || e.button !== 0) return
      const rect = wrapperRef.current?.getBoundingClientRect()
      if (!rect) return
      e.preventDefault()
      window.getSelection()?.removeAllRanges()
      const x = (e.clientX - rect.left) / rect.width
      const y = (e.clientY - rect.top) / rect.height
      setDragBox({ startX: x, startY: y, curX: x, curY: y })
    }

    const handlePageClick = (e: React.MouseEvent) => {
      if (mode !== 'textbox' || e.button !== 0) return
      const rect = wrapperRef.current?.getBoundingClientRect()
      if (!rect) return
      e.stopPropagation()
      window.getSelection()?.removeAllRanges()
      const x = Math.max(0.01, Math.min(0.85, (e.clientX - rect.left) / rect.width))
      const y = Math.max(0.01, Math.min(0.92, (e.clientY - rect.top) / rect.height))
      onPlaceTextBox(pageNum, x, y)
    }

    const handleMouseMove = (e: React.MouseEvent) => {
      if (!dragBox) return
      const rect = wrapperRef.current?.getBoundingClientRect()
      if (!rect) return
      const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
      const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height))
      setDragBox({ ...dragBox, curX: x, curY: y })
    }

    const handleMouseUp = (e: React.MouseEvent) => {
      if (e.button === 1) return
      if (dragBox) {
        const x = Math.min(dragBox.startX, dragBox.curX)
        const y = Math.min(dragBox.startY, dragBox.curY)
        const w = Math.abs(dragBox.curX - dragBox.startX)
        const h = Math.abs(dragBox.curY - dragBox.startY)
        setDragBox(null)
        if (w > 0.015 && h > 0.01) {
          onRegionSelected(pageNum, { x, y, w, h })
        }
        return
      }

      if (mode !== 'read') return
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed) return
      const text = sel.toString().trim()
      if (!text) return

      const containerRect = wrapperRef.current?.getBoundingClientRect()
      if (!containerRect) return
      const range = sel.getRangeAt(0)
      const clientRects = Array.from(range.getClientRects())
      const normRects: NormRect[] = []
      for (const r of clientRects) {
        if (r.width < 2 || r.height < 2) continue
        if (r.bottom < containerRect.top || r.top > containerRect.bottom) continue
        normRects.push({
          x: Math.max(0, (r.left - containerRect.left) / containerRect.width),
          y: Math.max(0, (r.top - containerRect.top) / containerRect.height),
          w: Math.min(1, r.width / containerRect.width),
          h: Math.min(1, r.height / containerRect.height)
        })
      }
      if (normRects.length > 0) {
        onSelectText(pageNum, text, normRects, range.getBoundingClientRect())
      }
    }

    const activeDragNorm = dragBox
      ? {
          x: Math.min(dragBox.startX, dragBox.curX),
          y: Math.min(dragBox.startY, dragBox.curY),
          w: Math.abs(dragBox.curX - dragBox.startX),
          h: Math.abs(dragBox.curY - dragBox.startY)
        }
      : null

    const zoomCssRatio = renderScale > 0 ? scale / renderScale : 1
    const isEditingThisPage = inlineEdit && inlineEdit.block.page === pageNum
    const isTextBoxOnThisPage = floatingTextBox && floatingTextBox.page === pageNum

    return (
      <div
        ref={wrapperRef}
        data-page-num={pageNum}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onClick={handlePageClick}
        style={{ width: displayW, height: displayH }}
        className={`relative mx-auto my-3 bg-white shadow-lg rounded-sm ${
          mode === 'region' ? 'cursor-crosshair' : mode === 'textbox' ? 'cursor-text' : ''
        }`}
      >
        <canvas
          ref={canvasRef}
          style={{ width: '100%', height: '100%', imageRendering: 'auto' }}
          className="block rounded-sm"
        />

        {/* Selectable Text Layer (with PDF.js endOfContent guard to prevent full-doc selection jumps) */}
        <div
          ref={textLayerRef}
          onMouseDown={(e) => {
            if (mode === 'read' && e.button === 0 && !e.altKey && textLayerRef.current) {
              const td = textLayerRef.current
              td.classList.add('selecting')
              const cleanup = () => {
                td.classList.remove('selecting')
                window.removeEventListener('mouseup', cleanup)
              }
              window.addEventListener('mouseup', cleanup)
            }
          }}
          style={zoomCssRatio !== 1 ? { transform: `scale(${zoomCssRatio})` } : undefined}
          className={`pdf-text-layer ${mode !== 'read' ? 'pointer-events-none select-none' : ''}`}
        />

        {/* Live Pending Selection Highlight (keeps text visibly highlighted while writing a comment or translating!) */}
        {pendingHighlightRects && pendingHighlightRects.length > 0 && (
          <div className="absolute inset-0 z-[4] pointer-events-none">
            {pendingHighlightRects.map((r, i) => (
              <div
                key={`pending-hl-${i}`}
                style={{
                  left: `${r.x * 100}%`,
                  top: `${r.y * 100}%`,
                  width: `${r.w * 100}%`,
                  height: `${r.h * 100}%`,
                  backgroundColor: HIGHLIGHT_STYLES[pendingHighlightColor] || HIGHLIGHT_STYLES.yellow
                }}
                className="absolute rounded-[2px] ring-1 ring-obsidian-accent/70"
              />
            ))}
          </div>
        )}

        {/* Clickable Interactive Annotations Layer (z-[5] strictly above TextLayer z-1 so clicking selects the annotation cleanly!) */}
        <div className="absolute inset-0 z-[5] pointer-events-none">
          {annotations.map((ann) => {
            const isSelected = selectedAnnotationId === ann.id
            const isUnderline = ann.type === 'underline'
            const accentHex = UNDERLINE_STYLES[ann.color] || UNDERLINE_STYLES.yellow
            return ann.rects.map((r, i) => (
              <div
                key={`${ann.id}-${i}`}
                onMouseDown={(e) => {
                  if (mode !== 'read' || e.button !== 0 || e.altKey) return
                  e.stopPropagation()
                  e.preventDefault()
                  window.getSelection()?.removeAllRanges()
                  onClickAnnotation(ann, e.currentTarget.getBoundingClientRect())
                }}
                onClick={(e) => {
                  if (mode !== 'read') return
                  e.stopPropagation()
                }}
                title={
                  ann.comment
                    ? `备注：${ann.comment}（点击选中，按 Delete 删除）`
                    : isUnderline
                      ? '点击选中下划线（可改色 / 备注 / 按 Delete 删除）'
                      : '点击选中高亮（可改色 / 备注 / 按 Delete 删除）'
                }
                style={{
                  left: `${r.x * 100}%`,
                  top: `${r.y * 100}%`,
                  width: `${r.w * 100}%`,
                  height: `${Math.max(r.h * 100, 1.4)}%`,
                  backgroundColor: isUnderline
                    ? isSelected
                      ? 'rgba(56, 189, 248, 0.14)'
                      : 'transparent'
                    : HIGHLIGHT_STYLES[ann.color] || HIGHLIGHT_STYLES.yellow,
                  ...(ann.type === 'region' ? { border: '1.5px dashed rgba(139, 92, 246, 0.85)' } : {})
                }}
                className={`absolute select-none transition rounded-[2px] ${
                  mode === 'read' ? 'pointer-events-auto cursor-pointer hover:brightness-95' : 'pointer-events-none'
                } ${isUnderline ? 'hover:bg-sky-400/10' : ''} ${
                  isSelected ? 'ring-2 ring-obsidian-accent shadow-sm' : ''
                }`}
              >
                {isUnderline && (
                  <span
                    style={{ backgroundColor: accentHex }}
                    className="pointer-events-none absolute left-0 right-0 bottom-0 h-[2.5px] rounded-full"
                  />
                )}
                {i === 0 && ann.comment && (
                  <span
                    className="absolute -top-2 -right-2 w-4 h-4 rounded-full bg-obsidian-accent text-white text-[9px] flex items-center justify-center shadow"
                    title={ann.comment}
                  >
                    💬
                  </span>
                )}
              </div>
            ))
          })}
        </div>

        {/* Word-like TRUE In-Place Text Editing Layer */}
        {mode === 'edit' && (
          <div className="absolute inset-0 z-10">
            {textBlocks.map((b) => {
              const isCurrent = isEditingThisPage && inlineEdit.block.id === b.id
              if (isCurrent) return null
              return (
                <div
                  key={b.id}
                  onClick={(e) => {
                    e.stopPropagation()
                    onClickEditBlock(b)
                  }}
                  title="点击直接在页面原位编辑文字（像 Word 一样修改内容/字号/颜色）"
                  style={{
                    left: `${b.rect.x * 100}%`,
                    top: `${b.rect.y * 100}%`,
                    width: `${b.rect.w * 100}%`,
                    height: `${b.rect.h * 100}%`
                  }}
                  className="absolute border border-dashed border-sky-500/45 hover:border-sky-500 hover:bg-sky-500/10 cursor-text transition rounded-[2px]"
                />
              )
            })}

            {/* Active Word-like In-Place Rich-Text Editor right on top of the PDF text */}
            {isEditingThisPage && (
              <InlineRichBlockEditor
                inlineEdit={inlineEdit}
                scale={scale}
                displayW={displayW}
                displayH={displayH}
                onChangeInlineEdit={onChangeInlineEdit}
                onCommitInlineEdit={onCommitInlineEdit}
              />
            )}
          </div>
        )}

        {/* Floating Click-Anywhere Text Box Inserter */}
        {isTextBoxOnThisPage && (
          <div
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            style={{
              left: `${floatingTextBox.rect.x * 100}%`,
              top: `${floatingTextBox.rect.y * 100}%`,
              width: `${floatingTextBox.rect.w * 100}%`,
              minWidth: 140
            }}
            className="absolute z-30"
          >
            {/* Clean Floating Formatting Bar (Word / Acrobat style, zero Save button) */}
            <div
              style={{ top: -40 }}
              onMouseDown={(e) => e.preventDefault()}
              className="absolute left-0 z-30 flex items-center gap-1 px-2 py-1 rounded-lg bg-obsidian-secondary border border-obsidian-border shadow-xl text-xs text-obsidian-text whitespace-nowrap"
            >
              <button
                onMouseDown={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  const startX = e.clientX
                  const startY = e.clientY
                  const orig = { ...floatingTextBox.rect }
                  const onMove = (ev: MouseEvent) => {
                    const dx = (ev.clientX - startX) / Math.max(1, displayW)
                    const dy = (ev.clientY - startY) / Math.max(1, displayH)
                    onChangeTextBox({
                      ...floatingTextBox,
                      rect: {
                        ...orig,
                        x: Math.max(0.005, Math.min(0.95 - orig.w, orig.x + dx)),
                        y: Math.max(0.005, Math.min(0.95, orig.y + dy))
                      }
                    })
                  }
                  const onUp = () => {
                    window.removeEventListener('mousemove', onMove)
                    window.removeEventListener('mouseup', onUp)
                  }
                  window.addEventListener('mousemove', onMove)
                  window.addEventListener('mouseup', onUp)
                }}
                title="按住拖动文本框位置"
                className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted cursor-move"
              >
                <Move size={12} />
              </button>
              <div className="h-3.5 w-px bg-obsidian-border" />
              <button
                onClick={() =>
                  onChangeTextBox({ ...floatingTextBox, fontSize: Math.max(7, floatingTextBox.fontSize - 1) })
                }
                className="px-1.5 py-0.5 rounded bg-obsidian-bg border border-obsidian-border hover:bg-obsidian-hover font-mono text-[11px]"
              >
                A-
              </button>
              <span className="w-7 text-center font-mono text-[11px]">{floatingTextBox.fontSize}</span>
              <button
                onClick={() =>
                  onChangeTextBox({ ...floatingTextBox, fontSize: Math.min(48, floatingTextBox.fontSize + 1) })
                }
                className="px-1.5 py-0.5 rounded bg-obsidian-bg border border-obsidian-border hover:bg-obsidian-hover font-mono text-[11px]"
              >
                A+
              </button>
              <div className="h-3.5 w-px bg-obsidian-border" />
              <button
                onClick={() => onChangeTextBox({ ...floatingTextBox, bold: !floatingTextBox.bold })}
                className={`p-1 rounded ${
                  floatingTextBox.bold ? 'bg-obsidian-accent text-white' : 'hover:bg-obsidian-hover'
                }`}
              >
                <Bold size={12} />
              </button>
              <button
                onClick={() => onChangeTextBox({ ...floatingTextBox, italic: !floatingTextBox.italic })}
                className={`p-1 rounded ${
                  floatingTextBox.italic ? 'bg-obsidian-accent text-white' : 'hover:bg-obsidian-hover'
                }`}
              >
                <Italic size={12} />
              </button>
              <div className="h-3.5 w-px bg-obsidian-border" />
              {WORD_TEXT_COLORS.map((c) => (
                <button
                  key={c}
                  onClick={() => onChangeTextBox({ ...floatingTextBox, color: c })}
                  style={{ backgroundColor: c }}
                  className={`w-3.5 h-3.5 rounded-full border border-white/40 ${
                    floatingTextBox.color === c ? 'ring-2 ring-obsidian-accent scale-110' : ''
                  }`}
                />
              ))}
              <input
                type="color"
                value={floatingTextBox.color}
                onChange={(e) => onChangeTextBox({ ...floatingTextBox, color: e.target.value })}
                title="自定义颜色"
                className="w-4 h-4 rounded cursor-pointer border border-obsidian-border bg-transparent p-0"
              />
              {floatingTextBox.saving && <Loader2 size={12} className="animate-spin text-obsidian-accent ml-1" />}
            </div>

            {/* Live Transparent Input Box */}
            <div className="border-[1.5px] border-sky-500 bg-white/85 rounded-[2px] shadow-sm relative">
              <textarea
                autoFocus
                rows={2}
                value={floatingTextBox.text}
                onChange={(e) => onChangeTextBox({ ...floatingTextBox, text: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation()
                    onChangeTextBox(null)
                  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'enter') {
                    e.preventDefault()
                    onCommitTextBox()
                  }
                }}
                placeholder="输入要添加的文字（点击外部自动写入 PDF，Esc 取消）..."
                style={{
                  fontSize: `${Math.max(9, floatingTextBox.fontSize * scale)}px`,
                  lineHeight: 1.3,
                  color: floatingTextBox.color,
                  fontWeight: floatingTextBox.bold ? 700 : 400,
                  fontStyle: floatingTextBox.italic ? 'italic' : 'normal',
                  fontFamily: FONT_STACKS.sans
                }}
                className="w-full bg-transparent outline-none px-1.5 py-1 resize min-h-[34px] placeholder:text-slate-400 placeholder:text-[11px]"
              />
            </div>
          </div>
        )}

        {/* Codex Region Selection Marquee */}
        {activeDragNorm && (
          <div
            style={{
              left: `${activeDragNorm.x * 100}%`,
              top: `${activeDragNorm.y * 100}%`,
              width: `${activeDragNorm.w * 100}%`,
              height: `${activeDragNorm.h * 100}%`
            }}
            className="absolute z-20 border-2 border-obsidian-accent bg-obsidian-accent/15 pointer-events-none rounded-sm"
          />
        )}

        {/* Page badge */}
        <div className="absolute bottom-2 right-2.5 px-2 py-0.5 rounded bg-black/55 text-white text-[11px] pointer-events-none">
          {pageNum}
        </div>
      </div>
    )
  }
)

export const PdfViewerPane: React.FC = () => {
  const {
    vaultPath,
    activePdfPath,
    activePdfMeta,
    pdfReloadNonce,
    currentPage,
    totalPages,
    annotations,
    jumpToPageRequest,
    setCurrentPage,
    setTotalPages,
    setScrollRatio,
    requestJumpToPage,
    addAnnotation,
    updateAnnotation,
    deleteAnnotation,
    appendToCurrentPaperNote,
    sendToWebAi,
    sendToApiChat,
    sendToCodex,
    sendToAgy,
    sendPdfFileToAi,
    bumpPdfReload,
    recordPdfEditUndo,
    registerInlineSaveHandler,
    detachPane,
    togglePaneVisible,
    rightTab,
    lastAiTab,
    settings,
    showToast
  } = useAppStore()

  const enabledAiTabs = (
    settings.enabledRightTabs && settings.enabledRightTabs.length > 0
      ? settings.enabledRightTabs
      : ['agy', 'codex', 'api', 'gemini', 'deepseek', 'claude', 'chatgpt', 'notes']
  ).filter(
    (t): t is AiTabTarget =>
      t === 'agy' ||
      t === 'gemini' ||
      t === 'deepseek' ||
      t === 'claude' ||
      t === 'chatgpt' ||
      t === 'codex' ||
      t === 'api'
  )

  const activeAiTarget: AiTabTarget = settings.geminiEdgeBridge
    ? 'gemini'
    : (rightTab === 'agy' ||
          rightTab === 'gemini' ||
          rightTab === 'deepseek' ||
          rightTab === 'claude' ||
          rightTab === 'chatgpt' ||
          rightTab === 'codex' ||
          rightTab === 'api') &&
        enabledAiTabs.includes(rightTab)
      ? rightTab
      : enabledAiTabs.includes(lastAiTab)
        ? lastAiTab
        : enabledAiTabs[0] || 'api'
  const activeAiLabel =
    activeAiTarget === 'agy'
      ? 'AGY'
      : activeAiTarget === 'gemini'
        ? 'Gemini'
        : activeAiTarget === 'deepseek'
          ? 'DeepSeek'
          : activeAiTarget === 'claude'
            ? 'Claude'
            : activeAiTarget === 'chatgpt'
              ? 'GPT'
              : activeAiTarget === 'codex'
                ? 'Codex'
                : 'API'
  const askActiveAi = async (prompt: string, imageBase64?: string, page?: number, draftOnly = false) => {
    if (activeAiTarget === 'api') {
      sendToApiChat(prompt, imageBase64, page, draftOnly)
    } else if (activeAiTarget === 'codex') {
      sendToCodex(prompt, imageBase64, undefined, page, draftOnly)
    } else if (activeAiTarget === 'agy') {
      sendToAgy(prompt, imageBase64, undefined, page, draftOnly)
    } else {
      await sendToWebAi(activeAiTarget, prompt, imageBase64, draftOnly)
    }
  }

  const scrollRef = useRef<HTMLDivElement>(null)
  const selPopRef = useRef<HTMLDivElement>(null)
  const annPopRef = useRef<HTMLDivElement>(null)
  const loadedPdfPathRef = useRef<string | null>(null)
  const pendingReadingPosition = useRef<{ path: string; page: number; ratio: number } | null>(null)

  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null)
  const [loadingPdf, setLoadingPdf] = useState(false)
  const [basePageSize, setBasePageSize] = useState({ width: 612, height: 792 })

  const [scale, setScale] = useState(1.2)
  const [renderScale, setRenderScale] = useState(1.2)
  const [zoomHudVisible, setZoomHudVisible] = useState(false)
  const zoomHudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingZoomAnchorRef = useRef<{
    relX: number
    relY: number
    prevScale: number
    prevScrollLeft: number
    prevScrollTop: number
  } | null>(null)
  const scaleRef = useRef(scale)
  scaleRef.current = scale

  const [pageInput, setPageInput] = useState('1')
  const [mode, setMode] = useState<InteractionMode>('read')

  // Browser-style Middle-Click Auto-Scroll (click middle button -> move mouse around -> click/Esc to exit)
  const [autoScroll, setAutoScroll] = useState<AutoScrollState | null>(null)
  const autoScrollRef = useRef<AutoScrollState | null>(null)
  autoScrollRef.current = autoScroll
  const mousePosRef = useRef({ x: 0, y: 0 })

  const [selPop, setSelPop] = useState<SelectionPopover | null>(null)
  const [annInspector, setAnnInspector] = useState<HighlightInspectorState | null>(null)
  const [regionAsk, setRegionAsk] = useState<RegionAskState | null>(null)

  const [editBlocksByPage, setEditBlocksByPage] = useState<Record<number, PdfTextBlock[]>>({})
  const [inlineEdit, setInlineEdit] = useState<InlineEditState | null>(null)
  const inlineEditRef = useRef<InlineEditState | null>(null)
  inlineEditRef.current = inlineEdit

  const [floatingTextBox, setFloatingTextBox] = useState<FloatingTextBoxState | null>(null)
  const floatingTextBoxRef = useRef<FloatingTextBoxState | null>(null)
  floatingTextBoxRef.current = floatingTextBox

  const pdfFileName = activePdfPath ? activePdfPath.split(/[\\/]/).pop() || 'paper.pdf' : ''

  useEffect(() => {
    setPageInput(String(currentPage))
  }, [currentPage])

  // Debounce high-DPI canvas redraw so rapid Ctrl+Wheel zoom stays silky smooth on GPU without mid-scroll stutter
  useEffect(() => {
    const t = setTimeout(() => setRenderScale(scale), 200)
    return () => clearTimeout(t)
  }, [scale])

  // Apply zoom scroll anchor synchronously BEFORE browser paint (eliminates 1-frame jump/twitch!)
  useLayoutEffect(() => {
    const anchor = pendingZoomAnchorRef.current
    const el = scrollRef.current
    if (!anchor || !el) return
    pendingZoomAnchorRef.current = null
    const ratio = scale / anchor.prevScale
    const prevContentLeft = Math.max(0, (el.clientWidth - basePageSize.width * anchor.prevScale) / 2)
    const nextContentLeft = Math.max(0, (el.clientWidth - basePageSize.width * scale) / 2)
    const contentX = anchor.prevScrollLeft + anchor.relX - prevContentLeft
    const nextScrollLeft = contentX * ratio + nextContentLeft - anchor.relX
    const nextScrollTop = (anchor.prevScrollTop + anchor.relY) * ratio - anchor.relY
    el.scrollLeft = Math.max(0, nextScrollLeft)
    el.scrollTop = Math.max(0, nextScrollTop)
  }, [scale, basePageSize.width])

  // Keyboard Delete / Backspace to delete currently selected highlight/underline/note, Esc to dismiss popovers
  useEffect(() => {
    if (!annInspector && !selPop) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAnnInspector(null)
        setSelPop(null)
        window.getSelection()?.removeAllRanges()
        return
      }
      if (!annInspector) return
      if (e.key !== 'Delete' && e.key !== 'Backspace') return
      const activeEl = document.activeElement as HTMLElement | null
      const inEditable =
        activeEl &&
        (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.isContentEditable)
      if (inEditable) return
      e.preventDefault()
      const targetId = annInspector.annotation.id
      setAnnInspector(null)
      void deleteAnnotation(targetId).then(() => {
        showToast('已删除该批注（Ctrl+Z 可撤回）', 'info')
      })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [annInspector, selPop, deleteAnnotation, showToast])

  // Browser-style Middle-Click Auto-Scroll RAF loop
  useEffect(() => {
    if (!autoScroll) return
    let rafId = 0

    const onMouseMove = (e: MouseEvent) => {
      mousePosRef.current = { x: e.clientX, y: e.clientY }
    }
    const onMouseDown = (e: MouseEvent) => {
      // Any mouse click exits auto-scroll
      e.preventDefault()
      setAutoScroll(null)
    }

    const tick = () => {
      const anchor = autoScrollRef.current
      const el = scrollRef.current
      if (anchor && el) {
        const dx = mousePosRef.current.x - anchor.originX
        const dy = mousePosRef.current.y - anchor.originY
        const deadzone = 10
        if (Math.abs(dx) > deadzone) {
          const sign = Math.sign(dx)
          const mag = Math.abs(dx) - deadzone
          el.scrollLeft += sign * (mag * 0.14 + (mag * mag) * 0.0008)
        }
        if (Math.abs(dy) > deadzone) {
          const sign = Math.sign(dy)
          const mag = Math.abs(dy) - deadzone
          el.scrollTop += sign * (mag * 0.14 + (mag * mag) * 0.0008)
        }
      }
      rafId = requestAnimationFrame(tick)
    }

    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mousedown', onMouseDown, true)
    rafId = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mousedown', onMouseDown, true)
    }
  }, [autoScroll])

  // Auto-dismiss Selection Popover & Highlight Inspector when clicking outside or clearing selection
  useEffect(() => {
    const onMouseDownOutside = (e: MouseEvent) => {
      const target = e.target as Node
      if (selPop && selPopRef.current && !selPopRef.current.contains(target)) {
        setSelPop(null)
      }
      if (annInspector && annPopRef.current && !annPopRef.current.contains(target)) {
        setAnnInspector(null)
      }
    }

    const onSelectionChange = () => {
      if (!selPop) return
      // Don't close if user is typing inside the popover's comment box
      if (selPopRef.current && selPopRef.current.contains(document.activeElement)) return
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        setSelPop(null)
      }
    }

    document.addEventListener('mousedown', onMouseDownOutside)
    document.addEventListener('selectionchange', onSelectionChange)
    return () => {
      document.removeEventListener('mousedown', onMouseDownOutside)
      document.removeEventListener('selectionchange', onSelectionChange)
    }
  }, [selPop, annInspector])

  // Commit ONLY modified (dirty) lines so untouched lines keep 100% original PDF vector glyphs!
  const commitInlineEdit = useCallback(async (): Promise<boolean> => {
    const cur = inlineEditRef.current
    if (!cur || !activePdfPath) return false
    if (cur.dirtyLineIds.length === 0) {
      setInlineEdit(null)
      return false
    }

    setInlineEdit((prev) => (prev ? { ...prev, saving: true } : null))
    try {
      const dirtyPayloads: EditedPdfLinePayload[] = cur.lines
        .filter((ln) => cur.dirtyLineIds.includes(ln.id))
        .map((ln) => ({
          rect: ln.rect,
          newText: cur.lineTextMap[ln.id] ?? ln.text,
          newHtml: cur.lineHtmlMap[ln.id] ?? ln.html,
          fontSize: cur.lineFontSizeMap[ln.id] ?? ln.fontSize,
          color: cur.lineColorMap[ln.id] ?? ln.color,
          fontFamily: cur.block.fontFamily || 'serif'
        }))

      await window.paperApi.sidecar.editLines({
        pdfPath: activePdfPath,
        page: cur.block.page,
        lines: dirtyPayloads,
        vaultRoot: vaultPath || undefined
      })
      recordPdfEditUndo()
      setInlineEdit(null)
      setEditBlocksByPage({})
      bumpPdfReload()
      return true
    } catch (err) {
      setInlineEdit((prev) => (prev ? { ...prev, saving: false } : null))
      showToast(`PDF 文字修改保存失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
      return false
    }
  }, [activePdfPath, vaultPath, bumpPdfReload, showToast])

  const commitTextBox = useCallback(async (): Promise<boolean> => {
    const cur = floatingTextBoxRef.current
    if (!cur || !activePdfPath) return false
    if (!cur.text.trim()) {
      setFloatingTextBox(null)
      return false
    }
    setFloatingTextBox((prev) => (prev ? { ...prev, saving: true } : null))
    try {
      await window.paperApi.sidecar.addTextBox({
        pdfPath: activePdfPath,
        page: cur.page,
        rect: cur.rect,
        text: cur.text,
        fontSize: cur.fontSize,
        color: cur.color,
        fontFamily: 'sans',
        bold: cur.bold,
        italic: cur.italic
      })
      recordPdfEditUndo()
      setFloatingTextBox(null)
      setEditBlocksByPage({})
      bumpPdfReload()
      showToast('已写入文本框（可按 Ctrl+Z 撤回）', 'success')
      return true
    } catch (err) {
      setFloatingTextBox((prev) => (prev ? { ...prev, saving: false } : null))
      showToast(`添加文本框失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
      return false
    }
  }, [activePdfPath, recordPdfEditUndo, bumpPdfReload, showToast])

  const handlePlaceTextBox = useCallback(
    async (pageNum: number, normX: number, normY: number) => {
      if (floatingTextBoxRef.current) {
        await commitTextBox()
      }
      setFloatingTextBox({
        page: pageNum,
        rect: {
          x: normX,
          y: normY,
          w: Math.min(0.38, Math.max(0.18, 0.96 - normX)),
          h: 0.06
        },
        text: '',
        fontSize: 11,
        color: '#dc2626',
        bold: false,
        italic: false,
        saving: false
      })
    },
    [commitTextBox]
  )

  useEffect(() => {
    const handler = inlineEdit ? commitInlineEdit : floatingTextBox ? commitTextBox : null
    registerInlineSaveHandler(handler)
    return () => registerInlineSaveHandler(null)
  }, [inlineEdit, floatingTextBox, commitInlineEdit, commitTextBox, registerInlineSaveHandler])

  const applyZoom = useCallback(
    (nextScaleRaw: number, anchorClientX?: number, anchorClientY?: number) => {
      const prevScale = scaleRef.current
      const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, +nextScaleRaw.toFixed(3)))
      if (Math.abs(nextScale - prevScale) < 0.002) return

      setZoomHudVisible(true)
      if (zoomHudTimerRef.current) clearTimeout(zoomHudTimerRef.current)
      zoomHudTimerRef.current = setTimeout(() => setZoomHudVisible(false), 950)

      const el = scrollRef.current
      if (el) {
        const rect = el.getBoundingClientRect()
        const relX = anchorClientX !== undefined ? anchorClientX - rect.left : el.clientWidth / 2
        const relY = anchorClientY !== undefined ? anchorClientY - rect.top : el.clientHeight / 2
        pendingZoomAnchorRef.current = {
          relX,
          relY,
          prevScale,
          prevScrollLeft: el.scrollLeft,
          prevScrollTop: el.scrollTop
        }
      }
      setScale(nextScale)
    },
    []
  )

  const fitWidth = useCallback(() => {
    const el = scrollRef.current
    if (!el || basePageSize.width <= 0) return
    applyZoom(Math.max(240, el.clientWidth - 40) / basePageSize.width)
  }, [basePageSize.width, applyZoom])

  const fitPage = useCallback(() => {
    const el = scrollRef.current
    if (!el || basePageSize.width <= 0 || basePageSize.height <= 0) return
    const availW = Math.max(240, el.clientWidth - 40)
    const availH = Math.max(240, el.clientHeight - 36)
    applyZoom(Math.min(availW / basePageSize.width, availH / basePageSize.height))
  }, [basePageSize, applyZoom])

  // Native non-passive Ctrl+Wheel PDF zoom listener
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        e.stopPropagation()
        const clampedDelta = Math.max(-180, Math.min(180, e.deltaY))
        const factor = Math.exp(-clampedDelta * 0.0018)
        applyZoom(scaleRef.current * factor, e.clientX, e.clientY)
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [applyZoom])

  // Esc exits auto-scroll / popovers / inline edit / edit&region mode + PageUp/PageDown/Home/End nav
  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null): boolean => {
      const el = target as HTMLElement | null
      if (!el) return false
      const tag = el.tagName
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (autoScrollRef.current) {
          setAutoScroll(null)
          return
        }
        if (floatingTextBoxRef.current) {
          setFloatingTextBox(null)
          return
        }
        if (inlineEditRef.current) {
          setInlineEdit(null)
          return
        }
        if (regionAsk) {
          setRegionAsk(null)
          return
        }
        if (annInspector) {
          setAnnInspector(null)
          return
        }
        if (selPop) {
          window.getSelection()?.removeAllRanges()
          setSelPop(null)
          return
        }
        if (mode !== 'read') {
          setMode('read')
          return
        }
        return
      }

      if (regionAsk?.crop?.imageBase64 && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        const el = e.target as HTMLInputElement | HTMLTextAreaElement | null
        const hasInputSelection =
          el &&
          (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') &&
          typeof el.selectionStart === 'number' &&
          typeof el.selectionEnd === 'number' &&
          el.selectionStart !== el.selectionEnd
        const hasDocSelection = Boolean(window.getSelection()?.toString())
        if (!hasInputSelection && !hasDocSelection) {
          e.preventDefault()
          const imgData = regionAsk.crop.imageBase64
          void window.paperApi.ui.copyImageToClipboard(imgData).then((ok) => {
            if (ok) {
              setRegionAsk(null)
              showToast('已复制框选截图，直接 Ctrl+V 粘贴（粘贴到笔记后自动清缓存）', 'success')
            } else {
              showToast('复制截图失败', 'error')
            }
          })
          return
        }
      }

      if (isTypingTarget(e.target)) return
      if (!activePdfPath || totalPages <= 0) return

      if (e.key === 'PageDown') {
        e.preventDefault()
        requestJumpToPage(Math.min(totalPages, currentPage + 1))
      } else if (e.key === 'PageUp') {
        e.preventDefault()
        requestJumpToPage(Math.max(1, currentPage - 1))
      } else if (e.key === 'Home') {
        e.preventDefault()
        requestJumpToPage(1)
      } else if (e.key === 'End') {
        e.preventDefault()
        requestJumpToPage(totalPages)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activePdfPath, totalPages, currentPage, regionAsk, annInspector, selPop, mode, requestJumpToPage])

  // Load PDF bytes from Electron main via IPC (seamless hot-reload when same PDF is saved/undone!)
  useEffect(() => {
    if (!activePdfPath) {
      loadedPdfPathRef.current = null
      pendingReadingPosition.current = null
      setPdfDoc(null)
      return
    }
    const isSameDocReload = loadedPdfPathRef.current === activePdfPath
    if (!isSameDocReload) {
      const { currentPage, scrollRatio } = useAppStore.getState()
      pendingReadingPosition.current = { path: activePdfPath, page: currentPage, ratio: scrollRatio }
    }
    let cancelled = false
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null

    async function load() {
      if (!isSameDocReload) {
        setLoadingPdf(true)
        setSelPop(null)
        setAnnInspector(null)
        setRegionAsk(null)
        setInlineEdit(null)
      }
      setEditBlocksByPage({})
      try {
        const bytes = await window.paperApi.vault.readPdfBytes(activePdfPath!)
        if (cancelled) return
        const task = pdfjsLib.getDocument({ data: bytes })
        loadedDoc = await task.promise
        if (cancelled) {
          loadedDoc.destroy()
          return
        }

        if (!isSameDocReload) {
          const firstPage = await loadedDoc.getPage(1)
          const vp1 = firstPage.getViewport({ scale: 1 })
          if (cancelled) return
          setBasePageSize({ width: vp1.width, height: vp1.height })

          if (scrollRef.current && vp1.width > 0) {
            const availW = Math.max(300, scrollRef.current.clientWidth - 40)
            const ideal = Math.max(0.75, Math.min(1.45, +(availW / vp1.width).toFixed(2)))
            setScale(ideal)
            setRenderScale(ideal)
          }
          loadedPdfPathRef.current = activePdfPath
        }

        setPdfDoc(loadedDoc)
        setTotalPages(loadedDoc.numPages)
      } catch (err) {
        showToast(`PDF 加载失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
      } finally {
        if (!cancelled && !isSameDocReload) setLoadingPdf(false)
      }
    }

    load()
    return () => {
      cancelled = true
      loadedDoc?.destroy()
    }
  }, [activePdfPath, pdfReloadNonce])

  useLayoutEffect(() => {
    const position = pendingReadingPosition.current
    const scroll = scrollRef.current
    if (!pdfDoc || loadingPdf || !scroll || !position || position.path !== activePdfPath ||
        loadedPdfPathRef.current !== activePdfPath) return
    const target = scroll.querySelector<HTMLElement>(`[data-page-num="${position.page}"]`)
    if (!target) return
    pendingReadingPosition.current = null
    if (position.ratio > 0) {
      scroll.scrollTop = position.ratio * Math.max(0, scroll.scrollHeight - scroll.clientHeight)
    } else if (position.page > 1) {
      scroll.scrollTop += target.getBoundingClientRect().top - scroll.getBoundingClientRect().top
    }
  }, [activePdfPath, loadingPdf, pdfDoc])

  // Load PyMuPDF text blocks for current page when Word-like Edit mode is active
  useEffect(() => {
    if (mode !== 'edit' || !activePdfPath) return
    if (editBlocksByPage[currentPage]) return
    window.paperApi.sidecar
      .textBlocks(activePdfPath, currentPage)
      .then((res) => {
        setEditBlocksByPage((prev) => ({ ...prev, [currentPage]: res.blocks }))
      })
      .catch((err) => {
        showToast(`解析文本块失败: ${err instanceof Error ? err.message : err}`, 'error')
      })
  }, [mode, activePdfPath, currentPage, editBlocksByPage])

  useEffect(() => {
    if (!jumpToPageRequest || !scrollRef.current) return
    const target = scrollRef.current.querySelector(`[data-page-num="${jumpToPageRequest.page}"]`)
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' })
      setCurrentPage(jumpToPageRequest.page)
    }
  }, [jumpToPageRequest])

  const handleScroll = () => {
    const el = scrollRef.current
    if (!el) return
    const max = el.scrollHeight - el.clientHeight
    if (max > 0) {
      setScrollRatio(el.scrollTop / max)
    }
  }

  // Trigger browser-style middle-click auto-scroll
  const handleContainerMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button === 1) {
      e.preventDefault()
      if (autoScroll) {
        setAutoScroll(null)
      } else {
        mousePosRef.current = { x: e.clientX, y: e.clientY }
        setAutoScroll({ originX: e.clientX, originY: e.clientY })
      }
    }
  }

  const handlePageVisible = useCallback(
    (p: number) => {
      setCurrentPage(p)
    },
    [setCurrentPage]
  )

  const handleSelectText = useCallback(
    (pageNum: number, text: string, rects: NormRect[], rangeRect: DOMRect) => {
      setAnnInspector(null)
      const popWidth = 360
      const centerX = rangeRect.left + rangeRect.width / 2
      const anchorX = Math.min(window.innerWidth - popWidth - 16, Math.max(16, centerX - popWidth / 2))
      // Place strictly above the top edge of the selection unless near the top of the viewport, then flip strictly below
      const preferAbove = rangeRect.top >= 180
      const placement: 'above' | 'below' = preferAbove ? 'above' : 'below'
      const anchorY = preferAbove ? rangeRect.top - 12 : rangeRect.bottom + 12

      setSelPop({
        page: pageNum,
        text,
        rects,
        anchorX,
        anchorY,
        placement
      })
    },
    []
  )

  const handleClickAnnotation = useCallback((ann: PdfAnnotation, targetRect: DOMRect) => {
    setSelPop(null)
    const popWidth = 320
    const centerX = targetRect.left + targetRect.width / 2
    const anchorX = Math.min(window.innerWidth - popWidth - 16, Math.max(16, centerX - popWidth / 2))
    const preferBelow = window.innerHeight - targetRect.bottom >= 230
    const placement: 'above' | 'below' = preferBelow ? 'below' : 'above'
    const anchorY = preferBelow ? targetRect.bottom + 10 : targetRect.top - 10

    setAnnInspector({
      annotation: ann,
      anchorX,
      anchorY,
      placement,
      commentDraft: ann.comment || ''
    })
  }, [])

  const handleQuickHighlight = async (
    type: 'highlight' | 'underline' | 'note',
    color: HighlightColor,
    comment?: string,
    translation?: string
  ) => {
    if (!selPop || !activePdfPath) return
    const ann: PdfAnnotation = {
      id: `ann_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      pdfPath: activePdfPath,
      page: selPop.page,
      type,
      color,
      rects: selPop.rects,
      selectedText: selPop.text,
      comment,
      translation,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
    await addAnnotation(ann)
    window.getSelection()?.removeAllRanges()
    setSelPop(null)
    showToast('已添加批注（按 Ctrl+S 同步写入 PDF）', 'success')
  }

  const handleQuickTranslate = async () => {
    if (!selPop) return
    setSelPop({ ...selPop, translating: true })
    try {
      const result = await window.paperApi.ai.quickTranslate(selPop.text, activePdfMeta?.title || pdfFileName)
      setSelPop((prev) => (prev ? { ...prev, translating: false, translation: result } : null))
    } catch (err) {
      setSelPop((prev) =>
        prev
          ? {
              ...prev,
              translating: false,
              translation: `⚠ ${err instanceof Error ? err.message : String(err)}`
            }
          : null
      )
    }
  }

  const handleRegionSelected = useCallback(
    async (pageNum: number, rect: NormRect) => {
      if (!activePdfPath) return
      setSelPop(null)
      setAnnInspector(null)
      setRegionAsk({ pdfPath: activePdfPath, page: pageNum, rect, loading: true, prompt: '' })
      try {
        const crop = await window.paperApi.sidecar.cropRegion({
          pdfPath: activePdfPath,
          page: pageNum,
          rect,
          vaultRoot: vaultPath || undefined
        })
        setRegionAsk((prev) => (prev?.rect === rect ? { ...prev, loading: false, crop } : prev))
      } catch (err) {
        setRegionAsk((prev) => prev?.rect === rect
          ? { ...prev, loading: false, error: err instanceof Error ? err.message : String(err) }
          : prev)
      }
    },
    [activePdfPath, vaultPath]
  )

  const buildRegionPrompt = (question: string): string => {
    // Zero unsolicited boilerplate — send ONLY what the user explicitly typed (or "" for pure image!)
    return question.trim()
  }

  const commitPageJump = () => {
    const num = parseInt(pageInput, 10)
    if (!isNaN(num) && totalPages > 0) {
      requestJumpToPage(Math.max(1, Math.min(totalPages, num)))
    } else {
      setPageInput(String(currentPage))
    }
  }

  const pagesArray = pdfDoc ? Array.from({ length: pdfDoc.numPages }, (_, i) => i + 1) : []

  return (
    <div className="h-full flex flex-col bg-obsidian-bg overflow-hidden relative">
      {/* Minimalist Toolbar — zero clutter, zoom scale displays on-demand via Zoom HUD */}
      <div className="h-10 shrink-0 bg-obsidian-secondary border-b border-obsidian-border px-2.5 flex items-center justify-between gap-2 text-xs">
        {/* Icon-only Mode Switcher + Send Paper */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center gap-0.5 bg-obsidian-bg p-0.5 rounded-lg border border-obsidian-border">
            <button
              onClick={async () => {
                if (inlineEditRef.current) await commitInlineEdit()
                if (floatingTextBoxRef.current) await commitTextBox()
                setMode('read')
              }}
              title="阅读与划词批注（Ctrl+滚轮缩放 · 中键滚屏 · Alt+拖拽框选）"
              className={`p-1.5 rounded-md transition ${
                mode === 'read' ? 'bg-obsidian-accent text-white' : 'text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-hover'
              }`}
            >
              <MousePointer2 size={14} />
            </button>
            <button
              onClick={async () => {
                if (floatingTextBoxRef.current) await commitTextBox()
                setMode('region')
                setInlineEdit(null)
              }}
              title="框选区域截图发给 AI (Esc 退出)"
              className={`p-1.5 rounded-md transition ${
                mode === 'region' ? 'bg-obsidian-accent text-white' : 'text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-hover'
              }`}
            >
              <BoxSelect size={14} />
            </button>
            <button
              onClick={async () => {
                if (inlineEditRef.current) await commitInlineEdit()
                setMode('textbox')
              }}
              title="文本框：点选页面任意位置添加文字 (Ctrl+Z 撤回 / Esc 退出)"
              className={`p-1.5 rounded-md transition ${
                mode === 'textbox' ? 'bg-emerald-600 text-white' : 'text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-hover'
              }`}
            >
              <Type size={14} />
            </button>
            <button
              onClick={async () => {
                if (floatingTextBoxRef.current) await commitTextBox()
                setMode('edit')
              }}
              title="原位编辑论文文字 (Ctrl+S 保存 / Esc 退出)"
              className={`p-1.5 rounded-md transition ${
                mode === 'edit' ? 'bg-sky-600 text-white' : 'text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-hover'
              }`}
            >
              <Edit3 size={14} />
            </button>
          </div>

          {(enabledAiTabs.length > 0 || settings.geminiEdgeBridge) && (
            <button
              disabled={!activePdfPath}
              onClick={() => sendPdfFileToAi(activeAiTarget)}
              title={`发送当前论文 PDF 源文件给 ${activeAiLabel}${settings.geminiEdgeBridge ? ' (Edge 桥接)' : ''}`}
              className="p-1.5 rounded-lg bg-obsidian-bg hover:bg-obsidian-hover border border-obsidian-border text-obsidian-accent disabled:opacity-35 transition"
            >
              <Paperclip size={14} />
            </button>
          )}
        </div>

        {/* Compact Page Nav + Fit Width + Window Actions */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            disabled={totalPages <= 0 || currentPage <= 1}
            onClick={() => requestJumpToPage(Math.max(1, currentPage - 1))}
            title="上一页 (PageUp)"
            className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text disabled:opacity-30"
          >
            <ChevronLeft size={15} />
          </button>
          <div className="flex items-center gap-1 text-xs font-mono">
            <input
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              onBlur={commitPageJump}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitPageJump()
              }}
              disabled={totalPages <= 0}
              title="输入页码回车跳转"
              className="w-9 text-center py-0.5 rounded bg-obsidian-bg border border-obsidian-border text-obsidian-text outline-none focus:border-obsidian-accent"
            />
            <span className="text-obsidian-muted">/ {totalPages || '--'}</span>
          </div>
          <button
            disabled={totalPages <= 0 || currentPage >= totalPages}
            onClick={() => requestJumpToPage(Math.min(totalPages, currentPage + 1))}
            title="下一页 (PageDown)"
            className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text disabled:opacity-30"
          >
            <ChevronRight size={15} />
          </button>

          {!IS_DETACHED_WINDOW && (
            <>
              <div className="h-3.5 w-px bg-obsidian-border mx-0.5" />
              <button
                onClick={() => detachPane('pdf')}
                title="分离「原文 PDF」到独立窗口"
                className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-accent"
              >
                <ExternalLink size={13} />
              </button>
              <button
                onClick={() => togglePaneVisible('pdf')}
                title="隐藏此栏"
                className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-rose-400"
              >
                <X size={14} />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Mode Hint Banner */}
      {mode === 'region' && (
        <div className="px-3 py-1.5 bg-obsidian-accent/15 border-b border-obsidian-accent/30 text-xs text-obsidian-accent flex items-center justify-between">
          <span>✨ 框选模式：拖拽画框选中公式、图表或段落进行高清截图提问（按 Esc 退出）</span>
          <button onClick={() => setMode('read')} className="underline ml-2 font-medium">
            退出 (Esc)
          </button>
        </div>
      )}
      {mode === 'textbox' && (
        <div className="px-3 py-1.5 bg-emerald-500/15 border-b border-emerald-500/30 text-xs text-emerald-400 flex items-center justify-between">
          <span>📝 文本框模式：点击页面任意空白或文字旁位置即可放置文本框，点击外部自动写入 PDF，Ctrl+Z 撤回、Esc 退出</span>
          <button
            onClick={async () => {
              if (floatingTextBoxRef.current) await commitTextBox()
              setMode('read')
            }}
            className="underline ml-2 font-medium"
          >
            退出 (Esc)
          </button>
        </div>
      )}
      {mode === 'edit' && (
        <div className="px-3 py-1.5 bg-sky-500/15 border-b border-sky-500/30 text-xs text-sky-400 flex items-center justify-between">
          <span>✏️ Word 原位编辑模式：直接点击论文中的任意段落文字即可在原位修改内容、字号、颜色与粗斜体，Ctrl+S 保存、Esc 退出</span>
          <button
            onClick={() => {
              setInlineEdit(null)
              setMode('read')
            }}
            className="underline ml-2 font-medium"
          >
            退出 (Esc)
          </button>
        </div>
      )}

      {/* Main Scrollable PDF Area */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        data-pane-scroll
        onMouseDown={handleContainerMouseDown}
        onClick={() => {
          if (inlineEditRef.current) {
            commitInlineEdit()
          }
          if (floatingTextBoxRef.current) {
            commitTextBox()
          }
        }}
        className="flex-1 overflow-auto pdf-stage-bg px-4 py-2"
      >
        {!activePdfPath ? (
          <div className="h-full flex flex-col items-center justify-center text-obsidian-muted gap-3 text-center px-6">
            <Highlighter size={36} className="opacity-40" />
            <p className="text-base font-medium text-obsidian-text">在左侧文献库选择一篇 PDF 开始精读</p>
            <p className="text-xs max-w-md leading-relaxed">
              <kbd className="px-1.5 py-0.5 rounded bg-obsidian-tertiary border border-obsidian-border">Ctrl+滚轮</kbd> 缩放 PDF ·{' '}
              <kbd className="px-1.5 py-0.5 rounded bg-obsidian-tertiary border border-obsidian-border">鼠标中键</kbd> 自动平滑滚屏 ·{' '}
              <kbd className="px-1.5 py-0.5 rounded bg-obsidian-tertiary border border-obsidian-border">Ctrl+S</kbd> 保存全部改动
            </p>
          </div>
        ) : loadingPdf ? (
          <div className="h-full flex items-center justify-center gap-2 text-obsidian-muted text-sm">
            <Loader2 size={18} className="animate-spin text-obsidian-accent" />
            <span>正在高清渲染原文 PDF...</span>
          </div>
        ) : (
          pdfDoc &&
          pagesArray.map((pNum) => (
            <PdfPageCanvas
              key={`${activePdfPath}-${pNum}`}
              pdfDoc={pdfDoc}
              pageNum={pNum}
              scale={scale}
              renderScale={renderScale}
              basePageSize={basePageSize}
              mode={mode}
              annotations={annotations.filter((a) => a.page === pNum)}
              selectedAnnotationId={annInspector?.annotation.id || null}
              pendingHighlightRects={selPop && selPop.commentOpen && selPop.page === pNum ? selPop.rects : null}
              pendingHighlightColor={selPop?.commentColor || 'yellow'}
              textBlocks={editBlocksByPage[pNum] || []}
              inlineEdit={inlineEdit}
              floatingTextBox={floatingTextBox}
              onChangeInlineEdit={setInlineEdit}
              onCommitInlineEdit={commitInlineEdit}
              onPlaceTextBox={handlePlaceTextBox}
              onChangeTextBox={setFloatingTextBox}
              onCommitTextBox={commitTextBox}
              onSelectText={handleSelectText}
              onClickAnnotation={handleClickAnnotation}
              onRegionSelected={handleRegionSelected}
              onClickEditBlock={async (block) => {
                if (inlineEditRef.current && inlineEditRef.current.block.id !== block.id) {
                  await commitInlineEdit()
                }
                const lines: PdfTextLine[] =
                  block.lines && block.lines.length > 0
                    ? block.lines
                    : [
                        {
                          id: `${block.id}-l0`,
                          rect: block.rect,
                          text: block.text,
                          html: block.html || block.text,
                          fontSize: block.fontSize,
                          color: block.color || '#111111'
                        }
                      ]
                const lineHtmlMap: Record<string, string> = {}
                const lineTextMap: Record<string, string> = {}
                const lineFontSizeMap: Record<string, number> = {}
                const lineColorMap: Record<string, string> = {}
                lines.forEach((ln) => {
                  lineHtmlMap[ln.id] = ln.html
                  lineTextMap[ln.id] = ln.text
                  lineFontSizeMap[ln.id] = ln.fontSize
                  lineColorMap[ln.id] = ln.color
                })
                setInlineEdit({
                  block,
                  editRect: { ...block.rect },
                  lines,
                  dirtyLineIds: [],
                  lineHtmlMap,
                  lineTextMap,
                  lineFontSizeMap,
                  lineColorMap,
                  draft: block.text,
                  html: block.html || block.text,
                  fontSize: block.fontSize,
                  color: block.color || '#111111',
                  bold: false,
                  italic: false,
                  saving: false
                })
              }}
              onPageVisible={handlePageVisible}
            />
          ))
        )}
      </div>

      {/* Browser-style 4-way Auto-Scroll Anchor Indicator */}
      {autoScroll && (
        <div
          style={{ left: autoScroll.originX - 15, top: autoScroll.originY - 15 }}
          className="fixed z-50 w-[30px] h-[30px] rounded-full bg-obsidian-secondary/90 border-2 border-obsidian-accent shadow-xl flex items-center justify-center pointer-events-none text-obsidian-accent animate-pop-in"
        >
          <Move size={15} />
        </div>
      )}

      {/* Floating Zoom HUD Pill (only appears while actively zooming!) */}
      {zoomHudVisible && (
        <div className="pointer-events-none absolute top-12 right-5 z-30 px-3 py-1 rounded-full bg-obsidian-secondary/95 glass-surface border border-obsidian-accent/60 shadow-xl text-xs font-mono font-semibold text-obsidian-text animate-pop-in">
          {Math.round(scale * 100)}%
        </div>
      )}

      {/* Edge-style Floating Selection Toolbar + Quick Translate Popover */}
      {selPop && (
        <div
          ref={selPopRef}
          style={{
            left: selPop.anchorX,
            top: selPop.anchorY,
            transform: selPop.placement === 'above' ? 'translateY(-100%)' : undefined
          }}
          className="fixed z-40 w-[360px] rounded-xl bg-obsidian-secondary/95 glass-surface border border-obsidian-border shadow-2xl p-2.5 text-xs"
        >
          <div className="flex items-center justify-between gap-1.5 pb-2 border-b border-obsidian-border">
            <div className="flex items-center gap-1.5">
              {(['yellow', 'green', 'blue', 'pink', 'purple'] as HighlightColor[]).map((c) => (
                <button
                  key={c}
                  onClick={() => handleQuickHighlight('highlight', c, undefined, selPop.translation)}
                  title={`高亮 (${c})`}
                  style={{ backgroundColor: UNDERLINE_STYLES[c] }}
                  className="w-5 h-5 rounded-full hover:scale-110 transition ring-1 ring-white/25"
                />
              ))}
              <button
                onClick={() => handleQuickHighlight('underline', 'blue', undefined, selPop.translation)}
                title="下划线"
                className="p-1.5 rounded hover:bg-obsidian-hover text-obsidian-text"
              >
                <Underline size={14} />
              </button>
              <button
                onClick={() => setSelPop({ ...selPop, commentOpen: !selPop.commentOpen })}
                title="添加文字备注"
                className="p-1.5 rounded hover:bg-obsidian-hover text-obsidian-text"
              >
                <MessageSquarePlus size={14} />
              </button>
            </div>

            <div className="flex items-center gap-1">
              <button
                onClick={handleQuickTranslate}
                className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-obsidian-accent hover:bg-obsidian-accentHover text-white font-medium"
              >
                <Languages size={13} />
                <span>秒译</span>
              </button>
              <button
                onClick={() => {
                  window.getSelection()?.removeAllRanges()
                  setSelPop(null)
                }}
                className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-2">
            <button
              onClick={() => {
                const tpl = (settings.selectionAskTemplate ?? '').trim()
                const title = activePdfMeta?.title || pdfFileName
                const prompt = tpl
                  ? tpl
                      .replace(/\{\{title\}\}/g, title)
                      .replace(/\{\{page\}\}/g, String(selPop.page))
                      .replace(/\{\{text\}\}/g, selPop.text)
                  : selPop.text
                askActiveAi(prompt, undefined, selPop.page, true)
                setSelPop(null)
              }}
              className="px-2.5 py-1 rounded-md bg-obsidian-accent hover:bg-obsidian-accentHover text-white text-xs font-medium flex items-center gap-1"
              title={`填入 ${activeAiLabel} 输入框，手动发送`}
            >
              <Sparkles size={12} />
              <span>问 {activeAiLabel}</span>
            </button>
            <button
              onClick={async () => {
                const block = `> ${selPop.text.replace(/\n+/g, '\n> ')}\n>\n> — [[${pdfFileName}#page=${selPop.page}]]${
                  selPop.translation ? `\n\n**译文**：${selPop.translation}` : ''
                }`
                await appendToCurrentPaperNote(block)
                setSelPop(null)
              }}
              className="px-2.5 py-1 rounded-md bg-obsidian-tertiary hover:bg-obsidian-hover border border-obsidian-border text-xs flex items-center gap-1 text-obsidian-accent font-medium"
            >
              <NotebookPen size={12} />
              <span>摘录笔记</span>
            </button>
          </div>

          {selPop.commentOpen && (
            <div className="mt-2 space-y-1.5">
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-obsidian-muted">批注高亮色：</span>
                {(['yellow', 'green', 'blue', 'pink', 'purple'] as HighlightColor[]).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setSelPop({ ...selPop, commentColor: c })}
                    style={{ backgroundColor: UNDERLINE_STYLES[c] }}
                    className={`w-3.5 h-3.5 rounded-full transition ${
                      (selPop.commentColor || 'yellow') === c ? 'ring-2 ring-obsidian-accent scale-110' : 'opacity-70 hover:opacity-100'
                    }`}
                  />
                ))}
              </div>
              <div className="flex gap-1.5">
                <input
                  autoFocus
                  value={selPop.commentDraft || ''}
                  onChange={(e) => setSelPop({ ...selPop, commentDraft: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && selPop.commentDraft?.trim()) {
                      handleQuickHighlight(
                        'highlight',
                        selPop.commentColor || 'yellow',
                        selPop.commentDraft.trim(),
                        selPop.translation
                      )
                    }
                  }}
                  placeholder="输入批注想法，回车保存（对应文字已高亮）..."
                  className="flex-1 px-2.5 py-1.5 rounded-md bg-obsidian-bg border border-obsidian-border text-xs text-obsidian-text outline-none focus:border-obsidian-accent"
                />
                <button
                  onClick={() =>
                    handleQuickHighlight(
                      'highlight',
                      selPop.commentColor || 'yellow',
                      selPop.commentDraft?.trim(),
                      selPop.translation
                    )
                  }
                  className="px-2.5 py-1 rounded-md bg-obsidian-accent text-white"
                >
                  <Check size={14} />
                </button>
              </div>
            </div>
          )}

          {(selPop.translating || selPop.translation) && (
            <div className="mt-2 p-2.5 rounded-md bg-obsidian-bg border border-obsidian-border max-h-48 overflow-y-auto select-text">
              {selPop.translating ? (
                <div className="flex items-center gap-1.5 text-obsidian-muted">
                  <Loader2 size={13} className="animate-spin text-obsidian-accent" />
                  <span>正在学术秒译...</span>
                </div>
              ) : (
                <div className="text-xs text-obsidian-text leading-relaxed whitespace-pre-wrap">
                  {selPop.translation}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Existing Highlight Inspector Popover (click any highlighted text to add/edit comment, recolor, or delete!) */}
      {annInspector && (
        <div
          ref={annPopRef}
          style={{
            left: annInspector.anchorX,
            top: annInspector.anchorY,
            transform: annInspector.placement === 'above' ? 'translateY(-100%)' : undefined
          }}
          className="fixed z-40 w-[320px] rounded-xl bg-obsidian-secondary/95 glass-surface border border-obsidian-accent/60 shadow-2xl p-3 text-xs"
        >
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5">
              {(['yellow', 'green', 'blue', 'pink', 'purple'] as HighlightColor[]).map((c) => (
                <button
                  key={c}
                  onClick={async () => {
                    await updateAnnotation(annInspector.annotation.id, { color: c })
                    setAnnInspector({
                      ...annInspector,
                      annotation: { ...annInspector.annotation, color: c }
                    })
                  }}
                  style={{ backgroundColor: UNDERLINE_STYLES[c] }}
                  className={`w-4 h-4 rounded-full transition ${
                    annInspector.annotation.color === c ? 'ring-2 ring-obsidian-accent scale-110' : 'opacity-75 hover:opacity-100'
                  }`}
                />
              ))}
              <button
                type="button"
                title={annInspector.annotation.type === 'underline' ? '切换为荧光高亮' : '切换为下划线'}
                onClick={async () => {
                  const nextType = annInspector.annotation.type === 'underline' ? 'highlight' : 'underline'
                  await updateAnnotation(annInspector.annotation.id, { type: nextType })
                  setAnnInspector({
                    ...annInspector,
                    annotation: { ...annInspector.annotation, type: nextType }
                  })
                }}
                className={`p-1 rounded border text-[10px] transition ${
                  annInspector.annotation.type === 'underline'
                    ? 'border-obsidian-accent bg-obsidian-accent/15 text-obsidian-accent'
                    : 'border-obsidian-border text-obsidian-muted hover:text-obsidian-text'
                }`}
              >
                <Underline size={12} />
              </button>
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={async () => {
                  await deleteAnnotation(annInspector.annotation.id)
                  setAnnInspector(null)
                  showToast('已删除该批注（Ctrl+Z 可撤回）', 'info')
                }}
                title="删除该批注（也可直接按 Delete 键删除）"
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/30 text-rose-400 font-medium"
              >
                <Trash2 size={12} />
                <span>删除 (Del)</span>
              </button>
              <button
                onClick={() => setAnnInspector(null)}
                className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {annInspector.annotation.selectedText && (
            <p className="text-[11px] text-obsidian-muted line-clamp-2 mb-2 italic">
              “{annInspector.annotation.selectedText}”
            </p>
          )}

          <textarea
            rows={3}
            value={annInspector.commentDraft}
            onChange={(e) => setAnnInspector({ ...annInspector, commentDraft: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault()
                void updateAnnotation(annInspector.annotation.id, {
                  comment: annInspector.commentDraft.trim() || undefined
                }).then(() => {
                  setAnnInspector(null)
                  showToast('备注已更新（按 Ctrl+S 同步到 PDF）', 'success')
                })
              }
            }}
            placeholder="为这段高亮/下划线添加或修改备注（未聚焦输入框时按 Delete 可直接删除）..."
            className="w-full p-2 rounded-md bg-obsidian-bg border border-obsidian-border text-xs text-obsidian-text outline-none focus:border-obsidian-accent resize-none mb-2"
          />

          <div className="flex items-center justify-between">
            <button
              onClick={async () => {
                const ann = annInspector.annotation
                await appendToCurrentPaperNote(
                  `> ${ann.selectedText.replace(/\n+/g, '\n> ')}\n>\n> — [[${pdfFileName}#page=${ann.page}]]${
                    annInspector.commentDraft.trim() ? `\n\n**备注**：${annInspector.commentDraft.trim()}` : ''
                  }`
                )
                setAnnInspector(null)
              }}
              className="px-2 py-1 rounded border border-obsidian-border hover:bg-obsidian-hover text-obsidian-text text-[11px]"
            >
              写入笔记
            </button>
            <button
              onClick={async () => {
                await updateAnnotation(annInspector.annotation.id, {
                  comment: annInspector.commentDraft.trim() || undefined
                })
                setAnnInspector(null)
                showToast('备注已更新（按 Ctrl+S 同步到 PDF）', 'success')
              }}
              className="px-3 py-1 rounded-md bg-obsidian-accent hover:bg-obsidian-accentHover text-white font-medium"
            >
              保存备注
            </button>
          </div>
        </div>
      )}

      {/* Codex-style Region Ask Modal Card — flex-centered container prevents animate-pop-in from overriding translateX(-50%) */}
      {regionAsk && regionAsk.pdfPath === activePdfPath && (
        <div className="absolute inset-x-3 bottom-4 z-40 flex justify-center pointer-events-none">
          <div className="pointer-events-auto w-full max-w-[520px] rounded-xl bg-obsidian-secondary/95 glass-surface border border-obsidian-accent/70 shadow-2xl p-3.5 text-xs animate-pop-in">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-1.5 font-semibold text-sm text-obsidian-accent">
                <Sparkles size={15} />
                <span>区域精读提问 · 第 {regionAsk.page} 页</span>
              </div>
              <button
                onClick={() => setRegionAsk(null)}
                className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted"
              >
                <X size={15} />
              </button>
            </div>

            {regionAsk.loading ? (
              <div className="py-6 flex items-center justify-center gap-2 text-obsidian-muted">
                <Loader2 size={16} className="animate-spin text-obsidian-accent" />
                <span>PyMuPDF 正在高清裁剪选区并提取上下文...</span>
              </div>
            ) : regionAsk.error ? (
              <div className="p-2.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-300">
                裁剪失败：{regionAsk.error}
              </div>
            ) : (
              <>
                {regionAsk.crop?.imageBase64 && (
                  <div className="mb-2.5 rounded border border-obsidian-border bg-white p-1 max-h-40 overflow-hidden flex justify-center">
                    <img
                      src={regionAsk.crop.imageBase64}
                      alt="Region Crop"
                      className="max-h-36 max-w-full object-contain"
                    />
                  </div>
                )}

                <textarea
                  rows={2}
                  value={regionAsk.prompt}
                  onChange={(e) => setRegionAsk({ ...regionAsk, prompt: e.target.value })}
                  placeholder={`可选：输入问题（按 Ctrl+C 直接复制此截图；留空则直接把纯截图发给 ${activeAiLabel}）...`}
                  className="w-full p-2.5 rounded-md bg-obsidian-bg border border-obsidian-border text-xs text-obsidian-text outline-none focus:border-obsidian-accent resize-none mb-2.5"
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    onClick={async () => {
                      const prompt = buildRegionPrompt(regionAsk.prompt)
                      await askActiveAi(prompt, regionAsk.crop?.imageBase64, regionAsk.page)
                      setRegionAsk(null)
                    }}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-obsidian-accent hover:bg-obsidian-accentHover text-white font-medium"
                    title={`发送到当前 AI 窗口（${activeAiLabel}）`}
                  >
                    <Send size={13} />
                    <span>{regionAsk.prompt.trim() ? `问 ${activeAiLabel}` : `发截图给 ${activeAiLabel}`}</span>
                  </button>

                  <div className="flex items-center gap-1.5">
                    {regionAsk.crop?.imageBase64 && (
                      <button
                        onClick={async () => {
                          const ok = await window.paperApi.ui.copyImageToClipboard(regionAsk.crop!.imageBase64)
                          if (ok) {
                            setRegionAsk(null)
                            showToast('已复制框选截图，直接 Ctrl+V 粘贴（粘贴到笔记后自动清缓存）', 'success')
                          } else {
                            showToast('复制截图失败', 'error')
                          }
                        }}
                        title="复制截图到剪贴板 (Ctrl+C)"
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-obsidian-border hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text"
                      >
                        <Copy size={12} />
                        <span>复制 (Ctrl+C)</span>
                      </button>
                    )}

                    <button
                      onClick={async () => {
                        let relPath = regionAsk.crop?.savedRelativePath
                        if (!relPath && regionAsk.crop?.imageBase64 && vaultPath) {
                          relPath = await window.paperApi.notes.saveAsset(
                            vaultPath,
                            regionAsk.crop.imageBase64,
                            `crop_p${regionAsk.page}`
                          )
                        }
                        const imgRef = relPath
                          ? `![第${regionAsk.page}页选区](${relPath.replace(/ /g, '%20')})\n\n`
                          : ''
                        const textQuote = regionAsk.crop?.extractedText
                          ? `> ${regionAsk.crop.extractedText.replace(/\n+/g, '\n> ')}\n\n`
                          : ''
                        const noteLine = regionAsk.prompt.trim() ? `**思考**：${regionAsk.prompt.trim()}\n\n` : ''
                        await appendToCurrentPaperNote(
                          `### 区域摘录 · [[${pdfFileName}#page=${regionAsk.page}]]\n\n${imgRef}${textQuote}${noteLine}`
                        )
                        setRegionAsk(null)
                      }}
                      className="px-2.5 py-1.5 rounded-md border border-obsidian-border hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text"
                    >
                      仅截图存笔记
                    </button>
                  </div>
                </div>
                {regionAsk.crop?.imageBase64 && settings.circuitDrawingEnabled && (
                  <div className="mt-2.5 pt-2.5 flex flex-wrap items-center gap-2 border-t border-obsidian-border">
                    <button
                      title="仅发送当前选区和补充说明，使用本机 Analog Canvas 生成草图。请核对器件参数和连接。"
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-obsidian-accent/15 text-obsidian-accent hover:bg-obsidian-accent/25"
                      onClick={() => {
                        const image = regionAsk.crop?.imageBase64
                        if (!image || !vaultPath) return
                        setRegionAsk(null)
                        showToast('开始转换电路图，可在左侧栏查看进度', 'info')
                        void window.paperApi.circuit.convert({
                          image, pdfPath: regionAsk.pdfPath, page: regionAsk.page,
                          hint: regionAsk.prompt, provider: 'configured'
                        }).then(() => showToast('已保存 SVG、SPICE 网表与工程文件，请核对识别结果', 'success'))
                          .catch(err => {
                            setRegionAsk(current => current || regionAsk)
                            const message = String(err.message || err)
                              .replace(/^Error invoking remote method 'circuit:convert': (?:Error: )?/, '')
                            showToast(message.slice(0, 180), message === '已取消转换' ? 'info' : 'error')
                          })
                      }}
                    >
                      <CircuitBoard size={14} /> 转为电路图 · SVG + 网表
                    </button>
                    <span className="text-[10px] text-obsidian-muted">仅发送选区和说明，本地绘图</span>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

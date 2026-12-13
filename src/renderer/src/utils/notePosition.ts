import { useLayoutEffect, useRef } from 'react'
import { EditorView } from '@codemirror/view'

type Position = { line: number; ratio: number }
type Mode = 'edit' | 'reading'

// The sidebar can unmount when changing tabs. Keep positions, never note content.
const positions = new Map<string, Position>()

function editorLine(view: EditorView) {
  const height = Math.max(0, view.scrollDOM.getBoundingClientRect().top - view.documentTop)
  const block = view.lineBlockAtHeight(height)
  const fraction = Math.max(0, Math.min(0.999, (height - block.top) / Math.max(1, block.height)))
  return view.state.doc.lineAt(block.from).number + fraction
}

function editorTop(view: EditorView, line: number) {
  const row = Math.max(1, Math.min(Math.floor(line), view.state.doc.lines))
  const block = view.lineBlockAt(view.state.doc.line(row).from)
  const scroll = view.scrollDOM
  const padding = view.documentTop - scroll.getBoundingClientRect().top + scroll.scrollTop
  return padding + block.top + (line % 1) * block.height
}

// Find the last block starting at or before a pixel position or source line.
function preceding(blocks: HTMLElement[], target: number, value: (block: HTMLElement) => number) {
  let low = 0, high = blocks.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (value(blocks[mid]) <= target) low = mid + 1
    else high = mid
  }
  return blocks[Math.max(0, low - 1)]
}

const startLine = (block: HTMLElement) => Number(block.dataset.noteLine)
function readingLine(blocks: HTMLElement[], top: number) {
  const block = preceding(blocks, top, b => b.offsetTop)
  if (!block) return 0
  const fraction = Math.min(0.999, Math.max(0, (top - block.offsetTop) / Math.max(1, block.offsetHeight)))
  return startLine(block) + fraction * Number(block.dataset.noteCount)
}

function readingTop(blocks: HTMLElement[], line: number, fallback: number) {
  const block = preceding(blocks, line, startLine)
  if (!block || !line) return fallback
  const fraction = Math.min(1, Math.max(0, (line - startLine(block)) / Number(block.dataset.noteCount)))
  return block.offsetTop + block.offsetHeight * fraction
}

export function useNotePosition(key: string, mode: Mode, renderedHtml: string) {
  const editorRef = useRef<EditorView | null>(null)
  const readingScrollRef = useRef<HTMLDivElement>(null)
  const previous = useRef({ key, mode })
  const remember = useRef(() => {})

  useLayoutEffect(() => {
    const switching = previous.current.key === key && previous.current.mode !== mode
    previous.current = { key, mode }
    const view = editorRef.current
    const scroll = mode === 'edit' ? view?.scrollDOM : readingScrollRef.current
    if (!key || !view || !scroll) return
    const blocks = mode === 'reading'
      ? Array.from(scroll.querySelectorAll<HTMLElement>(':scope > [data-note-line]'))
      : []
    const saved = positions.get(key)
    let pending = true
    let restoredTop = -1
    const restore = () => {
      if (!pending || !scroll.clientHeight) return
      const max = Math.max(0, scroll.scrollHeight - scroll.clientHeight)
      if (!saved || saved.ratio === 0) scroll.scrollTop = 0
      else if (saved.ratio === 1) scroll.scrollTop = max
      else if (mode === 'edit' && saved.line) scroll.scrollTop = editorTop(view, saved.line)
      else scroll.scrollTop = readingTop(blocks, saved.line, max * saved.ratio)
      restoredTop = scroll.scrollTop
    }
    const save = () => {
      if (!scroll.clientHeight || Math.abs(scroll.scrollTop - restoredTop) < 1) return
      pending = false
      restoredTop = -1
      const max = scroll.scrollHeight - scroll.clientHeight
      if (max <= 0) return
      const top = scroll.scrollTop
      const line = mode === 'edit' ? editorLine(view) : readingLine(blocks, top)
      positions.delete(key)
      positions.set(key, { line, ratio: top >= max - 1 ? 1 : top / max })
      if (positions.size > 100) positions.delete(positions.keys().next().value!)
    }
    remember.current = save
    if (switching) {
      if (mode === 'reading') scroll.focus({ preventScroll: true })
      else view.focus()
    }
    // Ask CodeMirror to mount the destination viewport before using pixel
    // offsets. Its provisional height for long wrapped notes can be far off.
    if (mode === 'edit' && saved?.ratio) {
      const doc = view.state.doc
      const bottom = saved.ratio === 1
      const at = bottom ? doc.length : doc.line(Math.min(doc.lines, Math.max(1, Math.floor(saved.line)))).from
      view.dispatch({ effects: EditorView.scrollIntoView(at, { y: bottom ? 'end' : 'start', yMargin: 0 }) })
    }
    // CodeMirror re-estimates wrapped lines as the requested viewport is mounted.
    // Do not save those intermediate scroll events over the source location.
    let settling = !!saved && mode === 'edit'
    let frame = 0
    let passes = 0
    const settle = () => {
      restore()
      if (pending && settling && ++passes < 3) frame = requestAnimationFrame(settle)
      else settling = false
    }
    const onScroll = () => { if (!settling) save() }
    const interrupt = () => { settling = false; pending = false }
    const inputs = ['wheel', 'pointerdown', 'touchstart', 'keydown']
    for (const event of inputs) scroll.addEventListener(event, interrupt, { passive: true })
    settle()
    scroll.addEventListener('scroll', onScroll, { passive: true })
    scroll.addEventListener('load', restore, true)
    return () => {
      cancelAnimationFrame(frame)
      for (const event of inputs) scroll.removeEventListener(event, interrupt)
      scroll.removeEventListener('scroll', onScroll)
      scroll.removeEventListener('load', restore, true)
      remember.current = () => {}
    }
  }, [key, mode, renderedHtml])

  return { editorRef, readingScrollRef, remember }
}

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import {
  Bookmark,
  BookOpenText,
  ExternalLink,
  FileText,
  FolderOpen,
  Languages,
  Link2,
  Link2Off,
  ListTree,
  Loader2,
  MoreHorizontal,
  Move,
  NotebookPen,
  PenLine,
  Play,
  RefreshCw,
  Settings,
  Sparkles,
  X
} from 'lucide-react'
import { IS_DETACHED_WINDOW, isTranslationRunning, useAppStore } from '../store/useAppStore'
import { renderMarkdownWithToc } from '../utils/markdown'
import { MarkdownNoteEditor } from './MarkdownNoteEditor'

type TranslationViewMode = 'pdf' | 'md' | 'summary' | 'notes'
type EngineProviderId = 'agy' | 'codex' | 'deepseek' | 'gemini' | 'openai'

const MIN_SCALE = 0.4
const MAX_SCALE = 3.5

const TranslatedPageCanvas: React.FC<{
  pdfDoc: pdfjsLib.PDFDocumentProxy
  pageNum: number
  scale: number
  renderScale: number
  basePageSize: { width: number; height: number }
}> = React.memo(({ pdfDoc, pageNum, scale, renderScale, basePageSize }) => {
  const wrapperRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const textLayerRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(pageNum === 1)
  const [naturalDims, setNaturalDims] = useState(basePageSize)

  useEffect(() => {
    const el = wrapperRef.current
    if (!el) return
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setVisible(true)
      },
      { rootMargin: '350px 0px 350px 0px' }
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    let renderTask: pdfjsLib.RenderTask | null = null

    async function render() {
      try {
        const page = await pdfDoc.getPage(pageNum)
        if (cancelled) return
        const vp1 = page.getViewport({ scale: 1 })
        setNaturalDims({ width: vp1.width, height: vp1.height })

        const viewport = page.getViewport({ scale: renderScale })
        const canvas = canvasRef.current
        if (!canvas) return

        const deviceDpr = window.devicePixelRatio || 1
        const minCrispWidth = 1150
        const adaptiveFactor = viewport.width < minCrispWidth ? minCrispWidth / Math.max(viewport.width, 200) : 1
        const outputScale = Math.min(2.5, Math.max(deviceDpr * 1.2, adaptiveFactor, 1.8))

        const targetW = Math.floor(viewport.width * outputScale)
        const targetH = Math.floor(viewport.height * outputScale)

        // Double-buffer offscreen canvas for zero-flash zooming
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
          transform: [outputScale, 0, 0, outputScale, 0, 0]
        })
        await renderTask.promise
        if (cancelled) return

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
          const tc = await page.getTextContent()
          if (cancelled) return
          const tl = new pdfjsLib.TextLayer({ textContentSource: tc, container: textDiv, viewport })
          await tl.render()
          const eoc = document.createElement('div')
          eoc.className = 'endOfContent'
          textDiv.appendChild(eoc)
        }
      } catch {
        // ignore cancel
      }
    }

    render()
    return () => {
      cancelled = true
      try {
        renderTask?.cancel()
      } catch {
        // ignore
      }
    }
  }, [pdfDoc, pageNum, renderScale, visible])

  const zoomCssRatio = renderScale > 0 ? scale / renderScale : 1

  return (
    <div
      ref={wrapperRef}
      style={{ width: naturalDims.width * scale, height: naturalDims.height * scale }}
      className="relative mx-auto my-3 bg-white shadow-lg rounded-sm overflow-hidden"
    >
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%' }} className="block" />
      <div
        ref={textLayerRef}
        onMouseDown={(e) => {
          if (e.button === 0 && textLayerRef.current) {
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
        className="pdf-text-layer"
      />
      <div className="absolute bottom-2 right-2.5 px-2 py-0.5 rounded bg-obsidian-accent/85 text-white text-[11px] pointer-events-none">
        译 · {pageNum}
      </div>
    </div>
  )
})

export const BilingualPane: React.FC = () => {
  const {
    vaultPath,
    activePdfPath,
    activePdfMeta,
    currentPage,
    scrollRatio,
    syncScrollEnabled,
    translationCache,
    translationJobs,
    trackTranslationJob,
    paperWorkspace,
    updatePaperWorkspace,
    bilingualMode,
    settings,
    setSyncScrollEnabled,
    startTranslation,
    openNewNoteDialog,
    setSettingsOpen,
    openSettings,
    detachPane,
    togglePaneVisible,
    showToast
  } = useAppStore()

  const [emptyView, setEmptyView] = useState<TranslationViewMode>('pdf')
  const { pdf: activeTranslationJob, md: mdJob, summary: summaryJob } = translationJobs
  const recoveredView = isTranslationRunning(mdJob) ? 'md' : isTranslationRunning(summaryJob) ? 'summary' : emptyView
  const viewMode = activePdfPath ? paperWorkspace.translationView ?? recoveredView : emptyView
  const [notesMounted, setNotesMounted] = useState(() => viewMode === 'notes')
  useEffect(() => {
    if (viewMode === 'notes' && !notesMounted) setNotesMounted(true)
  }, [viewMode, notesMounted])
  const setViewMode = (next: TranslationViewMode) => {
    if (next === 'notes') setNotesMounted(true)
    if (activePdfPath) updatePaperWorkspace({ translationView: next })
    else setEmptyView(next)
  }
  const scrollRef = useRef<HTMLDivElement>(null)
  const mdScrollRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)

  // PDF translation state
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null)
  const [loadedPath, setLoadedPath] = useState<string | null>(null)
  const [basePageSize, setBasePageSize] = useState({ width: 612, height: 792 })
  const [scale, setScale] = useState(1.15)
  const [renderScale, setRenderScale] = useState(1.15)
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
  const [loading, setLoading] = useState(false)

  // LLM Full-Paper Markdown Translation state
  const [savedMdContent, setMdContent] = useState('')
  const [savedMdPath, setMdFilePath] = useState<string | null>(null)
  const [mdLoading, setMdLoading] = useState(false)

  // LLM / Codex Structured Paper Summary state
  const [savedSummaryContent, setSummaryContent] = useState('')
  const [savedSummaryPath, setSummaryFilePath] = useState<string | null>(null)
  const [summaryLoading, setSummaryLoading] = useState(false)
  const isMdRunning = isTranslationRunning(mdJob)
  const isSummaryRunning = isTranslationRunning(summaryJob)
  const mdContent = (isMdRunning && mdJob?.mdContent) || savedMdContent
  const mdFilePath = (isMdRunning && mdJob?.mdPath) || savedMdPath
  const summaryContent = (isSummaryRunning && summaryJob?.mdContent) || savedSummaryContent
  const summaryFilePath = (isSummaryRunning && summaryJob?.mdPath) || savedSummaryPath

  const [mdFontScale, setMdFontScale] = useState(1.0)
  const mdFontScaleRef = useRef(mdFontScale)
  mdFontScaleRef.current = mdFontScale
  const [activeSectionId, setActiveSectionId] = useState<string>('')
  const [tocOpen, setTocOpen] = useState(true)
  // Codex-style smooth Gaussian wave tick-rail hover state
  const railRef = useRef<HTMLDivElement>(null)
  const [hoverFloatIdx, setHoverFloatIdx] = useState<number | null>(null)
  const [hoverCardTop, setHoverCardTop] = useState<number>(0)
  const hoverLeaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Browser-style middle-click auto-scroll
  const [autoScroll, setAutoScroll] = useState<{ originX: number; originY: number } | null>(null)
  const autoScrollRef = useRef<{ originX: number; originY: number } | null>(null)
  autoScrollRef.current = autoScroll
  const mousePosRef = useRef({ x: 0, y: 0 })

  useEffect(() => {
    const t = setTimeout(() => setRenderScale(scale), 200)
    return () => clearTimeout(t)
  }, [scale])

  // Synchronous pre-paint zoom scroll anchor (eliminates 1-frame twitching!)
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

  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [menuOpen])

  useEffect(() => {
    if (!autoScroll) return
    let rafId = 0
    let remX = 0
    let remY = 0
    const onMove = (e: MouseEvent) => {
      mousePosRef.current = { x: e.clientX, y: e.clientY }
    }
    const onDown = (e: MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      setAutoScroll(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAutoScroll(null)
    }
    const tick = () => {
      const a = autoScrollRef.current
      const el = viewMode !== 'pdf' ? mdScrollRef.current : scrollRef.current
      if (a && el) {
        const dx = mousePosRef.current.x - a.originX
        const dy = mousePosRef.current.y - a.originY
        const deadzone = 10
        let stepX = 0
        let stepY = 0
        if (Math.abs(dx) > deadzone) {
          const mag = Math.abs(dx) - deadzone
          remX += Math.sign(dx) * (mag * 0.14 + mag * mag * 0.0008)
          stepX = Math.trunc(remX)
          remX -= stepX
        } else {
          remX = 0
        }
        if (Math.abs(dy) > deadzone) {
          const mag = Math.abs(dy) - deadzone
          remY += Math.sign(dy) * (mag * 0.14 + mag * mag * 0.0008)
          stepY = Math.trunc(remY)
          remY -= stepY
        } else {
          remY = 0
        }
        if (stepX !== 0 || stepY !== 0) {
          el.scrollBy({ left: stepX, top: stepY, behavior: 'instant' })
        }
      }
      rafId = requestAnimationFrame(tick)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey)
    rafId = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [autoScroll, viewMode])

  const applyZoom = useCallback((nextScaleRaw: number, anchorClientX?: number, anchorClientY?: number) => {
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
  }, [])

  // Ctrl + Wheel zoom for translated PDF pane
  useEffect(() => {
    if (viewMode !== 'pdf') return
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
  }, [applyZoom, viewMode])

  // Ctrl + Wheel font zoom for MD translation & Summary reader
  useEffect(() => {
    if (viewMode === 'pdf' || viewMode === 'notes') return
    const el = mdScrollRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        e.stopPropagation()
        const delta = e.deltaY < 0 ? 0.06 : -0.06
        const next = Math.max(0.75, Math.min(1.8, +(mdFontScaleRef.current + delta).toFixed(2)))
        setMdFontScale(next)
        setZoomHudVisible(true)
        if (zoomHudTimerRef.current) clearTimeout(zoomHudTimerRef.current)
        zoomHudTimerRef.current = setTimeout(() => setZoomHudVisible(false), 950)
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [viewMode])

  useEffect(() => {
    setHoverFloatIdx(null)
  }, [viewMode])

  useEffect(() => {
    if (activePdfPath && !paperWorkspace.translationView && recoveredView !== 'pdf') {
      updatePaperWorkspace({ translationView: recoveredView })
    }
  }, [activePdfPath, paperWorkspace.translationView, recoveredView, updatePaperWorkspace])

  const mdCompleted = mdJob?.status === 'completed' ? mdJob.jobId : undefined
  const summaryCompleted = summaryJob?.status === 'completed' ? summaryJob.jobId : undefined

  // The job monitor lives above the reader. Reload saved results on selection or completion.
  useEffect(() => {
    setMdContent('')
    setMdFilePath(null)
    if (!activePdfPath) {
      setMdLoading(false)
      return
    }
    let cancelled = false
    setMdLoading(true)
    window.paperApi.sidecar
      .translateMdLoad(activePdfPath, vaultPath)
      .then((res) => {
        if (cancelled) return
        if (res.exists) {
          setMdContent(res.content || '')
          setMdFilePath(res.mdPath || null)
        }
      })
      .catch(() => {
        // ignore if sidecar still starting
      })
      .finally(() => {
        if (!cancelled) setMdLoading(false)
      })
    return () => { cancelled = true }
  }, [activePdfPath, vaultPath, mdCompleted])

  useEffect(() => {
    setSummaryContent('')
    setSummaryFilePath(null)
    if (!activePdfPath) {
      setSummaryLoading(false)
      return
    }
    let cancelled = false
    setSummaryLoading(true)
    window.paperApi.sidecar
      .summaryLoad(activePdfPath, vaultPath)
      .then((res) => {
        if (cancelled) return
        if (res.exists) {
          setSummaryContent(res.content || '')
          setSummaryFilePath(res.mdPath || null)
        }
      })
      .catch(() => {
        // ignore if sidecar still starting
      })
      .finally(() => {
        if (!cancelled) setSummaryLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [activePdfPath, vaultPath, summaryCompleted])

  const startMdTranslation = useCallback(async () => {
    if (!activePdfPath) return
    const useCodex = settings.mdTranslationProvider === 'codex'
    const hasKey = Boolean(settings.deepseekApiKey || settings.geminiApiKey || settings.openaiApiKey)
    if (!useCodex && settings.mdTranslationProvider !== 'agy' && !hasKey) {
      showToast('请先在设置中填写 API Key，或在翻译设置中切换为「本地 Codex CLI」或「AGY CLI」', 'error')
      setSettingsOpen(true)
      return
    }
    try {
      const job = await window.paperApi.sidecar.translateMdStart(activePdfPath, vaultPath)
      trackTranslationJob(job)
      showToast(
        settings.mdTranslationProvider === 'agy' ? '已开始用 AGY CLI 生成全文 Markdown 译文' : useCodex ? '已开始用 Codex CLI 生成全文 Markdown 译文' : '已开始用 LLM 生成全文 Markdown 译文',
        'info'
      )
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error')
    }
  }, [activePdfPath, vaultPath, settings, trackTranslationJob, setSettingsOpen, showToast])

  const startSummaryGeneration = useCallback(async () => {
    if (!activePdfPath) return
    const sumProvider: EngineProviderId =
      settings.summaryProvider ||
      (settings.mdTranslationProvider === 'agy' || settings.mdTranslationProvider === 'codex' ? settings.mdTranslationProvider : settings.activeProvider || 'deepseek')
    const useCodex = sumProvider === 'codex'
    const hasProviderKey =
      sumProvider === 'deepseek'
        ? Boolean(settings.deepseekApiKey)
        : sumProvider === 'gemini'
          ? Boolean(settings.geminiApiKey)
          : sumProvider === 'openai'
            ? Boolean(settings.openaiApiKey)
            : true
    if (!useCodex && !hasProviderKey) {
      showToast(`请先在设置中填写 ${sumProvider.toUpperCase()} API Key，或在「设置 → 翻译与摘要引擎」切换为 Codex CLI 或 AGY CLI`, 'error')
      setSettingsOpen(true)
      return
    }
    try {
      const job = await window.paperApi.sidecar.summaryStart(activePdfPath, vaultPath)
      trackTranslationJob(job)
      showToast(
        sumProvider === 'agy' ? '已开始用 AGY CLI 生成论文结构化摘要' : useCodex ? '已开始用 Codex CLI 生成论文结构化摘要' : `已开始用 ${sumProvider.toUpperCase()} 生成论文结构化摘要`,
        'info'
      )
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error')
    }
  }, [activePdfPath, vaultPath, settings, trackTranslationJob, setSettingsOpen, showToast])

  const activeDocContent = viewMode === 'summary' ? summaryContent : mdContent
  const { html: renderedMdHtml, headings: tocHeadings } = useMemo(
    () => renderMarkdownWithToc(activeDocContent),
    [activeDocContent]
  )
  const tocOnLeft = viewMode === 'md'
  const tocVisible = tocOpen && tocHeadings.length > 0

  // Keep the chapter navigator aligned with the current reading position.
  useEffect(() => {
    if (viewMode === 'pdf' || viewMode === 'notes' || tocHeadings.length === 0) return
    const container = mdScrollRef.current
    if (!container) return

    const updateActive = () => {
      const scrollTop = container.scrollTop
      let current = tocHeadings[0]?.id || ''
      for (const h of tocHeadings) {
        const el = container.querySelector<HTMLElement>(`#${CSS.escape(h.id)}`)
        if (el && el.offsetTop - 96 <= scrollTop) {
          current = h.id
        } else {
          break
        }
      }
      setActiveSectionId(current)
    }

    updateActive()
    container.addEventListener('scroll', updateActive, { passive: true })
    return () => container.removeEventListener('scroll', updateActive)
  }, [viewMode, tocHeadings, renderedMdHtml])

  const scrollToSection = (id: string) => {
    const container = mdScrollRef.current
    if (!container) return
    const target = container.querySelector<HTMLElement>(`#${CSS.escape(id)}`)
    if (target) {
      container.scrollTo({ top: Math.max(0, target.offsetTop - 16), behavior: 'smooth' })
      setActiveSectionId(id)
    }
  }

  const targetTranslatedPath = (() => {
    if (!translationCache) return null
    if (bilingualMode === 'dual') {
      if (translationCache.fullDualPath) return translationCache.fullDualPath
      const pageEntry = translationCache.pages[String(currentPage)]
      return pageEntry?.dualPath || pageEntry?.monoPath || translationCache.fullMonoPath || null
    } else {
      if (translationCache.fullMonoPath) return translationCache.fullMonoPath
      const pageEntry = translationCache.pages[String(currentPage)]
      return pageEntry?.monoPath || pageEntry?.dualPath || translationCache.fullDualPath || null
    }
  })()

  const isSinglePageTranslation =
    Boolean(targetTranslatedPath) &&
    targetTranslatedPath !== translationCache?.fullMonoPath &&
    targetTranslatedPath !== translationCache?.fullDualPath

  useEffect(() => {
    setPdfDoc(null)
    setLoadedPath(null)
  }, [activePdfPath])

  useEffect(() => {
    if (!targetTranslatedPath) {
      setPdfDoc(null)
      setLoadedPath(null)
      return
    }
    if (targetTranslatedPath === loadedPath) return

    let cancelled = false
    let doc: pdfjsLib.PDFDocumentProxy | null = null

    async function load() {
      setLoading(true)
      try {
        const bytes = await window.paperApi.vault.readPdfBytes(targetTranslatedPath!)
        if (cancelled) return
        doc = await pdfjsLib.getDocument({
          data: bytes,
          disableAutoFetch: true,
          disableStream: true
        }).promise
        if (cancelled) {
          doc.destroy()
          return
        }
        const p1 = await doc.getPage(1)
        const vp1 = p1.getViewport({ scale: 1 })
        if (cancelled) return
        setBasePageSize({ width: vp1.width, height: vp1.height })
        if (scrollRef.current && vp1.width > 0) {
          const ideal = Math.max(0.7, Math.min(1.4, +((scrollRef.current.clientWidth - 40) / vp1.width).toFixed(2)))
          setScale(ideal)
          setRenderScale(ideal)
        }
        setPdfDoc(doc)
        setLoadedPath(targetTranslatedPath)
      } catch {
        // ignore
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
      doc?.destroy()
    }
  }, [targetTranslatedPath])

  useEffect(() => {
    if (viewMode !== 'pdf' || !syncScrollEnabled || !scrollRef.current || isSinglePageTranslation) return
    const el = scrollRef.current
    const max = el.scrollHeight - el.clientHeight
    if (max > 0) {
      el.scrollTop = scrollRatio * max
    }
  }, [scrollRatio, syncScrollEnabled, isSinglePageTranslation, viewMode])

  const isPdfRunning = isTranslationRunning(activeTranslationJob)
  const activeJobBanner =
    viewMode === 'notes'
      ? undefined
      : viewMode === 'summary'
        ? summaryJob
        : viewMode === 'md'
          ? mdJob
          : activeTranslationJob
  const isCurrentRunning =
    viewMode === 'notes'
      ? false
      : viewMode === 'summary'
        ? isSummaryRunning
        : viewMode === 'md'
          ? isMdRunning
          : isPdfRunning

  const effectiveMdProvider: EngineProviderId =
    settings.mdTranslationProvider === 'agy' || settings.mdTranslationProvider === 'codex'
      ? settings.mdTranslationProvider
      : settings.mdTranslationProvider === 'deepseek' ||
          settings.mdTranslationProvider === 'gemini' ||
          settings.mdTranslationProvider === 'openai'
        ? settings.mdTranslationProvider
        : settings.activeProvider || 'deepseek'

  const effectiveSummaryProvider: EngineProviderId =
    settings.summaryProvider || effectiveMdProvider

  const activeModeProvider: EngineProviderId =
    viewMode === 'summary' ? effectiveSummaryProvider : effectiveMdProvider

  const activeModeModel = (() => {
    const override = viewMode === 'summary' ? settings.summaryModel : settings.mdTranslationModel
    if (override) return override
    if (activeModeProvider === 'agy') return settings.agyModel || 'CLI 默认'
    if (activeModeProvider === 'codex') return settings.codexModel || 'default'
    if (activeModeProvider === 'gemini') return settings.geminiModel || 'gemini-2.5-flash'
    if (activeModeProvider === 'openai') return settings.openaiModel || 'gpt-4o-mini'
    return settings.deepseekModel || 'deepseek-chat'
  })()

  const activeModeHasKey =
    activeModeProvider === 'agy' || activeModeProvider === 'codex'
      ? true
      : activeModeProvider === 'deepseek'
        ? Boolean(settings.deepseekApiKey)
        : activeModeProvider === 'gemini'
          ? Boolean(settings.geminiApiKey)
          : Boolean(settings.openaiApiKey)

  const providerDisplayName = (prov: EngineProviderId) =>
    prov === 'agy' ? 'AGY CLI' : prov === 'codex' ? 'Codex CLI' : prov === 'deepseek' ? 'DeepSeek' : prov === 'gemini' ? 'Gemini' : 'OpenAI'
  const hoveredHeadingIdx =
    hoverFloatIdx !== null && tocHeadings.length > 0
      ? Math.max(0, Math.min(tocHeadings.length - 1, Math.round(hoverFloatIdx)))
      : null
  const hoveredHeading = hoveredHeadingIdx !== null ? tocHeadings[hoveredHeadingIdx] : null
  const pages = pdfDoc ? Array.from({ length: pdfDoc.numPages }, (_, i) => i + 1) : []

  return (
    <div className="h-full flex flex-col bg-obsidian-bg overflow-hidden relative">
      {/* Ultra-minimal Header Toolbar: Segmented [中文译文 | MD文本] toggle + compact controls */}
      <div className="h-10 shrink-0 bg-obsidian-secondary border-b border-obsidian-border px-2.5 flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 min-w-0">
          <div className="flex items-center p-0.5 rounded-lg bg-obsidian-bg border border-obsidian-border">
            <button
              onClick={() => setViewMode('pdf')}
              title={`${bilingualMode === 'dual' ? '双语对照' : '中文译文'}（pdf2zh 保留原排版）`}
              className={`p-1.5 rounded-md transition ${
                viewMode === 'pdf'
                  ? 'bg-obsidian-accent text-white shadow-sm'
                  : 'text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-hover'
              }`}
            >
              <Languages size={14} />
            </button>
            <button
              onClick={() => setViewMode('md')}
              title="MD 文本（全文翻译与左侧章节导航）"
              className={`p-1.5 rounded-md transition ${
                viewMode === 'md'
                  ? 'bg-obsidian-accent text-white shadow-sm'
                  : 'text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-hover'
              }`}
            >
              <FileText size={14} />
            </button>
            <button
              onClick={() => setViewMode('summary')}
              title="论文摘要（技术分类 · 细读/略读导览 · 前人工作 · 不足之处 · 创新点 · 指标如何）"
              className={`p-1.5 rounded-md transition ${
                viewMode === 'summary'
                  ? 'bg-obsidian-accent text-white shadow-sm'
                  : 'text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-hover'
              }`}
            >
              <BookOpenText size={14} />
            </button>
            <button
              onClick={() => setViewMode('notes')}
              title="论文笔记（主笔记、新建 笔记x 与多笔记切换）"
              className={`p-1.5 rounded-md transition ${
                viewMode === 'notes'
                  ? 'bg-obsidian-accent text-white shadow-sm'
                  : 'text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-hover'
              }`}
            >
              <NotebookPen size={14} />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {viewMode === 'pdf' ? (
            <button
              onClick={() => setSyncScrollEnabled(!syncScrollEnabled)}
              title={syncScrollEnabled ? '已锁定同步滚动（点击解锁）' : '已解锁独立滚动（点击锁定同步）'}
              className={`p-1 rounded ${
                syncScrollEnabled
                  ? 'text-obsidian-accent bg-obsidian-accent/15'
                  : 'text-obsidian-muted hover:bg-obsidian-hover hover:text-obsidian-text'
              }`}
            >
              {syncScrollEnabled ? <Link2 size={14} /> : <Link2Off size={14} />}
            </button>
          ) : viewMode !== 'notes' ? (
            tocHeadings.length > 0 && (
              <button
                onClick={() => setTocOpen((v) => !v)}
                title={`${tocOpen ? '隐藏' : '显示'}${tocOnLeft ? '左' : '右'}侧章节导航条`}
                className={`p-1 rounded ${
                  tocOpen
                    ? 'text-obsidian-accent bg-obsidian-accent/15'
                    : 'text-obsidian-muted hover:bg-obsidian-hover hover:text-obsidian-text'
                }`}
              >
                <ListTree size={14} />
              </button>
            )
          ) : null}

          {/* Compact Overflow Menu for one-time translation actions */}
          {viewMode !== 'notes' && (
          <div ref={menuRef} className="relative">
            <button
              onClick={() => setMenuOpen(!menuOpen)}
              title="翻译操作"
              className={`p-1 rounded ${
                menuOpen
                  ? 'bg-obsidian-hover text-obsidian-text'
                  : 'text-obsidian-muted hover:bg-obsidian-hover hover:text-obsidian-text'
              }`}
            >
              <MoreHorizontal size={15} />
            </button>

            {menuOpen && (
              <div className="absolute right-0 mt-1.5 w-48 rounded-xl bg-obsidian-secondary border border-obsidian-border shadow-2xl p-1.5 z-50 text-xs animate-pop-in space-y-0.5">
                {viewMode === 'pdf' ? (
                  <>
                    <button
                      disabled={!activePdfPath || isPdfRunning}
                      onClick={() => {
                        setMenuOpen(false)
                        startTranslation('page', currentPage)
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-obsidian-text disabled:opacity-40 text-left"
                    >
                      <Sparkles size={13} className="text-obsidian-accent" />
                      <span>翻译当前第 {currentPage} 页</span>
                    </button>
                    <button
                      disabled={!activePdfPath || isPdfRunning}
                      onClick={() => {
                        setMenuOpen(false)
                        startTranslation('full')
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-obsidian-text disabled:opacity-40 text-left"
                    >
                      <Play size={13} className="text-obsidian-accent" />
                      <span>后台翻译整篇论文</span>
                    </button>
                    {targetTranslatedPath && (
                      <>
                        <div className="my-1 border-t border-obsidian-border" />
                        <button
                          onClick={() => {
                            setMenuOpen(false)
                            window.paperApi.vault.openInExplorer(targetTranslatedPath)
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-obsidian-text text-left"
                        >
                          <FolderOpen size={13} className="text-obsidian-muted" />
                          <span>打开译文文件夹</span>
                        </button>
                      </>
                    )}
                  </>
                ) : viewMode === 'md' ? (
                  <>
                    <button
                      disabled={!activePdfPath || isMdRunning}
                      onClick={() => {
                        setMenuOpen(false)
                        startMdTranslation()
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-obsidian-text disabled:opacity-40 text-left"
                    >
                      <RefreshCw size={13} className="text-obsidian-accent" />
                      <span>{mdContent ? '重新生成全文 MD 译文' : '生成全文 MD 译文'}</span>
                    </button>
                    {mdContent && (
                      <button
                        onClick={() => {
                          setMenuOpen(false)
                          openNewNoteDialog(mdContent)
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-obsidian-text text-left"
                      >
                        <NotebookPen size={13} className="text-obsidian-accent" />
                        <span>导出为独立笔记</span>
                      </button>
                    )}
                    {mdFilePath && (
                      <>
                        <div className="my-1 border-t border-obsidian-border" />
                        <button
                          onClick={() => {
                            setMenuOpen(false)
                            window.paperApi.vault.openInExplorer(mdFilePath)
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-obsidian-text text-left"
                        >
                          <FolderOpen size={13} className="text-obsidian-muted" />
                          <span>打开 MD 译文所在目录</span>
                        </button>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <button
                      disabled={!activePdfPath || isSummaryRunning}
                      onClick={() => {
                        setMenuOpen(false)
                        startSummaryGeneration()
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-obsidian-text disabled:opacity-40 text-left"
                    >
                      <RefreshCw size={13} className="text-obsidian-accent" />
                      <span>{summaryContent ? '重新生成论文摘要' : '生成论文摘要'}</span>
                    </button>
                    {summaryContent && (
                      <button
                        onClick={() => {
                          setMenuOpen(false)
                          openNewNoteDialog(summaryContent)
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-obsidian-text text-left"
                      >
                        <NotebookPen size={13} className="text-obsidian-accent" />
                        <span>导出为独立笔记</span>
                      </button>
                    )}
                    {summaryFilePath && (
                      <>
                        <div className="my-1 border-t border-obsidian-border" />
                        <button
                          onClick={() => {
                            setMenuOpen(false)
                            window.paperApi.vault.openInExplorer(summaryFilePath)
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-obsidian-text text-left"
                        >
                          <FolderOpen size={13} className="text-obsidian-muted" />
                          <span>打开摘要所在目录</span>
                        </button>
                      </>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
          )}

          {!IS_DETACHED_WINDOW && (
            <>
              <div className="h-3.5 w-px bg-obsidian-border mx-0.5" />
              <button
                onClick={() => detachPane('bilingual')}
                title="分离「译文窗口」到独立窗口"
                className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-accent"
              >
                <ExternalLink size={13} />
              </button>
              <button
                onClick={() => togglePaneVisible('bilingual')}
                title="隐藏此栏"
                className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-rose-400"
              >
                <X size={14} />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Progress Banner */}
      {isCurrentRunning && activeJobBanner && (
        <div className="px-3 py-2 bg-obsidian-accent/15 border-b border-obsidian-accent/30 text-xs text-obsidian-text shrink-0">
          <div className="flex items-center justify-between mb-1">
            <span className="flex items-center gap-1.5 truncate">
              <Loader2 size={13} className="animate-spin text-obsidian-accent shrink-0" />
              <span className="truncate">{activeJobBanner.message}</span>
            </span>
            <span className="font-mono text-obsidian-accent">{activeJobBanner.progress}%</span>
          </div>
          <div className="h-1.5 w-full bg-obsidian-bg rounded overflow-hidden">
            <div
              style={{ width: `${activeJobBanner.progress}%` }}
              className="h-full bg-obsidian-accent transition-all duration-300"
            />
          </div>
        </div>
      )}

      {/* Error Banner */}
      {activeJobBanner?.status === 'error' && (
        <div className="px-3 py-2 bg-rose-500/15 border-b border-rose-500/30 text-xs text-rose-300 shrink-0">
          {activeJobBanner.message}
        </div>
      )}

      {/* Mode 4: Paper Notes (kept mounted once opened so Ctrl+Z history & scroll never reset!) */}
      {notesMounted && (
        <div className={viewMode === 'notes' ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'hidden'}>
          <MarkdownNoteEditor scope="paper" />
        </div>
      )}

      {/* Mode 1: pdf2zh Layout-Preserving PDF Translation */}
      {viewMode === 'notes' ? null : viewMode === 'pdf' ? (
        <div
          ref={scrollRef}
          data-pane-scroll
          onMouseDown={(e) => {
            if (e.button === 1) {
              e.preventDefault()
              if (autoScroll) setAutoScroll(null)
              else {
                mousePosRef.current = { x: e.clientX, y: e.clientY }
                setAutoScroll({ originX: e.clientX, originY: e.clientY })
              }
            }
          }}
          className="flex-1 overflow-auto pdf-stage-bg px-4 py-2"
        >
          {!activePdfPath ? (
            <div className="h-full flex flex-col items-center justify-center text-obsidian-muted text-sm gap-2 px-6 text-center">
              <Languages size={32} className="opacity-40" />
              <p>打开论文后，此处提供中英双语同步对照</p>
            </div>
          ) : loading ? (
            <div className="h-full flex items-center justify-center gap-2 text-sm text-obsidian-muted">
              <Loader2 size={16} className="animate-spin text-obsidian-accent" />
              <span>正在快速加载译文 PDF...</span>
            </div>
          ) : !pdfDoc ? (
            <div className="h-full flex flex-col items-center justify-center text-obsidian-muted text-xs gap-3 px-6 text-center">
              <Languages size={34} className="text-obsidian-accent opacity-60" />
              <p className="text-sm text-obsidian-text font-medium">当前页尚未生成中文对照译文</p>
              <p className="max-w-xs leading-relaxed">
                译文与笔记会自动保存在 <code className="text-obsidian-accent">{'<大目录>_data/<论文名>/'}</code> 中，重开自动加载。
              </p>
              <div className="flex items-center gap-2 mt-1">
                <button
                  disabled={isPdfRunning}
                  onClick={() => startTranslation('page', currentPage)}
                  className="px-3.5 py-2 rounded-lg bg-obsidian-accent hover:bg-obsidian-accentHover text-white font-medium disabled:opacity-40"
                >
                  优先翻译第 {currentPage} 页
                </button>
                <button
                  disabled={isPdfRunning}
                  onClick={() => startTranslation('full')}
                  className="px-3.5 py-2 rounded-lg bg-obsidian-tertiary hover:bg-obsidian-hover border border-obsidian-border text-obsidian-text disabled:opacity-40"
                >
                  后台翻译整篇论文
                </button>
              </div>
            </div>
          ) : (
            pages.map((p) => (
              <TranslatedPageCanvas
                key={`${loadedPath}-${p}`}
                pdfDoc={pdfDoc}
                pageNum={p}
                scale={scale}
                renderScale={renderScale}
                basePageSize={basePageSize}
              />
            ))
          )}
        </div>
      ) : (
        /* Mode 2 (MD Translation) & Mode 3 (Structured Summary) + Codex-Style Wave Tick Rail */
        <div
          className="flex-1 flex min-h-0 overflow-hidden bg-obsidian-bg relative"
          style={{ containerType: 'inline-size' }}
        >
          <div
            ref={mdScrollRef}
            data-pane-scroll
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault()
                if (autoScroll) setAutoScroll(null)
                else {
                  mousePosRef.current = { x: e.clientX, y: e.clientY }
                  setAutoScroll({ originX: e.clientX, originY: e.clientY })
                }
              }
            }}
            className={`flex-1 min-w-0 overflow-y-auto py-5 ${
              tocOnLeft ? (tocVisible ? 'pl-[3.75rem] pr-6' : 'px-6') : 'pl-6 pr-11'
            }`}
          >
            {!activePdfPath ? (
              <div className="h-full flex flex-col items-center justify-center text-obsidian-muted text-sm gap-2 px-6 text-center">
                {viewMode === 'summary' ? (
                  <>
                    <BookOpenText size={32} className="opacity-40" />
                    <p>打开论文后，可在此一键生成结构化论文精读摘要</p>
                  </>
                ) : (
                  <>
                    <FileText size={32} className="opacity-40" />
                    <p>打开论文后，可在此一键生成整篇 Markdown 流畅译文</p>
                  </>
                )}
              </div>
            ) : (viewMode === 'summary' ? summaryLoading : mdLoading) ? (
              <div className="h-full flex items-center justify-center gap-2 text-sm text-obsidian-muted">
                <Loader2 size={16} className="animate-spin text-obsidian-accent" />
                <span>{viewMode === 'summary' ? '正在加载论文摘要...' : '正在加载 MD 译文...'}</span>
              </div>
            ) : !activeDocContent && !(viewMode === 'summary' ? isSummaryRunning : isMdRunning) ? (
              <div className="h-full flex flex-col items-center justify-center text-obsidian-muted text-xs gap-3 px-6 text-center">
                {viewMode === 'summary' ? (
                  <>
                    <BookOpenText size={34} className="text-obsidian-accent opacity-70" />
                    <p className="text-sm text-obsidian-text font-medium">
                      一键提炼《{activePdfMeta?.title || '当前论文'}》结构化中文精读摘要
                    </p>
                    <p className="max-w-sm leading-relaxed">
                      固定按「技术分类 + 建议细读 / 建议略读 + 前人工作 + 不足之处 + 创新点（做了什么 / 解决什么不足）+ 指标如何」结构化提炼，支持右侧波浪导航；摘要保存在{' '}
                      <code className="text-obsidian-accent">{'<大目录>_data/<论文名>/'}</code>，重开自动加载。
                    </p>
                  </>
                ) : (
                  <>
                    <Sparkles size={34} className="text-obsidian-accent opacity-70" />
                    <p className="text-sm text-obsidian-text font-medium">
                      脱离 PDF 排版 · 生成整篇流畅 Markdown 中文译文
                    </p>
                    <p className="max-w-sm leading-relaxed">
                      按双栏阅读顺序提取《{activePdfMeta?.title || '当前论文'}》全文翻译，自动保留 LaTeX 公式并生成左侧波浪章节导航；译文保存在{' '}
                      <code className="text-obsidian-accent">{'<大目录>_data/<论文名>/'}</code>，重开自动加载。
                    </p>
                  </>
                )}
                <div className="text-[11px] text-obsidian-muted px-2.5 py-1 rounded-full bg-obsidian-tertiary border border-obsidian-border">
                  当前引擎：{providerDisplayName(activeModeProvider)} · {activeModeModel}（可在设置中修改）
                </div>

                <div className="flex items-center gap-2 mt-1">
                  {activeModeHasKey ? (
                    <button
                      onClick={viewMode === 'summary' ? startSummaryGeneration : startMdTranslation}
                      className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-obsidian-accent hover:bg-obsidian-accentHover text-white font-medium shadow-sm"
                    >
                      <Sparkles size={14} />
                      <span>
                        {viewMode === 'summary' ? '生成论文摘要' : '生成全文 MD 译文'}
                      </span>
                    </button>
                  ) : (
                    <button
                      onClick={() => setSettingsOpen(true)}
                      className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-obsidian-accent hover:bg-obsidian-accentHover text-white font-medium"
                    >
                      <Settings size={14} />
                      <span>前往设置配置模型与密钥</span>
                    </button>
                  )}
                  <button
                    onClick={() => openSettings('prompts')}
                    title="打开「提示词管理」，自定义论文摘要与整篇译文的提示词"
                    className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-obsidian-border bg-obsidian-bg text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-hover text-xs font-medium"
                  >
                    <PenLine size={13} />
                    <span>修改提示词</span>
                  </button>
                </div>
              </div>
            ) : !activeDocContent && (viewMode === 'summary' ? isSummaryRunning : isMdRunning) ? (
              <div className="h-full flex flex-col items-center justify-center gap-2.5 text-xs text-obsidian-muted">
                <Loader2 size={22} className="animate-spin text-obsidian-accent" />
                <p className="text-sm text-obsidian-text font-medium">
                  {viewMode === 'summary' ? '正在深度精读并生成论文摘要...' : '正在生成第一部分译文...'}
                </p>
                <p>
                  {(viewMode === 'summary' ? summaryJob?.message : mdJob?.message) ||
                    '请稍候，生成完成后将自动呈现'}
                </p>
              </div>
            ) : (
              <article
                style={{ fontSize: `${Math.round(14 * mdFontScale)}px` }}
                className="max-w-3xl mx-auto md-preview text-obsidian-text pb-16"
                dangerouslySetInnerHTML={{ __html: renderedMdHtml }}
              />
            )}
          </div>

          {/* Codex-style Floating Minimalist Wave-Tick Scrubber + Spring Frosted-Glass Preview Card */}
          {tocVisible && (
            <nav
              aria-label="章节导航"
              onMouseEnter={() => {
                if (hoverLeaveTimerRef.current) {
                  clearTimeout(hoverLeaveTimerRef.current)
                  hoverLeaveTimerRef.current = null
                }
              }}
              onMouseLeave={() => {
                hoverLeaveTimerRef.current = setTimeout(() => {
                  setHoverFloatIdx(null)
                }, 140)
              }}
              className={`pointer-events-none absolute inset-y-0 z-30 flex items-center ${tocOnLeft ? 'left-0' : 'right-0'}`}
            >
              {/* Floating Frosted-Glass Section Preview Card (smoothly glides beside hovered tick!) */}
              <div
                onClick={() => {
                  if (hoveredHeading) scrollToSection(hoveredHeading.id)
                }}
                style={{
                  top: `${hoverCardTop}px`,
                  transform: hoveredHeading
                    ? 'translateY(-50%) translateX(0px) scale(1)'
                    : `translateY(-50%) translateX(${tocOnLeft ? -10 : 10}px) scale(0.96)`,
                  maxWidth: 'max(0px, calc(100cqw - 3.25rem))',
                  opacity: hoveredHeading ? 1 : 0,
                  transition:
                    'top 190ms cubic-bezier(0.22, 1, 0.36, 1), transform 190ms cubic-bezier(0.22, 1, 0.36, 1), opacity 150ms ease'
                }}
                className={`absolute w-[276px] rounded-2xl bg-obsidian-secondary/92 glass-surface border border-obsidian-border shadow-2xl px-3.5 py-3 text-left
                  ${tocOnLeft ? 'left-11' : 'right-11'}
                  ${hoveredHeading ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'}`}
              >
                {hoveredHeading && (
                  <>
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-[13px] font-semibold text-obsidian-text leading-snug line-clamp-1">
                        {hoveredHeading.text}
                      </div>
                      <Bookmark
                        size={14}
                        className={`shrink-0 mt-0.5 transition ${
                          hoveredHeading.id === activeSectionId
                            ? 'text-obsidian-accent fill-obsidian-accent/25'
                            : 'text-obsidian-muted opacity-70'
                        }`}
                      />
                    </div>
                    {hoveredHeading.excerpt ? (
                      <p className="mt-1.5 text-[11.5px] text-obsidian-muted leading-relaxed line-clamp-3">
                        {hoveredHeading.excerpt}
                      </p>
                    ) : (
                      <p className="mt-1 text-[11px] text-obsidian-muted/75">点击跳转至该章节</p>
                    )}
                  </>
                )}
              </div>

              {/* Minimalist Vertical Hairline Tick Rail with Continuous Gaussian Wave Expansion */}
              <div
                ref={railRef}
                onMouseMove={(e) => {
                  const rail = railRef.current
                  if (!rail || tocHeadings.length === 0) return
                  const rect = rail.getBoundingClientRect()
                  const relY = Math.max(0, Math.min(rect.height, e.clientY - rect.top))
                  const ratio = rect.height > 0 ? relY / rect.height : 0
                  const floatIdx = ratio * Math.max(0, tocHeadings.length - 1)
                  setHoverFloatIdx(floatIdx)

                  // Compute smooth clamped vertical center for preview card relative to parent container
                  const parentRect = rail.parentElement?.getBoundingClientRect()
                  if (parentRect) {
                    const cardY = e.clientY - parentRect.top
                    const clampedY = Math.max(76, Math.min(parentRect.height - 76, cardY))
                    setHoverCardTop(clampedY)
                  }
                }}
                className={`pointer-events-auto flex max-h-[82%] flex-col justify-center py-3 cursor-pointer select-none ${
                  tocOnLeft ? 'items-start pl-2.5 pr-4' : 'items-end pl-4 pr-2.5'
                }`}
              >
                {tocHeadings.map((h, i) => {
                  const isActive = h.id === activeSectionId
                  const dist = hoverFloatIdx !== null ? Math.abs(i - hoverFloatIdx) : 99
                  const wave = hoverFloatIdx !== null ? Math.exp(-(dist * dist) / 2.4) : 0
                  const baseW = isActive ? 14 : h.level === 1 ? 11 : h.level === 2 ? 9 : 6
                  const tickW = +(baseW + wave * (28 - baseW)).toFixed(1)
                  const isPeak = hoveredHeadingIdx === i
                  const tickOpacity = isPeak ? 1 : isActive ? 0.92 : +(0.26 + wave * 0.54).toFixed(2)

                  return (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => scrollToSection(h.id)}
                      aria-label={h.text}
                      aria-current={isActive ? 'location' : undefined}
                      className={`w-8 py-[5px] flex items-center bg-transparent border-0 outline-none active:scale-100
                        ${tocOnLeft ? 'justify-start' : 'justify-end'}`}
                    >
                      <span
                        style={{
                          width: `${tickW}px`,
                          height: isPeak ? '2.5px' : '2px',
                          opacity: tickOpacity,
                          transition:
                            'width 165ms cubic-bezier(0.22, 1, 0.36, 1), height 150ms ease, opacity 150ms ease, background-color 150ms ease'
                        }}
                        className={`block rounded-full ${
                          isActive
                            ? 'bg-obsidian-accent'
                            : isPeak
                              ? 'bg-obsidian-text'
                              : 'bg-obsidian-muted'
                        }`}
                      />
                    </button>
                  )
                })}
              </div>
            </nav>
          )}
        </div>
      )}

      {/* Auto-fading Zoom HUD Pill (only appears while Ctrl+Wheel zooming!) */}
      {zoomHudVisible && (
        <div className="pointer-events-none absolute top-12 right-5 z-30 px-3 py-1 rounded-full bg-obsidian-secondary/95 glass-surface border border-obsidian-accent/60 shadow-xl text-xs font-mono font-semibold text-obsidian-text animate-pop-in">
          {Math.round((viewMode !== 'pdf' ? mdFontScale : scale) * 100)}%
        </div>
      )}

      {autoScroll && (
        <div
          style={{ left: autoScroll.originX - 15, top: autoScroll.originY - 15 }}
          className="fixed z-50 w-[30px] h-[30px] rounded-full bg-obsidian-secondary/95 border-2 border-obsidian-accent shadow-xl flex items-center justify-center pointer-events-none text-obsidian-accent animate-pop-in"
        >
          <Move size={15} />
        </div>
      )}
    </div>
  )
}

// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Bob Brown

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import { AppWindow, ArrowDownLeft } from 'lucide-react'
import { PaneId } from '@shared/types'
import { DETACHED_PANE_ID, useAppStore } from './store/useAppStore'
import { matchesShortcut } from './utils/shortcuts'
import { applyAppearance, readAppearance } from './utils/appearance'
import { TopBar } from './components/TopBar'
import { Sidebar } from './components/Sidebar'
import { PdfViewerPane } from './components/PdfViewerPane'
import { BilingualPane } from './components/BilingualPane'
import { RightAiNotesPane } from './components/RightAiNotesPane'
import { RightAiRail } from './components/RightAiRail'
import { DetachedWindowShell } from './components/DetachedWindowShell'
import { SettingsModal } from './components/SettingsModal'
import { CommandPalette, NewNoteModal } from './components/CommandPalette'
import { DownloadProgressPopup } from './components/DownloadProgressPopup'

const MIN_SIDEBAR_WIDTH = 200
const MAX_SIDEBAR_WIDTH = 560
const SIDEBAR_WIDTH_KEY = 'paper-studio-sidebar-width'
const MIN_RIGHT_DRAWER_WIDTH = 300
const MAX_RIGHT_DRAWER_WIDTH = 860
const RIGHT_DRAWER_WIDTH_KEY = 'paper-studio-right-ai-width'
const WORKSPACE_PANES: PaneId[] = ['pdf', 'bilingual', 'ai-notes']

function relocatePane(host: HTMLDivElement, target: HTMLDivElement, parking = false): void {
  if (host.parentElement === target) return
  const scrolls = Array.from(host.querySelectorAll<HTMLElement>('[data-pane-scroll]')).map((element) => {
    const viewTop = element.getBoundingClientRect().top
    const article = element.querySelector('article')
    const anchor = Array.from(article?.children ?? []).find((child) => child.getBoundingClientRect().bottom > viewTop)
    return {
      element,
      top: element.scrollTop,
      left: element.scrollLeft,
      anchor,
      offset: anchor ? anchor.getBoundingClientRect().top - viewTop : 0
    }
  })
  host.style.width = parking ? `${host.offsetWidth || 720}px` : '100%'
  host.style.height = parking ? `${host.offsetHeight || 760}px` : '100%'
  target.appendChild(host)
  for (const { element, top, left, anchor, offset } of scrolls) {
    const anchorDelta = anchor
      ? anchor.getBoundingClientRect().top - element.getBoundingClientRect().top - offset
      : 0
    element.scrollTo({
      left,
      top: anchor ? element.scrollTop + anchorDelta : top,
      behavior: 'instant'
    })
  }
}

function PaneSlot({
  host,
  parking
}: {
  host: HTMLDivElement
  parking: React.RefObject<HTMLDivElement | null>
}) {
  const slot = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const target = slot.current
    if (!target) return
    relocatePane(host, target)
    return () => {
      if (parking.current && host.parentElement === target) relocatePane(host, parking.current, true)
    }
  }, [host, parking])
  return <div ref={slot} className="h-full min-w-0 w-full overflow-hidden" />
}

function ResizableSidebar({ collapsed }: { collapsed: boolean }) {
  const sidebarShell = useRef<HTMLDivElement>(null)
  const drag = useRef<{ startX: number; startWidth: number; width: number } | null>(null)
  const [resizing, setResizing] = useState(false)
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY))
    return saved >= MIN_SIDEBAR_WIDTH && saved <= MAX_SIDEBAR_WIDTH ? saved : 248
  })
  const maxWidth = () => Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, Math.floor(window.innerWidth / 2)))
  const clampWidth = (value: number) => Math.max(MIN_SIDEBAR_WIDTH, Math.min(maxWidth(), value))
  const saveWidth = (value: number) => localStorage.setItem(SIDEBAR_WIDTH_KEY, String(value))
  const finishDrag = () => {
    if (!drag.current) return
    saveWidth(drag.current.width)
    drag.current = null
    setResizing(false)
  }
  const displayedWidth = `min(${width}px, max(${MIN_SIDEBAR_WIDTH}px, 50vw))`

  return (
    <>
      <div
        ref={sidebarShell}
        id="paper-sidebar"
        style={{
          width: collapsed ? 0 : displayedWidth,
          opacity: collapsed ? 0 : 1,
          transform: collapsed ? 'translateX(-14px)' : 'translateX(0px)',
          transitionProperty: resizing ? 'none' : undefined
        }}
        className="sidebar-shell shrink-0 h-full overflow-hidden"
      >
        <div style={{ width: displayedWidth }} className="h-full">
          <Sidebar />
        </div>
      </div>
      {!collapsed && (
        <div
          role="separator"
          tabIndex={0}
          aria-label="调整文献库宽度"
          aria-orientation="vertical"
          aria-controls="paper-sidebar"
          aria-valuemin={MIN_SIDEBAR_WIDTH}
          aria-valuemax={maxWidth()}
          aria-valuenow={clampWidth(width)}
          title="左右拖动调整文献库宽度"
          className="panel-resize-handle shrink-0 cursor-col-resize touch-none focus-visible:outline-obsidian-accent"
          data-resize-handle-active={resizing ? 'pointer' : undefined}
          onPointerDown={(event) => {
            if (event.button !== 0 || !sidebarShell.current) return
            event.preventDefault()
            const startWidth = Math.round(sidebarShell.current.getBoundingClientRect().width)
            event.currentTarget.setPointerCapture(event.pointerId)
            drag.current = { startX: event.clientX, startWidth, width: startWidth }
            setResizing(true)
          }}
          onPointerMove={(event) => {
            if (!drag.current) return
            const next = clampWidth(drag.current.startWidth + event.clientX - drag.current.startX)
            drag.current.width = next
            setWidth(next)
          }}
          onLostPointerCapture={finishDrag}
          onKeyDown={(event) => {
            const changes: Record<string, number> = {
              ArrowLeft: clampWidth(width) - 16,
              ArrowRight: clampWidth(width) + 16,
              Home: MIN_SIDEBAR_WIDTH,
              End: maxWidth()
            }
            if (!Object.hasOwn(changes, event.key)) return
            event.preventDefault()
            const next = clampWidth(changes[event.key])
            setWidth(next)
            saveWidth(next)
          }}
        />
      )}
    </>
  )
}

function ResizableRightAiDrawer({
  collapsed,
  host,
  parking
}: {
  collapsed: boolean
  host: HTMLDivElement
  parking: React.RefObject<HTMLDivElement | null>
}) {
  const drawerShell = useRef<HTMLDivElement>(null)
  const drag = useRef<{ startX: number; startWidth: number; width: number } | null>(null)
  const [resizing, setResizing] = useState(false)
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem(RIGHT_DRAWER_WIDTH_KEY))
    return saved >= MIN_RIGHT_DRAWER_WIDTH && saved <= MAX_RIGHT_DRAWER_WIDTH ? saved : 430
  })
  const maxWidth = () =>
    Math.max(MIN_RIGHT_DRAWER_WIDTH, Math.min(MAX_RIGHT_DRAWER_WIDTH, Math.floor(window.innerWidth * 0.65)))
  const clampWidth = (value: number) => Math.max(MIN_RIGHT_DRAWER_WIDTH, Math.min(maxWidth(), value))
  const saveWidth = (value: number) => localStorage.setItem(RIGHT_DRAWER_WIDTH_KEY, String(value))
  const finishDrag = () => {
    if (!drag.current) return
    saveWidth(drag.current.width)
    drag.current = null
    setResizing(false)
  }
  const displayedWidth = `min(${width}px, max(${MIN_RIGHT_DRAWER_WIDTH}px, 65vw))`

  return (
    <>
      {!collapsed && (
        <div
          role="separator"
          tabIndex={0}
          aria-label="调整右侧 AI 栏宽度"
          aria-orientation="vertical"
          aria-controls="paper-right-ai-drawer"
          aria-valuemin={MIN_RIGHT_DRAWER_WIDTH}
          aria-valuemax={maxWidth()}
          aria-valuenow={clampWidth(width)}
          title="左右拖动调整 AI / 笔记栏宽度"
          className="panel-resize-handle shrink-0 cursor-col-resize touch-none focus-visible:outline-obsidian-accent"
          data-resize-handle-active={resizing ? 'pointer' : undefined}
          onPointerDown={(event) => {
            if (event.button !== 0 || !drawerShell.current) return
            event.preventDefault()
            const startWidth = Math.round(drawerShell.current.getBoundingClientRect().width)
            event.currentTarget.setPointerCapture(event.pointerId)
            drag.current = { startX: event.clientX, startWidth, width: startWidth }
            setResizing(true)
          }}
          onPointerMove={(event) => {
            if (!drag.current) return
            // Dragging left widens the right drawer, dragging right narrows it
            const next = clampWidth(drag.current.startWidth + (drag.current.startX - event.clientX))
            drag.current.width = next
            setWidth(next)
          }}
          onLostPointerCapture={finishDrag}
          onKeyDown={(event) => {
            const changes: Record<string, number> = {
              ArrowLeft: clampWidth(width) + 16,
              ArrowRight: clampWidth(width) - 16,
              Home: MIN_RIGHT_DRAWER_WIDTH,
              End: maxWidth()
            }
            if (!Object.hasOwn(changes, event.key)) return
            event.preventDefault()
            const next = clampWidth(changes[event.key])
            setWidth(next)
            saveWidth(next)
          }}
        />
      )}
      <div
        ref={drawerShell}
        id="paper-right-ai-drawer"
        style={{
          width: collapsed ? 0 : displayedWidth,
          opacity: collapsed ? 0 : 1,
          transform: collapsed ? 'translateX(18px)' : 'translateX(0px)',
          transitionProperty: resizing ? 'none' : undefined
        }}
        className="sidebar-shell shrink-0 h-full overflow-hidden"
      >
        <div style={{ width: displayedWidth }} className="h-full">
          <PaneSlot host={host} parking={parking} />
        </div>
      </div>
    </>
  )
}

export default function App(): React.ReactElement {
  const restingPanes = useRef<HTMLDivElement>(null)
  const [paneHosts] = useState(() => {
    const createHost = (pane: PaneId) => {
      const host = document.createElement('div')
      host.dataset.workspacePane = pane
      host.className = 'h-full w-full min-w-0 overflow-hidden'
      return host
    }
    return { pdf: createHost('pdf'), bilingual: createHost('bilingual'), 'ai-notes': createHost('ai-notes') }
  })
  const {
    initApp,
    settings,
    sidebarCollapsed,
    layoutPreset,
    visiblePanes,
    detachedPanes,
    toast,
    setSidebarCollapsed,
    setCommandPaletteOpen,
    saveAllChanges,
    undoLastAction,
    redoLastAction,
    stepUiZoom,
    setUiZoom,
    dockAllPanes
  } = useAppStore()

  useEffect(() => {
    initApp()
  }, [initApp])

  useLayoutEffect(() => {
    const parking = restingPanes.current
    if (!parking) return
    for (const host of Object.values(paneHosts)) {
      if (!host.parentElement) relocatePane(host, parking, true)
    }
  }, [paneHosts])

  const { appearance, colorPalette, theme } = settings
  useLayoutEffect(() => {
    const preference = window.matchMedia('(prefers-color-scheme: dark)')
    const selected = readAppearance({ appearance, colorPalette, theme })
    const apply = () => {
      applyAppearance(document.documentElement, selected, preference.matches ? 'dark' : 'light')
    }
    apply()
    if (selected.mode !== 'system') return
    preference.addEventListener('change', apply)
    return () => preference.removeEventListener('change', apply)
  }, [appearance, colorPalette, theme])

  // Main-process OS-level zoom shortcuts (works immediately on startup even if an embedded WebView has focus!)
  useEffect(() => {
    return window.paperApi.ui.onZoomShortcut((action) => {
      if (useAppStore.getState().settingsOpen) return
      if (action === 'in') stepUiZoom(0.1)
      else if (action === 'out') stepUiZoom(-0.1)
      else if (action === 'reset') setUiZoom(1.0)
    })
  }, [stepUiZoom, setUiZoom])

  // Global keyboard shortcuts (custom pane toggles + Ctrl+K, Ctrl+S, Ctrl+ +/-/0 UI zoom)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const state = useAppStore.getState()
      // Skip global shortcuts while user is inside Settings modal (e.g., recording new shortcuts)
      if (state.settingsOpen) return

      if (!DETACHED_PANE_ID) {
        const sc = state.settings.shortcuts
        if (matchesShortcut(e, sc?.toggleSidebar)) {
          e.preventDefault()
          setSidebarCollapsed(!state.sidebarCollapsed)
          return
        }
        if (matchesShortcut(e, sc?.togglePdf)) {
          e.preventDefault()
          state.togglePaneVisible('pdf')
          return
        }
        if (matchesShortcut(e, sc?.toggleBilingual)) {
          e.preventDefault()
          state.togglePaneVisible('bilingual')
          return
        }
        if (matchesShortcut(e, sc?.toggleAiNotes)) {
          e.preventDefault()
          state.togglePaneVisible('ai-notes')
          return
        }
      }

      if (!(e.ctrlKey || e.metaKey)) return
      const key = e.key.toLowerCase()

      if (key === 'k' || key === 'p') {
        if (!DETACHED_PANE_ID) {
          e.preventDefault()
          setCommandPaletteOpen(true)
        }
      } else if (key === 's') {
        e.preventDefault()
        saveAllChanges()
      } else if (key === 'z' && !e.shiftKey) {
        if (e.defaultPrevented) return
        const el = e.target as HTMLElement | null
        const inTextInput =
          el &&
          (el.tagName === 'INPUT' ||
            el.tagName === 'TEXTAREA' ||
            el.isContentEditable ||
            Boolean(el.closest('.cm-editor')))
        if (!inTextInput) {
          e.preventDefault()
          undoLastAction()
        }
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        if (e.defaultPrevented) return
        const el = e.target as HTMLElement | null
        const inTextInput =
          el &&
          (el.tagName === 'INPUT' ||
            el.tagName === 'TEXTAREA' ||
            el.isContentEditable ||
            Boolean(el.closest('.cm-editor')))
        if (!inTextInput) {
          e.preventDefault()
          redoLastAction()
        }
      } else if (e.key === '=' || e.key === '+' || e.code === 'Equal' || e.code === 'NumpadAdd') {
        e.preventDefault()
        stepUiZoom(0.1)
      } else if (e.key === '-' || e.key === '_' || e.code === 'Minus' || e.code === 'NumpadSubtract') {
        e.preventDefault()
        stepUiZoom(-0.1)
      } else if (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') {
        e.preventDefault()
        setUiZoom(1.0)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    setCommandPaletteOpen,
    setSidebarCollapsed,
    saveAllChanges,
    undoLastAction,
    redoLastAction,
    stepUiZoom,
    setUiZoom
  ])

  // If this Electron BrowserWindow is a detached multi-monitor pop-out pane, render the dedicated shell
  if (DETACHED_PANE_ID) {
    return <DetachedWindowShell paneId={DETACHED_PANE_ID} />
  }

  // Compute which panes are currently docked & visible inside the Main Window
  const activeDockedPanes = WORKSPACE_PANES.filter(
    (id) => visiblePanes[id] && !detachedPanes.includes(id)
  )

  const isLSplit = layoutPreset === 'l-split'
  const showLeftPdf = activeDockedPanes.includes('pdf')
  const rightStackPanes = activeDockedPanes.filter((id) => id !== 'pdf')
  const useLSplitTree = isLSplit && rightStackPanes.length === 2

  // In normal horizontal layouts (wide-3pane / classic-3pane), render 'ai-notes' as a smooth sliding right drawer
  // so opening/collapsing glides left/right with spring physics and never jumps PDF scroll position!
  const useRightAiDrawer = !useLSplitTree && !detachedPanes.includes('ai-notes')
  const mainRowPanes = useRightAiDrawer
    ? activeDockedPanes.filter((id) => id !== 'ai-notes')
    : activeDockedPanes

  const layoutKey = `${isLSplit ? 'l-split' : 'row'}:${mainRowPanes.join(',')}`

  return (
    <div className="h-screen w-screen flex flex-col bg-obsidian-bg text-obsidian-text overflow-hidden">
      <TopBar />
      <div ref={restingPanes} aria-hidden="true" className="fixed top-0 left-[-20000px] invisible pointer-events-none" />
      {!detachedPanes.includes('pdf') && createPortal(<PdfViewerPane />, paneHosts.pdf)}
      {!detachedPanes.includes('bilingual') && createPortal(<BilingualPane />, paneHosts.bilingual)}
      {!detachedPanes.includes('ai-notes') && createPortal(
        <RightAiNotesPane shown={visiblePanes['ai-notes']} />, paneHosts['ai-notes']
      )}

      {/* Main Workspace: Smoothly animated collapsible Sidebar + Dynamic Resizable Panes + Sliding Right AI Drawer + Vertical Rail */}
      <div className="flex-1 flex overflow-hidden">
        <ResizableSidebar collapsed={sidebarCollapsed} />

        <div className="flex-1 min-w-0 h-full overflow-hidden">
          {activeDockedPanes.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center gap-3 text-obsidian-muted p-6 text-center">
              <AppWindow size={36} className="text-obsidian-accent opacity-70" />
              <p className="text-base font-medium text-obsidian-text">所有主面板已分离到独立窗口或已隐藏</p>
              <p className="text-xs max-w-sm">
                你可以继续在副屏上的独立窗口中阅读和联动，或点击下方按钮一键将全部窗口吸回主界面。
              </p>
              <button
                onClick={dockAllPanes}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-obsidian-accent hover:bg-obsidian-accentHover text-white text-xs font-medium"
              >
                <ArrowDownLeft size={14} />
                <span>一键收回并显示全部窗口</span>
              </button>
            </div>
          ) : useLSplitTree ? (
            /* L-Split Layout: 1 (Left full-height PDF) | 2 (Top-Right Translation) / 3 (Bottom-Right AI & Notes) */
            <PanelGroup direction="horizontal" key={layoutKey} className="h-full">
              {showLeftPdf && (
                <>
                  <Panel defaultSize={52} minSize={20}>
                    <PaneSlot host={paneHosts.pdf} parking={restingPanes} />
                  </Panel>
                  <PanelResizeHandle className="panel-resize-handle" />
                </>
              )}
              <Panel defaultSize={showLeftPdf ? 48 : 100} minSize={22}>
                <PanelGroup direction="vertical" className="h-full">
                  <Panel defaultSize={50} minSize={18}>
                    <PaneSlot host={paneHosts.bilingual} parking={restingPanes} />
                  </Panel>
                  <PanelResizeHandle className="panel-resize-handle-v" />
                  <Panel defaultSize={50} minSize={18}>
                    <PaneSlot host={paneHosts['ai-notes']} parking={restingPanes} />
                  </Panel>
                </PanelGroup>
              </Panel>
            </PanelGroup>
          ) : mainRowPanes.length > 0 ? (
            <PanelGroup direction="horizontal" key={layoutKey} className="h-full">
              {mainRowPanes.map((paneId, idx) => (
                <React.Fragment key={paneId}>
                  {idx > 0 && <PanelResizeHandle className="panel-resize-handle" />}
                  <Panel
                    defaultSize={Math.floor(100 / mainRowPanes.length)}
                    minSize={18}
                  >
                    <PaneSlot host={paneHosts[paneId]} parking={restingPanes} />
                  </Panel>
                </React.Fragment>
              ))}
            </PanelGroup>
          ) : null}
        </div>

        {/* Smooth Left-Slide-Open / Right-Slide-Collapse 3rd Pane Drawer */}
        {useRightAiDrawer && (
          <ResizableRightAiDrawer
            collapsed={!visiblePanes['ai-notes']}
            host={paneHosts['ai-notes']}
            parking={restingPanes}
          />
        )}

        {/* Far-right vertical AI / Notes Icon Rail — always visible so the bottom quick controls
            (pane toggles / Gemini bridge / settings) stay reachable even if the 3rd pane is detached */}
        <RightAiRail />
      </div>

      {/* Modals & Overlays */}
      <SettingsModal />
      <CommandPalette />
      <NewNoteModal />
      <DownloadProgressPopup />

      {/* Non-blocking Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-4 right-[52px] z-50 px-4 py-2.5 rounded-xl shadow-2xl border text-xs font-medium glass-surface animate-toast-in ${
            toast.type === 'error'
              ? 'bg-rose-950/90 border-rose-500/50 text-rose-100'
              : toast.type === 'success'
                ? 'bg-emerald-950/90 border-emerald-500/50 text-emerald-100'
                : 'bg-obsidian-secondary/95 border-obsidian-accent/60 text-obsidian-text'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  )
}

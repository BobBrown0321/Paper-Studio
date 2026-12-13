import React, { useEffect, useRef, useState } from 'react'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import {
  ArrowLeft,
  ClipboardPaste,
  ExternalLink,
  FilePlus2,
  Languages,
  NotebookPen,
  Plug,
  RefreshCw,
  Rows2,
  Sparkles,
  X
} from 'lucide-react'
import { ClassicRightTab, RightTab, WebAiTarget } from '@shared/types'
import { IS_DETACHED_WINDOW, useAppStore } from '../store/useAppStore'
import { ApiChatPanel } from './ApiChatPanel'
import { AgyPanel } from './AgyPanel'
import { CodexPanel } from './CodexPanel'
import { MarkdownNoteEditor } from './MarkdownNoteEditor'
import { BilingualPane } from './BilingualPane'
import {
  AntigravityIcon,
  ClaudeIcon,
  CodexIcon,
  DeepSeekIcon,
  GeminiIcon,
  ObsidianIcon,
  OpenAIIcon
} from './BrandIcons'

export const RightAiNotesPane: React.FC<{ shown?: boolean }> = ({ shown = true }) => {
  const {
    settings,
    activePdfPath,
    activePdfMeta,
    layoutPreset,
    sidebarCollapsed,
    visiblePanes,
    detachedPanes,
    uiZoom,
    rightTab,
    classicRightTab,
    classicSplitAi,
    settingsOpen,
    commandPaletteOpen,
    newNoteModalOpen,
    windowMenuOpen,
    overlayBlocking,
    setRightTab,
    setClassicRightTab,
    setClassicSplitAi,
    detachPane,
    togglePaneVisible,
    appendToCurrentPaperNote,
    openNewNoteDialog,
    showToast
  } = useAppStore()

  const webHostRef = useRef<HTMLDivElement>(null)

  const isClassic = !IS_DETACHED_WINDOW && layoutPreset === 'classic-3pane'
  const effectiveTab: ClassicRightTab = isClassic
    ? classicSplitAi
      ? rightTab
      : classicRightTab
    : rightTab

  // Keep AGY / Codex / API / Notes panels mounted once opened so switching tabs NEVER unmounts active streams or wipes note undo history!
  const [mountedAiPanels, setMountedAiPanels] = useState<{ agy: boolean; codex: boolean; api: boolean; notes: boolean }>(() => ({
    agy: effectiveTab === 'agy',
    codex: effectiveTab === 'codex',
    api: effectiveTab === 'api',
    notes: effectiveTab === 'notes'
  }))

  useEffect(() => {
    if (effectiveTab === 'agy' || effectiveTab === 'codex' || effectiveTab === 'api' || effectiveTab === 'notes') {
      setMountedAiPanels((prev) => (prev[effectiveTab] ? prev : { ...prev, [effectiveTab]: true }))
    }
  }, [effectiveTab])

  const activeWebTarget: WebAiTarget | null =
    effectiveTab === 'gemini' ||
    effectiveTab === 'deepseek' ||
    effectiveTab === 'claude' ||
    effectiveTab === 'chatgpt'
      ? effectiveTab
      : null

  const webTargetLabel = (t: WebAiTarget) =>
    t === 'gemini' ? 'Gemini' : t === 'deepseek' ? 'DeepSeek' : t === 'claude' ? 'Claude' : 'ChatGPT'

  const handleSelectAiNoteTab = (tabId: RightTab, classicMode = false) => {
    if (classicMode) setClassicRightTab(tabId)
    else setRightTab(tabId)
  }

  const anyModalBlocking =
    settingsOpen || commandPaletteOpen || newNoteModalOpen || windowMenuOpen || overlayBlocking
  const shouldShowWebView = shown && Boolean(activeWebTarget) && !anyModalBlocking
  // Pixel-accurate Electron WebContentsView bounds sync:
  // Multiply DOM CSS rect by webFrame.getZoomFactor() so WebContentsView NEVER drifts when UI Zoom != 100%!
  useEffect(() => {
    const sync = () => {
      if (!shouldShowWebView || !webHostRef.current || !activeWebTarget) {
        window.paperApi.webview.syncBounds(null, { x: 0, y: 0, width: 0, height: 0 }, false)
        return
      }
      const zoom = window.paperApi.ui.getZoomFactor() || 1
      const r = webHostRef.current.getBoundingClientRect()
      window.paperApi.webview.syncBounds(
        activeWebTarget,
        {
          x: Math.round(r.left * zoom),
          y: Math.round(r.top * zoom),
          width: Math.round(r.width * zoom),
          height: Math.round(r.height * zoom)
        },
        true
      )
    }

    sync()
    const ro = new ResizeObserver(sync)
    if (webHostRef.current) ro.observe(webHostRef.current)
    window.addEventListener('resize', sync)

    // Re-sync during and right after sidebar 260ms collapse/expand transition
    const t1 = setTimeout(sync, 120)
    const t2 = setTimeout(sync, 290)

    return () => {
      clearTimeout(t1)
      clearTimeout(t2)
      ro.disconnect()
      window.removeEventListener('resize', sync)
      window.paperApi.webview.syncBounds(null, { x: 0, y: 0, width: 0, height: 0 }, false)
    }
  }, [
    shouldShowWebView,
    activeWebTarget,
    layoutPreset,
    classicSplitAi,
    uiZoom,
    sidebarCollapsed,
    visiblePanes,
    detachedPanes
  ])

  const handleCaptureToPaperNote = async (target: WebAiTarget) => {
    const res = await window.paperApi.webview.captureLastResponse(target)
    if (!res.ok || !res.markdown) {
      showToast(res.reason || '未能捕获网页回复，请先等 AI 输出完成', 'error')
      return
    }
    const label = `${webTargetLabel(target)} 网页端`
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false })
    await appendToCurrentPaperNote(`### ${label} 问答摘录 (${time})\n\n${res.markdown}`)
  }

  const handleCaptureToNewNote = async (target: WebAiTarget) => {
    const res = await window.paperApi.webview.captureLastResponse(target)
    if (!res.ok || !res.markdown) {
      showToast(res.reason || '未能捕获网页回复，请先等 AI 输出完成', 'error')
      return
    }
    openNewNoteDialog(res.markdown)
  }

  const handleClipboardToPaperNote = async () => {
    const res = await window.paperApi.webview.readClipboardMarkdown()
    if (!res.ok || !res.markdown) {
      showToast(res.reason || '剪贴板无可用内容', 'error')
      return
    }
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false })
    await appendToCurrentPaperNote(`### 网页端 AI 剪贴板导入 (${time})\n\n${res.markdown}`)
  }

  const renderAiOrNotesBody = () => {
    return (
      <div className="flex-1 flex flex-col overflow-hidden">
        {activeWebTarget && (
          <div className="flex-1 flex flex-col overflow-hidden">
            {/* Minimalist Web AI Action Bar */}
            <div className="h-8 shrink-0 bg-obsidian-tertiary border-b border-obsidian-border px-2 flex items-center justify-between gap-1 text-xs">
              <div className="flex items-center gap-0.5">
                <button
                  onClick={() => window.paperApi.webview.goBack(activeWebTarget)}
                  title="后退"
                  className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text"
                >
                  <ArrowLeft size={13} />
                </button>
                <button
                  onClick={() => window.paperApi.webview.reload(activeWebTarget)}
                  title="刷新"
                  className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text"
                >
                  <RefreshCw size={13} />
                </button>
                <button
                  onClick={() => window.paperApi.webview.openExternal(activeWebTarget)}
                  title="在外部浏览器中打开"
                  className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-accent"
                >
                  <ExternalLink size={13} />
                </button>
              </div>

              <div className="flex items-center gap-1">
                <button
                  onClick={handleClipboardToPaperNote}
                  title="将剪贴板中的 AI 回复一键导入当前论文笔记"
                  className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-accent"
                >
                  <ClipboardPaste size={13} />
                </button>
                <button
                  onClick={() => handleCaptureToPaperNote(activeWebTarget)}
                  title="抓取网页最新一条 AI 回复并追加到当前论文笔记"
                  className="flex items-center gap-1 px-2 py-0.5 rounded bg-obsidian-accent hover:bg-obsidian-accentHover text-white text-[11px] font-medium"
                >
                  <NotebookPen size={11} />
                  <span>存笔记</span>
                </button>
                <button
                  onClick={() => handleCaptureToNewNote(activeWebTarget)}
                  title="将回复新建为独立 Obsidian 笔记"
                  className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-accent"
                >
                  <FilePlus2 size={13} />
                </button>
              </div>
            </div>

            {/* Native Electron WebContentsView Host */}
            <div
              ref={webHostRef}
              className="flex-1 bg-obsidian-bg relative flex items-center justify-center text-xs text-obsidian-muted"
            >
              {anyModalBlocking ? (
                <span>菜单/弹窗打开期间已暂时收起网页视图</span>
              ) : (
                <span>正在加载 {webTargetLabel(activeWebTarget)}...</span>
              )}
            </div>
          </div>
        )}

        {mountedAiPanels.agy && (
          <div className={effectiveTab === 'agy' ? 'flex-1 flex flex-col overflow-hidden' : 'hidden'}>
            <AgyPanel />
          </div>
        )}
        {mountedAiPanels.codex && (
          <div className={effectiveTab === 'codex' ? 'flex-1 flex flex-col overflow-hidden' : 'hidden'}>
            <CodexPanel />
          </div>
        )}
        {mountedAiPanels.api && (
          <div className={effectiveTab === 'api' ? 'flex-1 flex flex-col overflow-hidden' : 'hidden'}>
            <ApiChatPanel />
          </div>
        )}
        {mountedAiPanels.notes && (
          <div className={effectiveTab === 'notes' ? 'flex-1 flex flex-col overflow-hidden' : 'hidden'}>
            <MarkdownNoteEditor scope="vault" />
          </div>
        )}
        {effectiveTab === 'bilingual' && <BilingualPane />}
      </div>
    )
  }

  const allAiNoteTabs: Array<{ id: RightTab; label: string; icon: React.ReactNode }> = [
    { id: 'agy', label: 'AGY', icon: <AntigravityIcon size={13} /> },
    { id: 'codex', label: 'Codex', icon: <CodexIcon size={13} /> },
    { id: 'api', label: 'API', icon: <Plug size={13} /> },
    { id: 'gemini', label: 'Gemini', icon: <GeminiIcon size={13} /> },
    { id: 'deepseek', label: 'DeepSeek', icon: <DeepSeekIcon size={13} /> },
    { id: 'claude', label: 'Claude', icon: <ClaudeIcon size={13} /> },
    { id: 'chatgpt', label: 'GPT', icon: <OpenAIIcon size={13} /> },
    { id: 'notes', label: '笔记', icon: <ObsidianIcon size={13} /> }
  ]

  const enabledTabsSet = new Set<RightTab>(
    settings.enabledRightTabs && settings.enabledRightTabs.length > 0
      ? settings.enabledRightTabs
      : ['agy', 'codex', 'api', 'gemini', 'deepseek', 'claude', 'chatgpt', 'notes']
  )
  const aiNoteTabs = allAiNoteTabs.filter((t) => enabledTabsSet.has(t.id))

  // If the active tab was just disabled in Settings, switch cleanly to the first enabled tab
  useEffect(() => {
    if (aiNoteTabs.length === 0) return
    if (!enabledTabsSet.has(rightTab)) {
      setRightTab(aiNoteTabs[0].id)
    }
  }, [settings.enabledRightTabs, rightTab])

  if (isClassic && classicSplitAi) {
    return (
      <PanelGroup direction="vertical" className="h-full">
        <Panel defaultSize={48} minSize={24}>
          <div className="h-full flex flex-col overflow-hidden">
            <div className="h-7 shrink-0 bg-obsidian-secondary border-b border-obsidian-border px-2 flex items-center justify-between text-xs">
              <span className="font-medium text-obsidian-accent flex items-center gap-1">
                <Languages size={13} />
                <span>中英对照</span>
              </span>
              <button
                onClick={() => setClassicSplitAi(false)}
                className="text-obsidian-muted hover:text-obsidian-text underline text-[11px]"
              >
                退出分屏
              </button>
            </div>
            <div className="flex-1 overflow-hidden">
              <BilingualPane />
            </div>
          </div>
        </Panel>
        <PanelResizeHandle className="panel-resize-handle-v" />
        <Panel defaultSize={52} minSize={24}>
          <div className="h-full flex flex-col bg-obsidian-bg overflow-hidden">
            <div className="h-9 shrink-0 bg-obsidian-secondary border-b border-obsidian-border px-2 flex items-center gap-1">
              {aiNoteTabs.map((t) => (
                <button
                  key={t.id}
                  onClick={() => handleSelectAiNoteTab(t.id, false)}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs ${
                    rightTab === t.id
                      ? 'bg-obsidian-accent text-white font-medium'
                      : 'text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-hover'
                  }`}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              ))}
            </div>
            <div className="flex-1 flex flex-col overflow-hidden">{renderAiOrNotesBody()}</div>
          </div>
        </Panel>
      </PanelGroup>
    )
  }

  const activeTabMeta =
    effectiveTab === 'bilingual'
      ? { label: '中英对照', icon: <Languages size={13} /> }
      : allAiNoteTabs.find((t) => t.id === effectiveTab) || { label: 'AI 面板', icon: <Sparkles size={13} /> }

  return (
    <div className="h-full flex flex-col bg-obsidian-bg overflow-hidden">
      {/* Main window uses the far-right vertical RightAiRail; detached windows keep the horizontal tab bar */}
      {IS_DETACHED_WINDOW ? (
        <div className="h-10 shrink-0 bg-obsidian-secondary border-b border-obsidian-border px-2 flex items-center justify-between gap-1">
          <div className="flex items-center gap-0.5 overflow-x-auto">
            {aiNoteTabs.map((t) => {
              const active = rightTab === t.id
              return (
                <button
                  key={t.id}
                  onClick={() => handleSelectAiNoteTab(t.id, false)}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs shrink-0 ${
                    active
                      ? 'bg-obsidian-accent text-white font-medium'
                      : 'text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-hover'
                  }`}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              )
            })}
          </div>
        </div>
      ) : (
        <div className="h-8 shrink-0 bg-obsidian-secondary border-b border-obsidian-border px-2.5 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 font-medium text-obsidian-text min-w-0">
            <span className="text-obsidian-accent shrink-0">{activeTabMeta.icon}</span>
            <span className="truncate">{activeTabMeta.label}</span>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {isClassic && (
              <button
                onClick={() => setClassicSplitAi(true)}
                title="上下分屏：上方中英对照 + 下方 AI 问答/笔记"
                className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text"
              >
                <Rows2 size={13} />
              </button>
            )}
            <button
              onClick={() => detachPane('ai-notes')}
              title="分离到独立窗口"
              className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-accent"
            >
              <ExternalLink size={13} />
            </button>
            <button
              onClick={() => togglePaneVisible('ai-notes')}
              title="收起面板"
              className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-rose-400"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      )}

      {/* Body */}
      <div className="flex-1 flex flex-col overflow-hidden">{renderAiOrNotesBody()}</div>
    </div>
  )
}

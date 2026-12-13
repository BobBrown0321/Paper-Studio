import React, { useEffect, useState } from 'react'
import {
  ArrowDownLeft,
  BookOpen,
  FileText,
  Languages,
  Minus,
  Pin,
  PinOff,
  Sparkles,
  Square,
  X
} from 'lucide-react'
import { PaneId } from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import { PdfViewerPane } from './PdfViewerPane'
import { BilingualPane } from './BilingualPane'
import { RightAiNotesPane } from './RightAiNotesPane'
import { NewNoteModal } from './CommandPalette'

const PANE_META: Record<PaneId, { label: string; icon: React.ReactNode }> = {
  pdf: { label: '原文 PDF（独立窗口）', icon: <FileText size={15} className="text-rose-400" /> },
  bilingual: { label: '中英对照 pdf2zh（独立窗口）', icon: <Languages size={15} className="text-obsidian-accent" /> },
  'ai-notes': { label: 'AI 问答与笔记（独立窗口）', icon: <Sparkles size={15} className="text-obsidian-accent" /> }
}

export const DetachedWindowShell: React.FC<{ paneId: PaneId }> = ({ paneId }) => {
  const { activePdfPath, toast, dockPane } = useAppStore()
  const [pinned, setPinned] = useState(false)
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    window.paperApi.window.isMaximized().then(setMaximized).catch(() => {})
    return window.paperApi.window.onMaximizedChanged(setMaximized)
  }, [])

  const meta = PANE_META[paneId]
  const paperName = activePdfPath ? activePdfPath.split(/[\\/]/).pop() : '等待主窗口选择论文...'

  return (
    <div className="h-screen w-screen flex flex-col bg-obsidian-bg text-obsidian-text overflow-hidden">
      {/* Frameless Detached Window Titlebar */}
      <header
        onDoubleClick={async (e) => {
          if ((e.target as HTMLElement).closest('.app-no-drag')) return
          const next = await window.paperApi.window.toggleMaximize()
          setMaximized(next)
        }}
        className="h-10 shrink-0 bg-obsidian-secondary border-b border-obsidian-border pl-3 pr-0 flex items-center justify-between gap-2 text-xs app-drag select-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          <BookOpen size={14} className="text-obsidian-accent shrink-0" />
          <span className="flex items-center gap-1.5 font-semibold text-obsidian-text shrink-0">
            {meta.icon}
            <span>{meta.label}</span>
          </span>
          <span className="text-obsidian-muted">/</span>
          <span className="truncate text-obsidian-muted max-w-[300px]" title={activePdfPath || ''}>
            {paperName}
          </span>
        </div>

        <div className="flex items-center gap-1.5 h-full shrink-0 app-no-drag">
          <button
            onClick={async () => {
              const next = await window.paperApi.window.toggleAlwaysOnTop()
              setPinned(next)
            }}
            title={pinned ? '取消窗口置顶' : '窗口置顶（Always on Top）'}
            className={`flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] ${
              pinned
                ? 'bg-obsidian-accent text-white border-obsidian-accent font-medium'
                : 'bg-obsidian-bg border-obsidian-border text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-hover'
            }`}
          >
            {pinned ? <PinOff size={12} /> : <Pin size={12} />}
            <span>{pinned ? '已置顶' : '置顶'}</span>
          </button>

          <button
            onClick={() => dockPane(paneId)}
            title="吸回主窗口合并显示"
            className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-obsidian-tertiary hover:bg-obsidian-hover border border-obsidian-border text-obsidian-text text-[11px] font-medium"
          >
            <ArrowDownLeft size={13} className="text-obsidian-accent" />
            <span>吸回主窗口</span>
          </button>

          <div className="flex items-center h-full ml-1 border-l border-obsidian-border">
            <button
              onClick={() => window.paperApi.window.minimize()}
              title="最小化"
              className="h-full px-3 hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text flex items-center"
            >
              <Minus size={13} />
            </button>
            <button
              onClick={async () => {
                const next = await window.paperApi.window.toggleMaximize()
                setMaximized(next)
              }}
              title={maximized ? '还原' : '最大化'}
              className="h-full px-3 hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text flex items-center"
            >
              <Square size={11} />
            </button>
            <button
              onClick={() => window.paperApi.window.close()}
              title="关闭并返回主窗口"
              className="h-full px-3 hover:bg-rose-600 text-obsidian-muted hover:text-white flex items-center"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      </header>

      {/* Detached Pane Body */}
      <div className="flex-1 overflow-hidden">
        {paneId === 'pdf' && <PdfViewerPane />}
        {paneId === 'bilingual' && <BilingualPane />}
        {paneId === 'ai-notes' && <RightAiNotesPane />}
      </div>

      <NewNoteModal />

      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-50 px-3.5 py-2 rounded-xl shadow-2xl border text-xs font-medium glass-surface animate-toast-in ${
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

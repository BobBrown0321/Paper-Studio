import React, { useMemo, useState } from 'react'
import { Columns3, FilePlus2, FileText, Languages, NotebookPen, Search, Settings, X } from 'lucide-react'
import { FileTreeNode } from '@shared/types'
import { useAppStore } from '../store/useAppStore'

function flattenFiles(nodes: FileTreeNode[]): FileTreeNode[] {
  const out: FileTreeNode[] = []
  for (const n of nodes) {
    if (n.type === 'file') out.push(n)
    if (n.children) out.push(...flattenFiles(n.children))
  }
  return out
}

export const CommandPalette: React.FC = () => {
  const {
    commandPaletteOpen,
    fileTree,
    layoutPreset,
    currentPage,
    setCommandPaletteOpen,
    openPdf,
    openMarkdownNote,
    setLayoutPreset,
    startTranslation,
    setSettingsOpen,
    openNewNoteDialog
  } = useAppStore()

  const [query, setQuery] = useState('')

  const allFiles = useMemo(() => flattenFiles(fileTree), [fileTree])
  const matchedFiles = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return allFiles.slice(0, 12)
    return allFiles.filter((f) => f.relativePath.toLowerCase().includes(q)).slice(0, 15)
  }, [allFiles, query])

  if (!commandPaletteOpen) return null

  const close = () => {
    setQuery('')
    setCommandPaletteOpen(false)
  }

  return (
    <div
      onClick={close}
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-start justify-center pt-20 p-4 animate-backdrop-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-xl bg-obsidian-secondary/95 glass-surface border border-obsidian-border shadow-2xl overflow-hidden text-xs animate-modal-in"
      >
        <div className="flex items-center gap-2 px-3 py-2.5 border-b border-obsidian-border">
          <Search size={15} className="text-obsidian-accent shrink-0" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') close()
            }}
            placeholder="搜索论文 PDF、Obsidian 笔记，或执行快捷命令..."
            className="flex-1 bg-transparent outline-none text-sm text-obsidian-text placeholder:text-obsidian-muted"
          />
          <button onClick={close} className="text-obsidian-muted hover:text-obsidian-text">
            <X size={15} />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto p-1.5 space-y-0.5">
          {/* Quick commands */}
          {!query.trim() && (
            <div className="pb-1.5 mb-1.5 border-b border-obsidian-border space-y-0.5">
              <div className="px-2 py-1 text-[10px] font-semibold text-obsidian-muted uppercase">快捷命令</div>
              <button
                onClick={() => {
                  setLayoutPreset(layoutPreset === 'l-split' ? 'wide-3pane' : 'l-split')
                  close()
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-obsidian-hover text-left"
              >
                <Columns3 size={13} className="text-obsidian-accent" />
                <span>切换窗口排布（当前：{layoutPreset === 'l-split' ? '左1右2上下分栏' : '三栏并排'}）</span>
              </button>
              <button
                onClick={() => {
                  startTranslation('page', currentPage)
                  close()
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-obsidian-hover text-left"
              >
                <Languages size={13} className="text-obsidian-accent" />
                <span>优先翻译当前第 {currentPage} 页 (pdf2zh)</span>
              </button>
              <button
                onClick={() => {
                  close()
                  openNewNoteDialog('')
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-obsidian-hover text-left"
              >
                <FilePlus2 size={13} className="text-obsidian-accent" />
                <span>新建一篇独立 Obsidian 笔记</span>
              </button>
              <button
                onClick={() => {
                  close()
                  setSettingsOpen(true)
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-obsidian-hover text-left"
              >
                <Settings size={13} className="text-obsidian-accent" />
                <span>打开设置（API Key / pdf2zh 引擎）</span>
              </button>
            </div>
          )}

          {/* Matched Vault Files */}
          <div className="px-2 py-1 text-[10px] font-semibold text-obsidian-muted uppercase">
            本地文献库 ({matchedFiles.length})
          </div>
          {matchedFiles.length === 0 ? (
            <div className="px-3 py-4 text-center text-obsidian-muted">未找到匹配的 PDF 或 Markdown 文件</div>
          ) : (
            matchedFiles.map((f) => (
              <button
                key={f.path}
                onClick={() => {
                  if (f.ext === '.pdf') openPdf(f.path)
                  else openMarkdownNote(f.path)
                  close()
                }}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded hover:bg-obsidian-hover text-left"
              >
                <span className="flex items-center gap-2 min-w-0">
                  {f.ext === '.pdf' ? (
                    <FileText size={13} className="text-rose-400 shrink-0" />
                  ) : (
                    <NotebookPen size={13} className="text-obsidian-accent shrink-0" />
                  )}
                  <span className="truncate text-obsidian-text">{f.name}</span>
                </span>
                <span className="text-[10px] text-obsidian-muted truncate max-w-[180px]">{f.relativePath}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  )
}

export const NewNoteModal: React.FC = () => {
  const {
    vaultPath,
    activePdfPath,
    newNoteModalOpen,
    newNoteDraftBody,
    closeNewNoteDialog,
    confirmCreateStandaloneNote
  } = useAppStore()
  const [title, setTitle] = useState('')
  const inputRef = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    if (!newNoteModalOpen) return
    let cancelled = false
    const fallback = '笔记1'
    setTitle(fallback)

    if (vaultPath) {
      window.paperApi.notes
        .suggestTitle(vaultPath, newNoteDraftBody || '', activePdfPath ?? undefined)
        .then((suggested) => {
          if (cancelled) return
          setTitle(suggested || fallback)
          requestAnimationFrame(() => {
            inputRef.current?.focus()
            inputRef.current?.select()
          })
        })
        .catch(() => {
          if (!cancelled) {
            requestAnimationFrame(() => {
              inputRef.current?.focus()
              inputRef.current?.select()
            })
          }
        })
    } else {
      requestAnimationFrame(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      })
    }
    return () => {
      cancelled = true
    }
  }, [newNoteModalOpen, newNoteDraftBody, vaultPath, activePdfPath])

  if (!newNoteModalOpen) return null

  const vaultName = vaultPath ? vaultPath.split(/[\\/]/).pop() || 'vault' : 'vault'
  const paperStem = activePdfPath
    ? (activePdfPath.split(/[\\/]/).pop() || '').replace(/\.pdf$/i, '')
    : ''
  const targetHint = paperStem ? `${vaultName}_data/${paperStem}/${title.trim() || '笔记1'}.md` : `${vaultName}_data/${title.trim() || '笔记1'}.md`

  const submit = () => {
    if (!title.trim()) return
    confirmCreateStandaloneNote(title.trim(), newNoteDraftBody || '')
  }

  return (
    <div
      onClick={closeNewNoteDialog}
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4 animate-backdrop-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl bg-obsidian-secondary border border-obsidian-border shadow-2xl overflow-hidden text-xs animate-modal-in"
      >
        <div className="px-4 py-3 border-b border-obsidian-border flex items-center justify-between">
          <span className="text-sm font-semibold text-obsidian-text flex items-center gap-1.5">
            <FilePlus2 size={15} className="text-obsidian-accent" />
            <span>导出笔记</span>
          </span>
          <button onClick={closeNewNoteDialog} className="text-obsidian-muted hover:text-obsidian-text">
            <X size={15} />
          </button>
        </div>

        <div className="p-4 space-y-2.5">
          <label className="block">
            <span className="text-obsidian-muted">笔记文件名（可直接回车使用默认名称，或修改重命名）</span>
            <input
              ref={inputRef}
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  submit()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  closeNewNoteDialog()
                }
              }}
              placeholder="例如：笔记1_公式推导"
              className="mt-1.5 w-full px-3 py-2 rounded-lg bg-obsidian-bg border border-obsidian-border text-obsidian-text outline-none focus:border-obsidian-accent text-sm"
            />
          </label>
          <div className="text-[11px] font-mono text-obsidian-muted truncate" title={targetHint}>
            保存位置：{targetHint}
          </div>
        </div>

        <div className="px-4 py-2.5 border-t border-obsidian-border flex justify-end gap-2 bg-obsidian-tertiary">
          <button
            onClick={closeNewNoteDialog}
            className="px-3 py-1.5 rounded-lg border border-obsidian-border hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text"
          >
            取消 (Esc)
          </button>
          <button
            disabled={!title.trim()}
            onClick={submit}
            className="px-4 py-1.5 rounded-lg bg-obsidian-accent hover:bg-obsidian-accentHover text-white font-medium disabled:opacity-40"
          >
            导出笔记 (Enter)
          </button>
        </div>
      </div>
    </div>
  )
}

import { flushNotes, remapNotePaths } from '../store/useAppStore'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bookmark,
  BookOpen,
  Check,
  ChevronDown,
  FilePlus2,
  FolderOpen,
  ListTree,
  NotebookPen,
  Pencil,
  Save,
  Send,
  Trash2,
  X
} from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { renderMarkdownWithToc } from '../utils/markdown'
import { useNotePosition } from '../utils/notePosition'
import { ObsidianLiveEditor } from './ObsidianLiveEditor'

type EditorViewMode = 'edit' | 'reading'

interface PaperNoteItem {
  path: string
  name: string
  stem: string
  isPrimary: boolean
  bytes: number
  mtimeMs: number
}

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  return `${(bytes / 1024).toFixed(1)} KB`
}

function computeNextPaperNoteIndex(notes: PaperNoteItem[]): number {
  let maxNum = 0
  for (const item of notes) {
    const m = item.stem.match(/^笔记(\d+)/)
    if (m) {
      const n = parseInt(m[1], 10)
      if (!isNaN(n) && n > maxNum) maxNum = n
    }
  }
  return maxNum + 1
}

export const MarkdownNoteEditor: React.FC<{ scope?: 'vault' | 'paper' }> = ({ scope = 'vault' }) => {
  const {
    vaultPath,
    activePdfPath,
    fileTree,
    activeNotePath,
    activeNoteContent,
    noteDirty,
    setActiveNoteContent,
    saveActiveNote,
    paperNotePath,
    paperNoteContent,
    paperNoteDirty,
    openPaperNote,
    setPaperNoteContent,
    savePaperNote,
    createNumberedPaperNote,
    refreshVaultTree,
    recordVaultUndo,
    sendNoteToAi,
    requestJumpToPage,
    showToast
  } = useAppStore()

  const isPaperScope = scope === 'paper'
  const currentPath = isPaperScope ? paperNotePath : activeNotePath
  const currentContent = isPaperScope ? paperNoteContent : activeNoteContent
  const currentDirty = isPaperScope ? paperNoteDirty : noteDirty
  const setCurrentContent = isPaperScope ? setPaperNoteContent : setActiveNoteContent
  const saveCurrentNote = isPaperScope ? savePaperNote : saveActiveNote

  const [viewMode, setViewMode] = useState<EditorViewMode>('edit')
  const [tocOpen, setTocOpen] = useState(true)
  const [activeSectionId, setActiveSectionId] = useState('')
  const [hoverFloatIdx, setHoverFloatIdx] = useState<number | null>(null)
  const [hoverCardTop, setHoverCardTop] = useState(120)

  // Paper-scope note switcher + numbered "笔记x - 命名" creator
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [creatingNote, setCreatingNote] = useState(false)
  const [newNoteCustomName, setNewNoteCustomName] = useState('')
  const [paperNotes, setPaperNotes] = useState<PaperNoteItem[]>([])
  const [paperNotesDir, setPaperNotesDir] = useState('')
  const [renamingPath, setRenamingPath] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')

  const switcherWrapRef = useRef<HTMLDivElement>(null)
  const railRef = useRef<HTMLDivElement>(null)
  const hoverLeaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const loadPaperNotes = useCallback(async () => {
    if (!isPaperScope || !vaultPath || !activePdfPath) {
      setPaperNotes([])
      setPaperNotesDir('')
      return
    }
    try {
      const res = await window.paperApi.notes.listForPaper(vaultPath, activePdfPath)
      setPaperNotes(res.notes || [])
      setPaperNotesDir(res.dirPath || '')
    } catch {
      // ignore
    }
  }, [isPaperScope, vaultPath, activePdfPath])

  useEffect(() => {
    if (!isPaperScope) return
    void loadPaperNotes()
  }, [isPaperScope, loadPaperNotes, paperNotePath, fileTree])

  useEffect(() => {
    if (!switcherOpen) return
    const onDown = (e: MouseEvent) => {
      if (switcherWrapRef.current && !switcherWrapRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false)
        setRenamingPath(null)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSwitcherOpen(false)
        setRenamingPath(null)
      }
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [switcherOpen])

  const { html: renderedHtml, headings: tocHeadings } = useMemo(
    () => (viewMode === 'reading' ? renderMarkdownWithToc(currentContent, true) : { html: '', headings: [] }),
    [currentContent, viewMode]
  )

  const { editorRef, readingScrollRef, remember } = useNotePosition(
    currentPath ? scope + '|' + currentPath : '', viewMode, renderedHtml
  )
  const toggleViewMode = useCallback(() => {
    remember.current()
    setHoverFloatIdx(null)
    setViewMode(prev => prev === 'edit' ? 'reading' : 'edit')
  }, [remember])

  const tocVisible = viewMode === 'reading' && tocOpen && tocHeadings.length > 0
  const hoveredHeadingIdx =
    hoverFloatIdx !== null && tocHeadings.length > 0
      ? Math.max(0, Math.min(tocHeadings.length - 1, Math.round(hoverFloatIdx)))
      : null
  const hoveredHeading = hoveredHeadingIdx !== null ? tocHeadings[hoveredHeadingIdx] : null

  useEffect(() => {
    return () => {
      if (hoverLeaveTimerRef.current) clearTimeout(hoverLeaveTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (viewMode !== 'reading' || tocHeadings.length === 0) return
    const container = readingScrollRef.current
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
  }, [viewMode, tocHeadings, renderedHtml])

  const scrollToSection = useCallback((id: string) => {
    const container = readingScrollRef.current
    if (!container) return
    const target = container.querySelector<HTMLElement>(`#${CSS.escape(id)}`)
    if (target) {
      container.scrollTo({ top: Math.max(0, target.offsetTop - 16), behavior: 'smooth' })
      setActiveSectionId(id)
    }
  }, [])

  const handleJumpToPdfPage = useCallback(
    (page: number) => {
      if (page > 0) {
        requestJumpToPage(page)
        showToast(`已跳转到原文第 ${page} 页`, 'info')
      }
    },
    [requestJumpToPage, showToast]
  )

  const handlePasteImage = useCallback(
    async (dataUrl: string, fileName?: string): Promise<string | null> => {
      if (!vaultPath) {
        showToast('请先选择论文库目录，再粘贴图片到笔记', 'error')
        return null
      }
      try {
        const stem = fileName && !/^image\./i.test(fileName) ? fileName.replace(/\.[^.]+$/, '') : 'Pasted_image'
        const relPath = await window.paperApi.notes.saveAsset(vaultPath, dataUrl, stem)
        void window.paperApi.ui.clearCropClipboard().catch(() => {})
        const vaultName = vaultPath.split(/[\\/]/).filter(Boolean).pop() || 'vault'
        showToast(`图片已保存到 ${vaultName}_data/图片`, 'success')
        return relPath
      } catch (err) {
        showToast(`保存截图失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
        return null
      }
    },
    [vaultPath, showToast]
  )

  const handlePreviewClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement
    const anchor = target.closest('[data-pdf-page]') as HTMLElement | null
    if (anchor) {
      e.preventDefault()
      handleJumpToPdfPage(Number(anchor.getAttribute('data-pdf-page')))
    }
  }

  const handleCreateNumberedNote = async () => {
    const created = await createNumberedPaperNote(newNoteCustomName)
    if (created) {
      setCreatingNote(false)
      setNewNoteCustomName('')
      setSwitcherOpen(false)
      setViewMode('edit')
      await loadPaperNotes()
    }
  }

  const handleCommitRename = async () => {
    const oldPath = renamingPath
    const draft = renameDraft.trim()
    setRenamingPath(null)
    if (!oldPath || !draft) return
    try {
      if (!await flushNotes()) return
      const nextPath = await window.paperApi.vault.rename(oldPath, draft)
      if (nextPath !== oldPath) {
        remapNotePaths(oldPath, nextPath)
        recordVaultUndo(`重命名笔记 ${draft}`)
        await refreshVaultTree()
        await loadPaperNotes()
        if (paperNotePath === oldPath) {
          await openPaperNote(nextPath)
        }
        showToast('笔记重命名成功', 'success')
      }
    } catch (err) {
      showToast(`重命名失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }

  const handleTrashNote = async (item: PaperNoteItem, e: React.MouseEvent) => {
    e.stopPropagation()
    try {
      if (!await flushNotes()) return
      const res = await window.paperApi.vault.trash(item.path)
      if (res.ok) {
        remapNotePaths(item.path, null)
        if (res.canUndo) recordVaultUndo(`删除笔记 ${item.name}`)
        await refreshVaultTree()
        const remaining = paperNotes.filter((n) => n.path !== item.path)
        await loadPaperNotes()
        if (paperNotePath === item.path && remaining[0]) {
          await openPaperNote(remaining[0].path)
        }
        showToast(`已移至回收站：${item.name}（Ctrl+Z 可撤回）`, 'info')
      }
    } catch (err) {
      showToast(`删除失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }

  const currentPaperItem = isPaperScope ? paperNotes.find((n) => n.path === currentPath) : undefined
  const nextNoteIndex = computeNextPaperNoteIndex(paperNotes)
  const noteDisplayTitle = currentPath
    ? currentPaperItem?.isPrimary
      ? '主笔记'
      : currentPath.split(/[\\/]/).pop()?.replace(/\.md$/i, '') || '未选择笔记'
    : isPaperScope
      ? '未打开论文'
      : '未选择文献库笔记'

  return (
    <div className="h-full flex flex-col bg-obsidian-bg overflow-hidden relative">
      {/* Note Top Toolbar */}
      <div className="h-9 shrink-0 bg-obsidian-secondary border-b border-obsidian-border px-2.5 flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {isPaperScope ? (
            <>
              {/* Paper Note Switcher Dropdown */}
              <div ref={switcherWrapRef} className="relative min-w-0 max-w-[240px]">
                <button
                  type="button"
                  disabled={!activePdfPath}
                  onClick={() => {
                    if (!switcherOpen) void loadPaperNotes()
                    setSwitcherOpen((v) => !v)
                  }}
                  title={currentPath || '切换当前论文的笔记'}
                  className={`max-w-full flex items-center gap-1.5 px-2 py-1 rounded-md border text-xs transition disabled:opacity-45 ${
                    switcherOpen
                      ? 'bg-obsidian-accent/15 border-obsidian-accent text-obsidian-accent font-medium'
                      : 'bg-obsidian-bg border-obsidian-border text-obsidian-text hover:bg-obsidian-hover'
                  }`}
                >
                  <NotebookPen size={12} className="text-obsidian-accent shrink-0" />
                  <span className="truncate font-medium">{noteDisplayTitle}</span>
                  {paperNotes.length > 1 && (
                    <span className="text-[10px] text-obsidian-muted shrink-0">({paperNotes.length})</span>
                  )}
                  {currentDirty && <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" title="未保存更改" />}
                  <ChevronDown
                    size={12}
                    className={`shrink-0 text-obsidian-muted transition-transform ${switcherOpen ? 'rotate-180' : ''}`}
                  />
                </button>

                {switcherOpen && (
                  <div className="absolute left-0 top-full mt-1.5 w-72 max-w-[80vw] rounded-xl bg-obsidian-secondary border border-obsidian-border shadow-2xl overflow-hidden z-50 animate-pop-in">
                    <div className="px-3 py-2 border-b border-obsidian-border bg-obsidian-tertiary/70 flex items-center justify-between gap-2">
                      <span className="font-semibold text-obsidian-text text-[11.5px] truncate">
                        本篇论文笔记 ({paperNotes.length})
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {paperNotesDir && (
                          <button
                            type="button"
                            onClick={() => window.paperApi.vault.openInExplorer(paperNotesDir)}
                            title="打开本篇论文笔记目录"
                            className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text"
                          >
                            <FolderOpen size={12} />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setSwitcherOpen(false)
                            setCreatingNote(true)
                          }}
                          className="flex items-center gap-1 px-2 py-0.5 rounded bg-obsidian-accent hover:bg-obsidian-accentHover text-white text-[11px] font-medium"
                        >
                          <FilePlus2 size={11} />
                          <span>新建</span>
                        </button>
                      </div>
                    </div>

                    <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
                      {paperNotes.length === 0 ? (
                        <div className="py-4 text-center text-[11px] text-obsidian-muted">暂无笔记</div>
                      ) : (
                        paperNotes.map((item) => {
                          const isActive = currentPath === item.path
                          const isRenaming = renamingPath === item.path
                          return (
                            <div
                              key={item.path}
                              onClick={() => {
                                if (isRenaming) return
                                void openPaperNote(item.path)
                                setSwitcherOpen(false)
                              }}
                              className={`group flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg cursor-pointer transition ${
                                isActive
                                  ? 'bg-obsidian-accent/15 text-obsidian-accent'
                                  : 'hover:bg-obsidian-hover text-obsidian-text'
                              }`}
                            >
                              {isRenaming ? (
                                <div
                                  onClick={(e) => e.stopPropagation()}
                                  className="flex-1 flex items-center gap-1 min-w-0"
                                >
                                  <input
                                    autoFocus
                                    value={renameDraft}
                                    onChange={(e) => setRenameDraft(e.target.value)}
                                    onBlur={() => void handleCommitRename()}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') void handleCommitRename()
                                      else if (e.key === 'Escape') setRenamingPath(null)
                                    }}
                                    className="flex-1 min-w-0 px-2 py-0.5 rounded bg-obsidian-bg border border-obsidian-accent text-xs text-obsidian-text outline-none"
                                  />
                                  <button
                                    type="button"
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => void handleCommitRename()}
                                    className="p-1 rounded bg-obsidian-accent text-white"
                                  >
                                    <Check size={11} />
                                  </button>
                                </div>
                              ) : (
                                <>
                                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                    <NotebookPen
                                      size={12}
                                      className={isActive ? 'text-obsidian-accent shrink-0' : 'text-obsidian-muted shrink-0'}
                                    />
                                    <span className="truncate font-medium text-xs">
                                      {item.isPrimary ? '主笔记' : item.stem}
                                    </span>
                                    {item.isPrimary && (
                                      <span className="px-1.5 rounded bg-obsidian-accent/15 text-obsidian-accent text-[10px] shrink-0">
                                        默认
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-0.5 shrink-0">
                                    <span className="text-[10px] font-mono text-obsidian-muted mr-1">
                                      {fmtSize(item.bytes)}
                                    </span>
                                    {!item.isPrimary && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation()
                                            setRenamingPath(item.path)
                                            setRenameDraft(item.stem)
                                          }}
                                          title="重命名笔记"
                                          className="p-1 rounded opacity-0 group-hover:opacity-100 hover:bg-obsidian-bg text-obsidian-muted hover:text-obsidian-text"
                                        >
                                          <Pencil size={11} />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={(e) => void handleTrashNote(item, e)}
                                          title="移至回收站（Ctrl+Z 可撤回）"
                                          className="p-1 rounded opacity-0 group-hover:opacity-100 hover:bg-rose-500/20 text-obsidian-muted hover:text-rose-400"
                                        >
                                          <Trash2 size={11} />
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </>
                              )}
                            </div>
                          )
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Quick Create Numbered Paper Note Button */}
              {activePdfPath && (
                <button
                  type="button"
                  onClick={() => {
                    void loadPaperNotes()
                    setCreatingNote((v) => !v)
                  }}
                  title={`新建编号论文笔记（自动命名为 笔记${nextNoteIndex} - 自定义名称）`}
                  className={`flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] shrink-0 transition ${
                    creatingNote
                      ? 'bg-obsidian-accent text-white border-obsidian-accent'
                      : 'bg-obsidian-bg border-obsidian-border text-obsidian-muted hover:text-obsidian-accent hover:border-obsidian-accent/60'
                  }`}
                >
                  <FilePlus2 size={12} />
                  <span>新建</span>
                </button>
              )}
            </>
          ) : (
            <>
              <span className="truncate font-medium text-obsidian-text" title={currentPath || ''}>
                {noteDisplayTitle}
              </span>
              {currentDirty && <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" title="未保存更改" />}
            </>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {viewMode === 'reading' && tocHeadings.length > 0 && (
            <button
              type="button"
              onClick={() => setTocOpen((v) => !v)}
              title={tocOpen ? '隐藏侧边章节导航' : '显示侧边章节导航'}
              className={`p-1 rounded transition ${
                tocOpen
                  ? 'bg-obsidian-accent/15 text-obsidian-accent'
                  : 'hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text'
              }`}
            >
              <ListTree size={13} />
            </button>
          )}

          {/* Obsidian-style single toggle between Edit (Live Preview) and Reading View (Ctrl+E) */}
          <button
            type="button"
            onClick={toggleViewMode}
            disabled={!currentPath}
            title={
              viewMode === 'edit'
                ? '当前为编辑模式（实时预览），点击切换到阅读模式 (Ctrl+E)'
                : '当前为阅读模式，点击切换到编辑模式 (Ctrl+E)'
            }
            className={`p-1 rounded transition disabled:opacity-40 ${
              viewMode === 'reading'
                ? 'bg-obsidian-accent/15 text-obsidian-accent'
                : 'hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text'
            }`}
          >
            {viewMode === 'edit' ? <BookOpen size={13} /> : <Pencil size={13} />}
          </button>

          {currentPath && (
            <button
              type="button"
              onClick={() => void sendNoteToAi(currentPath)}
              title="将当前笔记导入到 AI 对话框"
              className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-accent"
            >
              <Send size={13} />
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              void saveCurrentNote()
              showToast('笔记已保存', 'success')
            }}
            disabled={!currentPath}
            title="保存笔记 (Ctrl+S)"
            className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text disabled:opacity-40"
          >
            <Save size={13} />
          </button>

          {currentPath && (
            <button
              type="button"
              onClick={() => window.paperApi.vault.openInExplorer(currentPath)}
              title="在资源管理器中定位该 Markdown 文件"
              className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text"
            >
              <FolderOpen size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Inline Numbered Paper Note Creator Bar: Fixed "笔记x -" Prefix + User Name */}
      {isPaperScope && creatingNote && activePdfPath && (
        <div className="shrink-0 bg-obsidian-tertiary/80 border-b border-obsidian-border px-2.5 py-2 flex items-center gap-1.5 text-xs animate-pop-in">
          <span className="px-2 py-1 rounded-md bg-obsidian-accent/15 border border-obsidian-accent/40 text-obsidian-accent font-mono font-semibold shrink-0 select-none">
            笔记{nextNoteIndex} -
          </span>
          <input
            autoFocus
            value={newNoteCustomName}
            onChange={(e) => setNewNoteCustomName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void handleCreateNumberedNote()
              } else if (e.key === 'Escape') {
                setCreatingNote(false)
                setNewNoteCustomName('')
              }
            }}
            placeholder="输入笔记名称（回车创建，留空则直接命名为 笔记x）..."
            className="flex-1 min-w-0 px-2.5 py-1 rounded-md bg-obsidian-bg border border-obsidian-border text-xs text-obsidian-text outline-none focus:border-obsidian-accent"
          />
          <button
            type="button"
            onClick={() => void handleCreateNumberedNote()}
            className="px-2.5 py-1 rounded-md bg-obsidian-accent hover:bg-obsidian-accentHover text-white font-medium shrink-0"
          >
            创建
          </button>
          <button
            type="button"
            onClick={() => {
              setCreatingNote(false)
              setNewNoteCustomName('')
            }}
            className="p-1 rounded hover:bg-obsidian-hover text-obsidian-muted shrink-0"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Editor / Preview Body */}
      {!currentPath ? (
        <div className="flex-1 flex flex-col items-center justify-center text-xs text-obsidian-muted gap-2.5 p-6 text-center">
          <NotebookPen size={30} className="opacity-40 text-obsidian-accent" />
          {isPaperScope ? (
            <p>在左侧文献库打开一篇论文后，这里将自动显示该论文的主笔记与编号笔记</p>
          ) : (
            <p>在左侧文献库点击任意 Markdown 笔记文件即可在此阅读与编辑</p>
          )}
        </div>
      ) : (
        <div
          className="relative flex-1 min-w-0 flex overflow-hidden outline-none"
          tabIndex={viewMode === 'reading' ? 0 : undefined}
          onKeyDown={(e) => {
            if (!e.defaultPrevented && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e') {
              e.preventDefault()
              toggleViewMode()
            }
          }}
        >
          {/* Keep ObsidianLiveEditor mounted across Edit <-> Reading toggles so Ctrl+Z undo history is never lost */}
          {/* Keep line wrapping measurable while the reading view is visible. */}
          <div className={viewMode === 'edit' ? 'w-full min-w-0 max-w-full h-full overflow-hidden' : 'invisible absolute inset-0 overflow-hidden pointer-events-none'}>
            <ObsidianLiveEditor
              editorRef={editorRef}
              noteKey={currentPath}
              value={currentContent}
              onChange={setCurrentContent}
              onJumpToPdfPage={handleJumpToPdfPage}
              onPasteImage={handlePasteImage}
              onToggleMode={toggleViewMode}
              placeholder="在此编写 Obsidian 双链笔记（实时预览），支持 Ctrl+V 粘贴截图、$LaTeX$ 公式与 [[paper.pdf#page=1]] 页码锚点..."
            />
          </div>
          {viewMode === 'reading' && (
            <div
              className="relative flex-1 min-w-0 h-full overflow-hidden"
              style={{ containerType: 'inline-size' }}
            >
              <div
                ref={readingScrollRef}
                tabIndex={-1}
                onClick={handlePreviewClick}
                className={`relative outline-none w-full min-w-0 max-w-full h-full py-[14px] pb-12 overflow-y-auto overflow-x-hidden md-preview note-reading text-obsidian-text ${
                  tocVisible ? 'pl-[18px] pr-10' : 'px-[18px]'
                }`}
                dangerouslySetInnerHTML={{ __html: renderedHtml }}
              />

              {/* Codex-style Floating Minimalist Wave-Tick Scrubber + Frosted-Glass Section Preview Card */}
              {tocVisible && (
                <nav
                  aria-label="笔记章节导航"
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
                  className="pointer-events-none absolute inset-y-0 right-0 z-30 flex items-center"
                >
                  <div
                    onClick={() => {
                      if (hoveredHeading) scrollToSection(hoveredHeading.id)
                    }}
                    style={{
                      top: `${hoverCardTop}px`,
                      transform: hoveredHeading
                        ? 'translateY(-50%) translateX(0px) scale(1)'
                        : 'translateY(-50%) translateX(10px) scale(0.96)',
                      maxWidth: 'max(0px, calc(100cqw - 3.25rem))',
                      opacity: hoveredHeading ? 1 : 0,
                      transition:
                        'top 190ms cubic-bezier(0.22, 1, 0.36, 1), transform 190ms cubic-bezier(0.22, 1, 0.36, 1), opacity 150ms ease'
                    }}
                    className={`absolute right-11 w-[264px] rounded-2xl bg-obsidian-secondary/92 glass-surface border border-obsidian-border shadow-2xl px-3.5 py-3 text-left ${
                      hoveredHeading ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'
                    }`}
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

                      const parentRect = rail.parentElement?.getBoundingClientRect()
                      if (parentRect) {
                        const cardY = e.clientY - parentRect.top
                        const clampedY = Math.max(76, Math.min(parentRect.height - 76, cardY))
                        setHoverCardTop(clampedY)
                      }
                    }}
                    className="pointer-events-auto flex max-h-[82%] flex-col justify-center py-3 cursor-pointer select-none items-end pl-4 pr-2.5"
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
                          className="w-8 py-[5px] flex items-center justify-end bg-transparent border-0 outline-none active:scale-100"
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
        </div>
      )}
    </div>
  )
}

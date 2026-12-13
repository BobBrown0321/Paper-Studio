import { flushNotes, remapNotePaths } from '../store/useAppStore'
import { CircuitStatus } from './CircuitStatus'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  ClipboardPaste,
  Copy,
  ExternalLink,
  FilePlus2,
  FileText,
  FoldVertical,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Highlighter,
  Info,
  Link,
  ListTree,
  MessageSquarePlus,
  NotebookPen,
  PanelLeftClose,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  UnfoldVertical,
  X
} from 'lucide-react'
import { FileTreeNode, HighlightColor } from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import { PaperDetailsDialog } from './PaperDetailsDialog'

type SidebarTab = 'files' | 'outline' | 'annotations'

interface ContextMenuState {
  x: number
  y: number
  node: FileTreeNode | null // null = right-clicked empty vault space
}

interface QuickCreateState {
  kind: 'folder' | 'note'
  parentDir: string
  draft: string
}

const COLOR_BADGE: Record<string, string> = {
  yellow: 'bg-yellow-400',
  green: 'bg-emerald-400',
  blue: 'bg-sky-400',
  pink: 'bg-pink-400',
  purple: 'bg-purple-400'
}

function collectFolderPaths(nodes: FileTreeNode[]): string[] {
  const out: string[] = []
  for (const n of nodes) {
    if (n.type === 'folder') {
      out.push(n.relativePath)
      if (n.children) out.push(...collectFolderPaths(n.children))
    }
  }
  return out
}

function filterTree(nodes: FileTreeNode[], query: string): FileTreeNode[] {
  if (!query.trim()) return nodes
  const q = query.toLowerCase()
  const out: FileTreeNode[] = []
  for (const node of nodes) {
    if (node.type === 'folder') {
      const children = filterTree(node.children || [], query)
      if (children.length > 0 || node.name.toLowerCase().includes(q)) {
        out.push({ ...node, children })
      }
    } else if (node.name.toLowerCase().includes(q)) {
      out.push(node)
    }
  }
  return out
}

function storageKeyForVault(vaultPath: string): string {
  return `paperstudio:expandedFolders:${vaultPath.toLowerCase()}`
}

function loadExpandedFolders(vaultPath: string): Set<string> {
  if (!vaultPath) return new Set()
  try {
    const raw = localStorage.getItem(storageKeyForVault(vaultPath))
    if (raw) {
      const arr = JSON.parse(raw)
      if (Array.isArray(arr)) return new Set(arr.filter((x) => typeof x === 'string'))
    }
  } catch {
    // ignore
  }
  return new Set()
}

function saveExpandedFolders(vaultPath: string, set: Set<string>): void {
  if (!vaultPath) return
  try {
    localStorage.setItem(storageKeyForVault(vaultPath), JSON.stringify(Array.from(set)))
  } catch {
    // ignore
  }
}

function parentDirOf(filePath: string): string {
  const idx = Math.max(filePath.lastIndexOf('\\'), filePath.lastIndexOf('/'))
  return idx > 0 ? filePath.slice(0, idx) : filePath
}

function normPath(p: string): string {
  return p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
}

const TreeRow: React.FC<{
  node: FileTreeNode
  depth: number
  expandedSet: Set<string>
  forceExpand: boolean
  selectedTreePath: string | null
  dragOverDir: string | null
  renamingPath: string | null
  renameDraft: string
  onSelectNode: (node: FileTreeNode) => void
  onChangeRenameDraft: (val: string) => void
  onCommitRename: () => void
  onCancelRename: () => void
  onToggleFolder: (relPath: string) => void
  onContextMenu: (e: React.MouseEvent, node: FileTreeNode) => void
  onStartDrag: (e: React.DragEvent, node: FileTreeNode) => void
  onDragHoverDir: (dirPath: string | null) => void
  onDropIntoDir: (e: React.DragEvent, targetDir: string) => void
}> = ({
  node,
  depth,
  expandedSet,
  forceExpand,
  selectedTreePath,
  dragOverDir,
  renamingPath,
  renameDraft,
  onSelectNode,
  onChangeRenameDraft,
  onCommitRename,
  onCancelRename,
  onToggleFolder,
  onContextMenu,
  onStartDrag,
  onDragHoverDir,
  onDropIntoDir
}) => {
  const { activePdfPath, activeNotePath, openPdf, openMarkdownNote } = useAppStore()

  const isOpened =
    (node.ext === '.pdf' && activePdfPath === node.path) ||
    (node.ext === '.md' && activeNotePath === node.path)
  const isTreeFocused = selectedTreePath === node.path
  const isRenaming = renamingPath === node.path

  if (node.type === 'folder') {
    const expanded = forceExpand || expandedSet.has(node.relativePath)
    const isDropTarget = dragOverDir !== null && normPath(dragOverDir) === normPath(node.path)
    return (
      <div>
        {isRenaming ? (
          <div
            style={{ paddingLeft: `${depth * 12 + 8}px` }}
            className="flex items-center gap-1.5 py-0.5 pr-2"
          >
            <FolderOpen size={13} className="shrink-0 text-obsidian-accent" />
            <input
              autoFocus
              value={renameDraft}
              onChange={(e) => onChangeRenameDraft(e.target.value)}
              onBlur={onCommitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onCommitRename()
                else if (e.key === 'Escape') onCancelRename()
              }}
              className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-obsidian-bg border border-obsidian-accent text-xs text-obsidian-text outline-none"
            />
          </div>
        ) : (
          <button
            draggable
            onDragStart={(e) => onStartDrag(e, node)}
            onDragOver={(e) => {
              e.preventDefault()
              e.stopPropagation()
              onDragHoverDir(node.path)
            }}
            onDragLeave={(e) => {
              e.stopPropagation()
              if (isDropTarget) onDragHoverDir(null)
            }}
            onDrop={(e) => {
              e.preventDefault()
              e.stopPropagation()
              onDropIntoDir(e, node.path)
            }}
            onClick={() => {
              onSelectNode(node)
              onToggleFolder(node.relativePath)
            }}
            onContextMenu={(e) => onContextMenu(e, node)}
            style={{ paddingLeft: `${depth * 12 + 8}px` }}
            className={`w-full flex items-center gap-1.5 py-1 pr-2 text-left text-xs rounded transition ${
              isDropTarget
                ? 'bg-obsidian-accent/25 ring-1 ring-obsidian-accent text-obsidian-text font-medium'
                : isTreeFocused
                  ? 'bg-obsidian-accent/15 ring-1 ring-obsidian-accent/45 text-obsidian-text font-medium'
                  : 'text-obsidian-text hover:bg-obsidian-hover'
            }`}
          >
            {expanded ? (
              <ChevronDown size={13} className="shrink-0 text-obsidian-muted" />
            ) : (
              <ChevronRight size={13} className="shrink-0 text-obsidian-muted" />
            )}
            {expanded ? (
              <FolderOpen size={13} className="shrink-0 text-obsidian-accent" />
            ) : (
              <Folder size={13} className="shrink-0 text-obsidian-muted" />
            )}
            <span className="truncate font-medium">{node.name}</span>
          </button>
        )}
        {expanded &&
          node.children?.map((child) => (
            <TreeRow
              key={child.path}
              node={child}
              depth={depth + 1}
              expandedSet={expandedSet}
              forceExpand={forceExpand}
              selectedTreePath={selectedTreePath}
              dragOverDir={dragOverDir}
              renamingPath={renamingPath}
              renameDraft={renameDraft}
              onSelectNode={onSelectNode}
              onChangeRenameDraft={onChangeRenameDraft}
              onCommitRename={onCommitRename}
              onCancelRename={onCancelRename}
              onToggleFolder={onToggleFolder}
              onContextMenu={onContextMenu}
              onStartDrag={onStartDrag}
              onDragHoverDir={onDragHoverDir}
              onDropIntoDir={onDropIntoDir}
            />
          ))}
      </div>
    )
  }

  const isPdf = node.ext === '.pdf'
  if (isRenaming) {
    return (
      <div style={{ paddingLeft: `${depth * 12 + 22}px` }} className="flex items-center gap-1.5 py-0.5 pr-2">
        {isPdf ? (
          <FileText size={13} className="shrink-0 text-rose-400" />
        ) : (
          <NotebookPen size={13} className="shrink-0 text-obsidian-accent" />
        )}
        <input
          autoFocus
          value={renameDraft}
          onChange={(e) => onChangeRenameDraft(e.target.value)}
          onBlur={onCommitRename}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onCommitRename()
            else if (e.key === 'Escape') onCancelRename()
          }}
          className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-obsidian-bg border border-obsidian-accent text-xs text-obsidian-text outline-none"
        />
      </div>
    )
  }

  const parentDir = parentDirOf(node.path)
  return (
    <button
      draggable
      onDragStart={(e) => onStartDrag(e, node)}
      onDragOver={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onDragHoverDir(parentDir)
      }}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onDropIntoDir(e, parentDir)
      }}
      onClick={() => {
        onSelectNode(node)
        if (isPdf) openPdf(node.path)
        else openMarkdownNote(node.path)
      }}
      onContextMenu={(e) => onContextMenu(e, node)}
      style={{ paddingLeft: `${depth * 12 + 22}px` }}
      title={node.relativePath}
      className={`w-full flex items-center justify-between gap-1.5 py-1 pr-2 text-left text-xs rounded transition ${
        isOpened
          ? 'bg-obsidian-accent/20 text-obsidian-accent font-medium'
          : isTreeFocused
            ? 'bg-obsidian-accent/12 ring-1 ring-obsidian-accent/45 text-obsidian-text'
            : 'text-obsidian-text hover:bg-obsidian-hover'
      }`}
    >
      <span className="flex items-center gap-1.5 min-w-0">
        {isPdf ? (
          <FileText size={13} className="shrink-0 text-rose-400" />
        ) : (
          <NotebookPen size={13} className="shrink-0 text-obsidian-accent" />
        )}
        <span className="truncate">{node.name}</span>
      </span>
      {isPdf && (node.hasTranslation || node.hasNote) && (
        <span className="shrink-0 flex items-center gap-1">
          {node.hasTranslation && (
            <span
              title="已有中英对照译文"
              className="text-[10px] px-1 rounded bg-emerald-500/15 text-emerald-400"
            >
              译
            </span>
          )}
          {node.hasNote && (
            <span
              title="已有 Obsidian 关联笔记"
              className="text-[10px] px-1 rounded bg-obsidian-accent/15 text-obsidian-accent"
            >
              笔记
            </span>
          )}
        </span>
      )}
    </button>
  )
}

export const Sidebar: React.FC = () => {
  const [emptyTab, setEmptyTab] = useState<SidebarTab>('files')
  const [search, setSearch] = useState('')
  const {
    vaultPath,
    fileTree,
    activePdfPath,
    paperWorkspace,
    updatePaperWorkspace,
    activePdfMeta,
    annotations,
    pickVaultFolder,
    refreshVaultTree,
    openPdf,
    openMarkdownNote,
    detachPane,
    setSidebarCollapsed,
    requestJumpToPage,
    updateAnnotation,
    deleteAnnotation,
    recordVaultUndo,
    setOverlayBlocking,
    showToast
  } = useAppStore()
  const tab = activePdfPath ? paperWorkspace.sidebarTab ?? emptyTab : emptyTab
  const setTab = (next: SidebarTab) => {
    if (activePdfPath) updatePaperWorkspace({ sidebarTab: next })
    else setEmptyTab(next)
  }

  const [expandedSet, setExpandedSet] = useState<Set<string>>(() => loadExpandedFolders(vaultPath))
  const [editingAnnId, setEditingAnnId] = useState<string | null>(null)
  const [editingComment, setEditingComment] = useState('')

  // Obsidian-style Right-Click Context Menu + Selection + Hotkeys + Drag&Drop + Delete Confirm
  const sidebarRef = useRef<HTMLElement>(null)
  const [selectedNode, setSelectedNode] = useState<FileTreeNode | null>(null)
  const [pendingDeleteNode, setPendingDeleteNode] = useState<FileTreeNode | null>(null)
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null)
  const [detailsPath, setDetailsPath] = useState<string | null>(null)
  const ctxMenuRef = useRef<HTMLDivElement>(null)
  const [renamingPath, setRenamingPath] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [quickCreate, setQuickCreate] = useState<QuickCreateState | null>(null)
  const [dragOverDir, setDragOverDir] = useState<string | null>(null)
  const internalDragPathRef = useRef<string | null>(null)
  const fileTreeActiveRef = useRef<boolean>(false)

  useEffect(() => {
    setExpandedSet(loadExpandedFolders(vaultPath))
    setSelectedNode(null)
  }, [vaultPath])

  useEffect(() => {
    setOverlayBlocking(Boolean(pendingDeleteNode || detailsPath))
    return () => setOverlayBlocking(false)
  }, [pendingDeleteNode, detailsPath, setOverlayBlocking])

  // Track whether user's last click was inside the Sidebar (for Ctrl+V targeting) & clear stale drag state
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      internalDragPathRef.current = null
      setDragOverDir(null)
      fileTreeActiveRef.current = Boolean(sidebarRef.current && sidebarRef.current.contains(e.target as Node))
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => window.removeEventListener('pointerdown', onPointerDown, true)
  }, [])

  // Close context menu on outside click or Escape
  useEffect(() => {
    if (!ctxMenu) return
    const onDown = (e: MouseEvent) => {
      if (ctxMenuRef.current && !ctxMenuRef.current.contains(e.target as Node)) {
        setCtxMenu(null)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCtxMenu(null)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [ctxMenu])

  const handleToggleFolder = (relPath: string) => {
    setExpandedSet((prev) => {
      const next = new Set(prev)
      if (next.has(relPath)) next.delete(relPath)
      else next.add(relPath)
      saveExpandedFolders(vaultPath, next)
      return next
    })
  }

  const handleExpandAll = () => {
    const all = new Set(collectFolderPaths(fileTree))
    setExpandedSet(all)
    saveExpandedFolders(vaultPath, all)
  }

  const handleCollapseAll = () => {
    const empty = new Set<string>()
    setExpandedSet(empty)
    saveExpandedFolders(vaultPath, empty)
  }

  const openContextMenu = (e: React.MouseEvent, node: FileTreeNode | null) => {
    if (!vaultPath) return
    e.preventDefault()
    e.stopPropagation()
    if (node) setSelectedNode(node)
    fileTreeActiveRef.current = true
    const menuW = 232
    const menuH = node?.type === 'file' ? (node.ext === '.pdf' ? 420 : 388) : 300
    const x = Math.max(8, Math.min(window.innerWidth - menuW - 8, e.clientX))
    const y = Math.max(44, Math.min(window.innerHeight - menuH - 8, e.clientY))
    setCtxMenu({ x, y, node })
  }

  const startRename = useCallback((node: FileTreeNode) => {
    setCtxMenu(null)
    setRenamingPath(node.path)
    // For files, strip extension for fast typing (backend preserves ext automatically)
    const base =
      node.type === 'file' && node.ext ? node.name.slice(0, node.name.length - node.ext.length) : node.name
    setRenameDraft(base)
  }, [])

  const commitRename = async () => {
    const oldPath = renamingPath
    const draft = renameDraft.trim()
    setRenamingPath(null)
    if (!oldPath || !draft) return
    try {
      if (!await flushNotes()) return
      const nextPath = await window.paperApi.vault.rename(oldPath, draft)
      remapNotePaths(oldPath, nextPath)
      await refreshVaultTree()
      if (nextPath !== oldPath) {
        recordVaultUndo(`重命名 ${draft}`)
        if (selectedNode?.path === oldPath) {
          setSelectedNode({ ...selectedNode, path: nextPath, name: nextPath.split(/[\\/]/).pop() || draft })
        }
        if (activePdfPath === oldPath && nextPath.toLowerCase().endsWith('.pdf')) {
          openPdf(nextPath)
        }
        showToast('重命名成功（可按 Ctrl+Z 撤回）', 'success')
      }
    } catch (err) {
      showToast(`重命名失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }

  const commitQuickCreate = async () => {
    const qc = quickCreate
    setQuickCreate(null)
    if (!qc || !qc.draft.trim()) return
    try {
      if (qc.kind === 'folder') {
        await window.paperApi.vault.createFolder(qc.parentDir, qc.draft.trim())
        recordVaultUndo(`新建文件夹 ${qc.draft.trim()}`)
        await refreshVaultTree()
        showToast(`已新建文件夹「${qc.draft.trim()}」`, 'success')
      } else {
        const created = await window.paperApi.vault.createMarkdown(qc.parentDir, qc.draft.trim())
        recordVaultUndo(`新建笔记 ${qc.draft.trim()}`)
        await refreshVaultTree()
        await openMarkdownNote(created)
        showToast(`已新建笔记「${qc.draft.trim()}」`, 'success')
      }
    } catch (err) {
      showToast(`创建失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }

  const handleCopyNode = useCallback(
    async (node: FileTreeNode) => {
      setCtxMenu(null)
      try {
        await window.paperApi.vault.setClipboard([node.path])
        showToast(`已复制「${node.name}」（按 Ctrl+V 粘贴）`, 'info')
      } catch (err) {
        showToast(`复制失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
      }
    },
    [showToast]
  )

  const handlePasteToDir = useCallback(
    async (targetDir: string) => {
      setCtxMenu(null)
      if (!targetDir) return
      try {
        const created = await window.paperApi.vault.pasteToDir(targetDir)
        if (created.length === 0) {
          showToast('剪贴板中没有可粘贴的文件或文件夹', 'info')
          return
        }
        const label = created.length === 1 ? created[0].split(/[\\/]/).pop() || '文件' : `${created.length} 个项目`
        recordVaultUndo(`粘贴 ${label}`)
        await refreshVaultTree()
        showToast(`已粘贴「${label}」（可按 Ctrl+Z 撤回）`, 'success')
      } catch (err) {
        showToast(`粘贴失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
      }
    },
    [recordVaultUndo, refreshVaultTree, showToast]
  )

  const handleDuplicate = async (node: FileTreeNode) => {
    setCtxMenu(null)
    try {
      await window.paperApi.vault.duplicate(node.path)
      recordVaultUndo(`创建副本 ${node.name}`)
      await refreshVaultTree()
      showToast('已创建文件副本（可按 Ctrl+Z 撤回）', 'success')
    } catch (err) {
      showToast(`创建副本失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }

  const handleMove = async (node: FileTreeNode) => {
    setCtxMenu(null)
    try {
      if (!await flushNotes()) return
      const moved = await window.paperApi.vault.move(node.path, vaultPath)
      if (moved) remapNotePaths(node.path, moved)
      if (moved && normPath(moved) !== normPath(node.path)) {
        recordVaultUndo(`移动 ${node.name}`)
        await refreshVaultTree()
        if (activePdfPath === node.path) openPdf(moved)
        showToast('已移动文件（可按 Ctrl+Z 撤回）', 'success')
      }
    } catch (err) {
      showToast(`移动失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }

  const executeTrash = useCallback(
    async (node: FileTreeNode) => {
      setCtxMenu(null)
      setPendingDeleteNode(null)
      try {
        if (!await flushNotes()) return
        const res = await window.paperApi.vault.trash(node.path)
        if (res.ok) remapNotePaths(node.path, null)
        if (res.ok) {
          if (res.canUndo) recordVaultUndo(`删除 ${node.name}`)
          if (selectedNode?.path === node.path) setSelectedNode(null)
          await refreshVaultTree()
          showToast(
            res.canUndo
              ? `已移至系统回收站：${node.name}（按 Ctrl+Z 可撤销恢复）`
              : `已移至系统回收站：${node.name}`,
            'info'
          )
        }
      } catch (err) {
        showToast(`删除失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
      }
    },
    [recordVaultUndo, refreshVaultTree, selectedNode?.path, showToast]
  )

  // Drag-out (native Windows OS drag) + Internal Drag-Move / External Drag-In
  const handleStartDrag = useCallback((e: React.DragEvent, node: FileTreeNode) => {
    e.preventDefault()
    internalDragPathRef.current = node.path
    window.paperApi.vault.startDrag(node.path)
  }, [])

  const handleDropIntoDir = useCallback(
    async (e: React.DragEvent, targetDir: string) => {
      setDragOverDir(null)
      const internalSrc = internalDragPathRef.current
      internalDragPathRef.current = null
      if (!targetDir) return

      const droppedFiles = Array.from(e.dataTransfer.files || [])
      const droppedPaths = droppedFiles
        .map((f) => window.paperApi.vault.getPathForFile(f))
        .filter((p): p is string => Boolean(p))

      // Case 1: Internal drag-and-drop inside PaperStudio file tree
      if (
        internalSrc &&
        (droppedPaths.length === 0 || (droppedPaths.length === 1 && normPath(droppedPaths[0]) === normPath(internalSrc)))
      ) {
        const name = internalSrc.split(/[\\/]/).pop() || '文件'
        try {
          if (e.ctrlKey) {
            const created = await window.paperApi.vault.copyToDir([internalSrc], targetDir)
            if (created.length > 0) {
              recordVaultUndo(`复制 ${name}`)
              await refreshVaultTree()
              showToast(`已复制「${name}」到目标文件夹`, 'success')
            }
          } else {
            if (normPath(parentDirOf(internalSrc)) === normPath(targetDir)) return
            if (!await flushNotes()) return
            const moved = await window.paperApi.vault.moveToDir(internalSrc, targetDir)
            if (moved) remapNotePaths(internalSrc, moved)
            if (normPath(moved) !== normPath(internalSrc)) {
              recordVaultUndo(`移动 ${name}`)
              await refreshVaultTree()
              if (activePdfPath && normPath(activePdfPath) === normPath(internalSrc)) {
                openPdf(moved)
              }
              showToast(`已将「${name}」移入目标文件夹（可按 Ctrl+Z 撤回）`, 'success')
            }
          }
        } catch (err) {
          showToast(`拖拽操作失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
        }
        return
      }

      // Case 2: External drag-in from Windows Explorer / Desktop
      if (droppedPaths.length > 0) {
        try {
          const created = await window.paperApi.vault.copyToDir(droppedPaths, targetDir)
          if (created.length > 0) {
            const label =
              created.length === 1 ? created[0].split(/[\\/]/).pop() || '文件' : `${created.length} 个项目`
            recordVaultUndo(`导入 ${label}`)
            await refreshVaultTree()
            showToast(`已拖入导入「${label}」（可按 Ctrl+Z 撤回）`, 'success')
          }
        } catch (err) {
          showToast(`拖入导入失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
        }
      }
    },
    [activePdfPath, openPdf, recordVaultUndo, refreshVaultTree, showToast]
  )

  // File Tree Keyboard Shortcuts: Del (with confirm modal), F2 (rename), Ctrl+C (copy), Ctrl+V (paste)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Handle Delete Confirmation Modal keys first
      if (pendingDeleteNode) {
        if (e.key === 'Escape') {
          e.preventDefault()
          setPendingDeleteNode(null)
        } else if (e.key === 'Enter') {
          e.preventDefault()
          executeTrash(pendingDeleteNode)
        }
        return
      }

      if (tab !== 'files' || !vaultPath) return
      const state = useAppStore.getState()
      if (state.settingsOpen || state.commandPaletteOpen || state.newNoteModalOpen) return

      const el = e.target as HTMLElement | null
      const inInput = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
      if (inInput) return

      if (e.key === 'Delete' && selectedNode) {
        e.preventDefault()
        setPendingDeleteNode(selectedNode)
        return
      }

      if (e.key === 'F2' && selectedNode) {
        e.preventDefault()
        startRename(selectedNode)
        return
      }

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        const key = e.key.toLowerCase()
        if (key === 'c' && selectedNode && fileTreeActiveRef.current) {
          const selText = window.getSelection()?.toString().trim()
          if (!selText) {
            e.preventDefault()
            handleCopyNode(selectedNode)
          }
        } else if (key === 'v' && fileTreeActiveRef.current) {
          e.preventDefault()
          const targetDir = selectedNode
            ? selectedNode.type === 'folder'
              ? selectedNode.path
              : parentDirOf(selectedNode.path)
            : vaultPath
          handlePasteToDir(targetDir)
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [tab, vaultPath, selectedNode, pendingDeleteNode, executeTrash, startRename, handleCopyNode, handlePasteToDir])

  const filteredTree = useMemo(() => filterTree(fileTree, search), [fileTree, search])
  const vaultName = vaultPath ? vaultPath.split(/[\\/]/).pop() : '选择论文目录'

  return (
    <aside
      ref={sidebarRef}
      className="h-full bg-obsidian-secondary border-r border-obsidian-border flex flex-col overflow-hidden relative"
    >
      {/* Tab Header */}
      <div className="flex items-center border-b border-obsidian-border px-1.5 pt-1.5 shrink-0">
        <button
          onClick={() => setTab('files')}
          className={`flex-1 flex items-center justify-center gap-1 py-2 text-xs border-b-2 transition ${
            tab === 'files'
              ? 'border-obsidian-accent text-obsidian-text font-medium'
              : 'border-transparent text-obsidian-muted hover:text-obsidian-text'
          }`}
        >
          <Folder size={14} />
          <span>文献库</span>
        </button>
        <button
          onClick={() => setTab('outline')}
          className={`flex-1 flex items-center justify-center gap-1 py-2 text-xs border-b-2 transition ${
            tab === 'outline'
              ? 'border-obsidian-accent text-obsidian-text font-medium'
              : 'border-transparent text-obsidian-muted hover:text-obsidian-text'
          }`}
        >
          <ListTree size={14} />
          <span>大纲</span>
        </button>
        <button
          onClick={() => setTab('annotations')}
          className={`flex-1 flex items-center justify-center gap-1 py-2 text-xs border-b-2 transition ${
            tab === 'annotations'
              ? 'border-obsidian-accent text-obsidian-text font-medium'
              : 'border-transparent text-obsidian-muted hover:text-obsidian-text'
          }`}
        >
          <Highlighter size={14} />
          <span>批注 ({annotations.length})</span>
        </button>
      </div>

      {/* Tab 1: Files */}
      {tab === 'files' && (
        <div className="flex-1 flex flex-col overflow-hidden">
          <div className="p-2 flex items-center gap-1 border-b border-obsidian-border shrink-0">
            <div className="flex-1 flex items-center gap-1.5 px-2 py-1 rounded-md bg-obsidian-bg border border-obsidian-border min-w-0">
              <Search size={13} className="text-obsidian-muted shrink-0" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="筛选论文或笔记..."
                className="w-full bg-transparent text-xs outline-none text-obsidian-text placeholder:text-obsidian-muted"
              />
            </div>
            <button
              onClick={handleExpandAll}
              disabled={!vaultPath}
              title="一键展开全部文件夹"
              className="p-1.5 rounded-md hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text disabled:opacity-35 shrink-0"
            >
              <UnfoldVertical size={14} />
            </button>
            <button
              onClick={handleCollapseAll}
              disabled={!vaultPath}
              title="一键收起全部文件夹"
              className="p-1.5 rounded-md hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text disabled:opacity-35 shrink-0"
            >
              <FoldVertical size={14} />
            </button>
          </div>

          {/* Inline quick create bar for New Folder / New Note */}
          {quickCreate && (
            <div className="px-2 py-1.5 bg-obsidian-tertiary border-b border-obsidian-accent/50 flex items-center gap-1.5 text-xs">
              {quickCreate.kind === 'folder' ? (
                <FolderPlus size={13} className="text-obsidian-accent shrink-0" />
              ) : (
                <FilePlus2 size={13} className="text-obsidian-accent shrink-0" />
              )}
              <input
                autoFocus
                value={quickCreate.draft}
                onChange={(e) => setQuickCreate({ ...quickCreate, draft: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitQuickCreate()
                  else if (e.key === 'Escape') setQuickCreate(null)
                }}
                placeholder={quickCreate.kind === 'folder' ? '输入新文件夹名称，回车创建...' : '输入新笔记名称，回车创建...'}
                className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-obsidian-bg border border-obsidian-border text-obsidian-text outline-none focus:border-obsidian-accent"
              />
              <button onClick={commitQuickCreate} className="p-0.5 text-obsidian-accent hover:bg-obsidian-hover rounded">
                <Check size={13} />
              </button>
              <button onClick={() => setQuickCreate(null)} className="p-0.5 text-obsidian-muted hover:bg-obsidian-hover rounded">
                <X size={13} />
              </button>
            </div>
          )}

          <div
            onContextMenu={(e) => openContextMenu(e, null)}
            onDragOver={(e) => {
              if (!vaultPath) return
              e.preventDefault()
              setDragOverDir(vaultPath)
            }}
            onDragLeave={(e) => {
              if (e.currentTarget === e.target) setDragOverDir(null)
            }}
            onDrop={(e) => {
              if (!vaultPath) return
              e.preventDefault()
              handleDropIntoDir(e, vaultPath)
            }}
            className={`flex-1 overflow-y-auto p-1.5 space-y-0.5 transition ${
              dragOverDir && vaultPath && normPath(dragOverDir) === normPath(vaultPath)
                ? 'ring-2 ring-inset ring-obsidian-accent/70 bg-obsidian-accent/5'
                : ''
            }`}
          >
            {!vaultPath ? (
              <div className="h-full flex flex-col items-center justify-center text-center p-4 gap-3">
                <FolderPlus size={28} className="text-obsidian-accent opacity-80" />
                <div className="text-xs text-obsidian-muted leading-relaxed">
                  导入本地论文目录（或现有 Obsidian 仓库），即可自动建立双链笔记。
                </div>
                <button
                  onClick={pickVaultFolder}
                  className="px-3 py-1.5 rounded-md bg-obsidian-accent hover:bg-obsidian-accentHover text-white text-xs font-medium transition"
                >
                  选择本地论文目录
                </button>
              </div>
            ) : filteredTree.length === 0 ? (
              <div className="text-xs text-obsidian-muted text-center py-8 px-3">
                当前目录未找到 PDF 或 Markdown 文件
              </div>
            ) : (
              filteredTree.map((node) => (
                <TreeRow
                  key={node.path}
                  node={node}
                  depth={0}
                  expandedSet={expandedSet}
                  forceExpand={Boolean(search.trim())}
                  selectedTreePath={selectedNode?.path || null}
                  dragOverDir={dragOverDir}
                  renamingPath={renamingPath}
                  renameDraft={renameDraft}
                  onSelectNode={setSelectedNode}
                  onChangeRenameDraft={setRenameDraft}
                  onCommitRename={commitRename}
                  onCancelRename={() => setRenamingPath(null)}
                  onToggleFolder={handleToggleFolder}
                  onContextMenu={openContextMenu}
                  onStartDrag={handleStartDrag}
                  onDragHoverDir={setDragOverDir}
                  onDropIntoDir={handleDropIntoDir}
                />
              ))
            )}
          </div>
        </div>
      )}

      {/* Tab 2: PDF Outline */}
      {tab === 'outline' && (
        <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {!activePdfMeta || activePdfMeta.outline.length === 0 ? (
            <div className="text-xs text-obsidian-muted text-center py-8 px-3">
              当前 PDF 无内嵌目录大纲
            </div>
          ) : (
            activePdfMeta.outline.map((item, idx) => (
              <button
                key={`${item.title}-${idx}`}
                onClick={() => requestJumpToPage(item.page)}
                style={{ paddingLeft: `${Math.max(0, item.level - 1) * 12 + 8}px` }}
                className="w-full flex items-center justify-between gap-2 py-1 pr-2 text-left text-xs text-obsidian-text hover:bg-obsidian-hover rounded transition"
              >
                <span className="truncate">{item.title}</span>
                <span className="text-[10px] text-obsidian-muted shrink-0">P.{item.page}</span>
              </button>
            ))
          )}
        </div>
      )}

      {/* Tab 3: Annotations */}
      {tab === 'annotations' && (
        <div className="flex-1 overflow-y-auto p-2 space-y-2">
          {annotations.length === 0 ? (
            <div className="text-xs text-obsidian-muted text-center py-8 px-3 leading-relaxed">
              在原文 PDF 中划选文字，即可添加高亮、备注与划词翻译。
            </div>
          ) : (
            annotations.map((ann) => {
              const isEditing = editingAnnId === ann.id
              const startEdit = (e: React.MouseEvent) => {
                e.stopPropagation()
                setEditingAnnId(ann.id)
                setEditingComment(ann.comment || '')
              }
              const commitEdit = async (e?: React.MouseEvent) => {
                e?.stopPropagation()
                await updateAnnotation(ann.id, { comment: editingComment.trim() || undefined })
                setEditingAnnId(null)
                showToast('批注备注已更新（Ctrl+S 同步写入 PDF）', 'success')
              }

              return (
                <div
                  key={ann.id}
                  onClick={() => {
                    if (!isEditing) requestJumpToPage(ann.page)
                  }}
                  className={`p-2 rounded-lg bg-obsidian-tertiary border transition group ${
                    isEditing
                      ? 'border-obsidian-accent'
                      : 'border-obsidian-border hover:border-obsidian-accent/60 cursor-pointer'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <div className="flex items-center gap-1.5">
                      <span className={`w-2.5 h-2.5 rounded-full ${COLOR_BADGE[ann.color] || 'bg-yellow-400'}`} />
                      <span className="text-[11px] text-obsidian-muted font-mono">第 {ann.page} 页</span>
                    </div>
                    <div className="flex items-center gap-0.5">
                      {!isEditing && (
                        <button
                          onClick={startEdit}
                          title="编辑备注与颜色"
                          className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-accent transition"
                        >
                          <Pencil size={12} />
                        </button>
                      )}
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          if (isEditing) setEditingAnnId(null)
                          deleteAnnotation(ann.id)
                        }}
                        title="删除批注"
                        className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-rose-400 transition"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>

                  {ann.selectedText && (
                    <p className="text-xs text-obsidian-text line-clamp-3 leading-relaxed">
                      “{ann.selectedText}”
                    </p>
                  )}

                  {isEditing ? (
                    <div className="mt-2 space-y-2" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center gap-1.5">
                        {(['yellow', 'green', 'blue', 'pink', 'purple'] as HighlightColor[]).map((c) => (
                          <button
                            key={c}
                            onClick={() => updateAnnotation(ann.id, { color: c })}
                            title={`切换为 ${c}`}
                            className={`w-4 h-4 rounded-full ${COLOR_BADGE[c]} transition ${
                              ann.color === c ? 'ring-2 ring-obsidian-text scale-110' : 'opacity-65 hover:opacity-100'
                            }`}
                          />
                        ))}
                      </div>
                      <textarea
                        autoFocus
                        rows={3}
                        value={editingComment}
                        onChange={(e) => setEditingComment(e.target.value)}
                        onKeyDown={(e) => {
                          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                            e.preventDefault()
                            commitEdit()
                          } else if (e.key === 'Escape') {
                            e.preventDefault()
                            setEditingAnnId(null)
                          }
                        }}
                        placeholder="输入或修改批注内容（Ctrl+Enter 保存，Esc 取消）..."
                        className="w-full p-2 rounded-md bg-obsidian-bg border border-obsidian-border text-xs text-obsidian-text outline-none focus:border-obsidian-accent resize-none"
                      />
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          onClick={() => setEditingAnnId(null)}
                          className="flex items-center gap-1 px-2 py-1 rounded border border-obsidian-border hover:bg-obsidian-hover text-[11px] text-obsidian-muted"
                        >
                          <X size={11} />
                          <span>取消</span>
                        </button>
                        <button
                          onClick={commitEdit}
                          className="flex items-center gap-1 px-2.5 py-1 rounded bg-obsidian-accent hover:bg-obsidian-accentHover text-white text-[11px] font-medium"
                        >
                          <Check size={11} />
                          <span>保存</span>
                        </button>
                      </div>
                    </div>
                  ) : ann.comment ? (
                    <div
                      onClick={startEdit}
                      title="点击修改备注"
                      className="mt-1.5 text-[11px] text-obsidian-accent bg-obsidian-accent/10 hover:bg-obsidian-accent/15 px-2 py-1 rounded cursor-text transition whitespace-pre-wrap"
                    >
                      💬 {ann.comment}
                    </div>
                  ) : (
                    <button
                      onClick={startEdit}
                      className="mt-1.5 flex items-center gap-1 text-[11px] text-obsidian-muted hover:text-obsidian-accent transition"
                    >
                      <MessageSquarePlus size={11} />
                      <span>添加备注...</span>
                    </button>
                  )}

                  {ann.translation && (
                    <p className="mt-1.5 text-[11px] text-obsidian-muted border-t border-obsidian-border pt-1">
                      译：{ann.translation}
                    </p>
                  )}
                </div>
              )
            })
          )}
        </div>
      )}

      <CircuitStatus />

      {/* Obsidian-style Bottom-Left Vault & Sidebar Controls Bar */}
      <div className="h-10 shrink-0 border-t border-obsidian-border bg-obsidian-tertiary/70 px-2 flex items-center justify-between gap-1">
        <button
          onClick={pickVaultFolder}
          title={vaultPath ? `当前论文库：${vaultPath}（点击切换目录）` : '导入本地论文目录（兼容 Obsidian Vault）'}
          className="flex-1 min-w-0 flex items-center justify-between gap-1.5 px-2 py-1 rounded-md hover:bg-obsidian-hover text-obsidian-text text-xs font-medium"
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <FolderOpen size={14} className="shrink-0 text-obsidian-accent" />
            <span className="truncate">{vaultName}</span>
          </span>
          <ChevronsUpDown size={12} className="shrink-0 text-obsidian-muted" />
        </button>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            onClick={refreshVaultTree}
            disabled={!vaultPath}
            title="刷新论文库目录"
            className="p-1.5 rounded-md hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text disabled:opacity-35"
          >
            <RefreshCw size={13} />
          </button>
          <button
            onClick={() => setSidebarCollapsed(true)}
            title="收回左侧栏"
            className="p-1.5 rounded-md hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text"
          >
            <PanelLeftClose size={14} />
          </button>
        </div>
      </div>

      {/* Obsidian-style Right-Click Context Menu — Portaled to document.body so Sidebar overflow/transform NEVER clips it */}
      {ctxMenu &&
        createPortal(
          <div
            ref={ctxMenuRef}
            style={{ left: ctxMenu.x, top: ctxMenu.y }}
            className="fixed z-[9999] max-h-[calc(100vh-52px)] w-56 overflow-y-auto rounded-xl bg-obsidian-secondary border border-obsidian-border shadow-2xl py-1.5 px-1 text-xs text-obsidian-text animate-pop-in"
          >
            {ctxMenu.node && ctxMenu.node.type === 'file' ? (
              <>
                <button
                  onClick={async () => {
                    const n = ctxMenu.node!
                    setCtxMenu(null)
                    if (n.ext === '.pdf') {
                      if (n.path !== activePdfPath) await openPdf(n.path)
                      detachPane('pdf')
                    } else {
                      await openMarkdownNote(n.path)
                      detachPane('ai-notes')
                    }
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-left"
                >
                  <ExternalLink size={14} className="text-obsidian-muted shrink-0" />
                  <span className="flex-1">在独立窗口中打开</span>
                </button>
                {ctxMenu.node.ext === '.pdf' && (
                  <button
                    onClick={() => {
                      setDetailsPath(ctxMenu.node!.path)
                      setCtxMenu(null)
                    }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-left"
                  >
                    <Info size={14} className="text-obsidian-muted shrink-0" />
                    <span className="flex-1">详情</span>
                  </button>
                )}

                <div className="my-1 border-t border-obsidian-border" />

                <button
                  onClick={() => handleCopyNode(ctxMenu.node!)}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-left"
                >
                  <Copy size={14} className="text-obsidian-muted shrink-0" />
                  <span className="flex-1">复制</span>
                  <span className="text-[10px] text-obsidian-muted font-mono">Ctrl+C</span>
                </button>
                <button
                  onClick={() => handlePasteToDir(parentDirOf(ctxMenu.node!.path))}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-left"
                >
                  <ClipboardPaste size={14} className="text-obsidian-muted shrink-0" />
                  <span className="flex-1">粘贴到当前目录</span>
                  <span className="text-[10px] text-obsidian-muted font-mono">Ctrl+V</span>
                </button>
                <button
                  onClick={() => handleDuplicate(ctxMenu.node!)}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-left"
                >
                  <Copy size={14} className="text-obsidian-muted shrink-0" />
                  <span className="flex-1">创建副本</span>
                </button>
                <button
                  onClick={() => handleMove(ctxMenu.node!)}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-left"
                >
                  <FolderInput size={14} className="text-obsidian-muted shrink-0" />
                  <span className="flex-1">将文件移动到...</span>
                </button>

                <div className="my-1 border-t border-obsidian-border" />

                <button
                  onClick={async () => {
                    const p = ctxMenu.node!.path
                    setCtxMenu(null)
                    await window.paperApi.vault.copyText(p)
                    showToast('已复制文件完整路径', 'info')
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-left"
                >
                  <Copy size={14} className="text-obsidian-muted shrink-0" />
                  <span className="flex-1">复制文件路径</span>
                </button>
                <button
                  onClick={async () => {
                    const rel = ctxMenu.node!.relativePath
                    setCtxMenu(null)
                    await window.paperApi.vault.copyText(`[[${rel}]]`)
                    showToast('已复制 Obsidian 双链', 'info')
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-left"
                >
                  <Link size={14} className="text-obsidian-muted shrink-0" />
                  <span className="flex-1">复制 Obsidian 双链</span>
                </button>

                <div className="my-1 border-t border-obsidian-border" />

                <button
                  onClick={() => {
                    const p = ctxMenu.node!.path
                    setCtxMenu(null)
                    window.paperApi.vault.openWithDefault(p)
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-left"
                >
                  <ExternalLink size={14} className="text-obsidian-muted shrink-0" />
                  <span className="flex-1">使用默认应用打开</span>
                </button>
                <button
                  onClick={() => {
                    const p = ctxMenu.node!.path
                    setCtxMenu(null)
                    window.paperApi.vault.openInExplorer(p)
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-left"
                >
                  <FolderOpen size={14} className="text-obsidian-muted shrink-0" />
                  <span className="flex-1">在系统资源管理器中显示</span>
                </button>
                {ctxMenu.node.ext === '.pdf' && vaultPath && (
                  <button
                    onClick={() => {
                      const p = ctxMenu.node!.path
                      setCtxMenu(null)
                      void window.paperApi.vault.openPaperDataDir(vaultPath, p)
                    }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-left"
                  >
                    <FolderOpen size={14} className="text-obsidian-accent shrink-0" />
                    <span className="flex-1">打开对应数据文件夹</span>
                  </button>
                )}

                <div className="my-1 border-t border-obsidian-border" />

                <button
                  onClick={() => startRename(ctxMenu.node!)}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-left"
                >
                  <Pencil size={14} className="text-obsidian-muted shrink-0" />
                  <span className="flex-1">重命名</span>
                  <span className="text-[10px] text-obsidian-muted font-mono">F2</span>
                </button>
                <button
                  onClick={() => {
                    const n = ctxMenu.node!
                    setCtxMenu(null)
                    setPendingDeleteNode(n)
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-rose-500/15 text-rose-400 text-left"
                >
                  <Trash2 size={14} className="shrink-0" />
                  <span className="flex-1">删除（移至回收站）</span>
                  <span className="text-[10px] opacity-75 font-mono">Del</span>
                </button>
              </>
            ) : (
              /* Right-clicked a Folder OR empty Vault space */
              <>
                <button
                  onClick={() => {
                    const dir = ctxMenu.node ? ctxMenu.node.path : vaultPath
                    setCtxMenu(null)
                    setQuickCreate({ kind: 'note', parentDir: dir, draft: '' })
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-left"
                >
                  <FilePlus2 size={14} className="text-obsidian-accent shrink-0" />
                  <span className="flex-1">新建笔记</span>
                </button>
                <button
                  onClick={() => {
                    const dir = ctxMenu.node ? ctxMenu.node.path : vaultPath
                    setCtxMenu(null)
                    setQuickCreate({ kind: 'folder', parentDir: dir, draft: '' })
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-left"
                >
                  <FolderPlus size={14} className="text-obsidian-accent shrink-0" />
                  <span className="flex-1">新建文件夹</span>
                </button>

                <div className="my-1 border-t border-obsidian-border" />

                {ctxMenu.node && (
                  <button
                    onClick={() => handleCopyNode(ctxMenu.node!)}
                    className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-left"
                  >
                    <Copy size={14} className="text-obsidian-muted shrink-0" />
                    <span className="flex-1">复制文件夹</span>
                    <span className="text-[10px] text-obsidian-muted font-mono">Ctrl+C</span>
                  </button>
                )}
                <button
                  onClick={() => handlePasteToDir(ctxMenu.node ? ctxMenu.node.path : vaultPath)}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-left"
                >
                  <ClipboardPaste size={14} className="text-obsidian-muted shrink-0" />
                  <span className="flex-1">粘贴</span>
                  <span className="text-[10px] text-obsidian-muted font-mono">Ctrl+V</span>
                </button>

                <div className="my-1 border-t border-obsidian-border" />

                <button
                  onClick={async () => {
                    const dir = ctxMenu.node ? ctxMenu.node.path : vaultPath
                    setCtxMenu(null)
                    await window.paperApi.vault.copyText(dir)
                    showToast('已复制目录路径', 'info')
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-left"
                >
                  <Copy size={14} className="text-obsidian-muted shrink-0" />
                  <span className="flex-1">复制目录路径</span>
                </button>
                <button
                  onClick={() => {
                    const dir = ctxMenu.node ? ctxMenu.node.path : vaultPath
                    setCtxMenu(null)
                    window.paperApi.vault.openInExplorer(dir)
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-left"
                >
                  <FolderOpen size={14} className="text-obsidian-muted shrink-0" />
                  <span className="flex-1">在系统资源管理器中显示</span>
                </button>

                {ctxMenu.node && (
                  <>
                    <div className="my-1 border-t border-obsidian-border" />
                    <button
                      onClick={() => startRename(ctxMenu.node!)}
                      className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-obsidian-hover text-left"
                    >
                      <Pencil size={14} className="text-obsidian-muted shrink-0" />
                      <span className="flex-1">重命名</span>
                      <span className="text-[10px] text-obsidian-muted font-mono">F2</span>
                    </button>
                    <button
                      onClick={() => {
                        const n = ctxMenu.node!
                        setCtxMenu(null)
                        setPendingDeleteNode(n)
                      }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-rose-500/15 text-rose-400 text-left"
                    >
                      <Trash2 size={14} className="shrink-0" />
                      <span className="flex-1">删除（移至回收站）</span>
                      <span className="text-[10px] opacity-75 font-mono">Del</span>
                    </button>
                  </>
                )}
              </>
            )}
          </div>,
          document.body
        )}

      {/* Delete Confirmation Modal (triggered by Del key or Delete action; Enter confirms, Esc cancels) */}
      {pendingDeleteNode &&
        createPortal(
          <div
            onClick={() => setPendingDeleteNode(null)}
            className="fixed inset-0 z-[10000] bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-xl bg-obsidian-secondary border border-obsidian-border shadow-2xl p-4 text-obsidian-text animate-pop-in"
            >
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-lg bg-rose-500/15 text-rose-400 shrink-0">
                  <AlertTriangle size={18} />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-semibold mb-1">
                    确认删除{pendingDeleteNode.type === 'folder' ? '文件夹' : '文件'}？
                  </h3>
                  <p className="text-xs text-obsidian-text font-medium break-all bg-obsidian-bg border border-obsidian-border rounded-md px-2.5 py-1.5 mb-2">
                    {pendingDeleteNode.name}
                  </p>
                  <p className="text-[11px] text-obsidian-muted leading-relaxed">
                    将移至系统回收站，删除后可随时按 <kbd className="px-1 py-0.5 rounded bg-obsidian-tertiary border border-obsidian-border font-mono text-[10px]">Ctrl+Z</kbd> 立即恢复。
                  </p>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-end gap-2">
                <button
                  onClick={() => setPendingDeleteNode(null)}
                  className="px-3 py-1.5 rounded-lg border border-obsidian-border hover:bg-obsidian-hover text-xs text-obsidian-muted hover:text-obsidian-text"
                >
                  取消 (Esc)
                </button>
                <button
                  autoFocus
                  onClick={() => executeTrash(pendingDeleteNode)}
                  className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium shadow-sm"
                >
                  确认删除 (Enter)
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
      {detailsPath && (
        <PaperDetailsDialog
          key={detailsPath}
          vaultPath={vaultPath}
          pdfPath={detailsPath}
          onClose={() => setDetailsPath(null)}
        />
      )}
    </aside>
  )
}

import React, { useEffect, useRef, useState } from 'react'
import {
  Brain,
  Copy,
  Cpu,
  ExternalLink,
  FilePlus2,
  FileText,
  History,
  Loader2,
  MessageSquare,
  MessageSquarePlus,
  NotebookPen,
  RefreshCw,
  Send,
  Shield,
  Square,
  Trash2,
  Wrench,
  X,
  Zap
} from 'lucide-react'
import { AgyEffort, EFFORT_LABELS, FALLBACK_MODELS, groupAgyModels, splitSlugAndEffort } from '@shared/agyModels'
import { AgyApprovalMode, AgyConfigInfo, AgyStreamEvent } from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import { renderObsidianMarkdown } from '../utils/markdown'

interface AgyMsg {
  id: string
  role: 'user' | 'assistant'
  content: string
  tools?: string[]
  imageDataUrl?: string
  pdfName?: string
  page?: number
  timestamp: string
  streaming?: boolean
  error?: boolean
}

interface AgySession {
  id: string
  title: string
  threadId: string
  paperPath?: string
  updatedAt: string
  messages: AgyMsg[]
}

const AGY_SESSIONS_KEY = 'paperstudio:agySessions:v1'

const APPROVAL_OPTIONS: Array<{ value: AgyApprovalMode; label: string; desc: string }> = [
  { value: 'default', label: '只读', desc: '仅读取分析论文与图片，写操作会被拦截（最安全）' },
  { value: 'auto', label: '自动', desc: '工作区读写与沙盒内安全命令自动执行' },
  { value: 'full-access', label: '放行', desc: '跳过所有工具审批确认（最高权限）' }
]

function loadAgySessions(): AgySession[] {
  try {
    const raw = localStorage.getItem(AGY_SESSIONS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed
  } catch {
    // ignore
  }
  return []
}

function saveAgySessions(sessions: AgySession[]): void {
  try {
    const compact = sessions.slice(0, 40).map((s) => ({
      ...s,
      messages: s.messages.map((m, idx) => ({
        ...m,
        streaming: false,
        imageDataUrl: idx < s.messages.length - 6 ? undefined : m.imageDataUrl
      }))
    }))
    localStorage.setItem(AGY_SESSIONS_KEY, JSON.stringify(compact))
  } catch {
    // ignore quota errors
  }
}

export const AgyPanel: React.FC = () => {
  const {
    vaultPath,
    settings,
    activePdfPath,
    activePdfMeta,
    pendingAgyAsk,
    consumePendingAgyAsk,
    appendToCurrentPaperNote,
    openNewNoteDialog,
    updateSettings,
    showToast
  } = useAppStore()

  const [configInfo, setConfigInfo] = useState<AgyConfigInfo | null>(null)
  const [refreshingModels, setRefreshingModels] = useState(false)
  const [modelSlug, setModelSlug] = useState<string>(
    () => settings.agyModel || localStorage.getItem('paperstudio:agyModel') || ''
  )
  const [customModelMode, setCustomModelMode] = useState(false)
  const [approvalMode, setApprovalMode] = useState<AgyApprovalMode>(
    () =>
      settings.agyApprovalMode ||
      (localStorage.getItem('paperstudio:agyApproval') as AgyApprovalMode) ||
      'default'
  )

  const [sessions, setSessions] = useState<AgySession[]>(() => loadAgySessions())
  const [activeSessionId, setActiveSessionId] = useState<string>(() => {
    const initial = loadAgySessions()
    return initial[0]?.id || `agy_${Date.now()}`
  })
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyScope, setHistoryScope] = useState<'all' | 'paper'>('all')
  const historyRef = useRef<HTMLDivElement>(null)

  const [input, setInput] = useState('')
  const [attachedImage, setAttachedImage] = useState<string | undefined>(undefined)
  const [attachedPdfPath, setAttachedPdfPath] = useState<string | undefined>(undefined)
  const [attachedNotePaths, setAttachedNotePaths] = useState<string[]>([])
  const [notePickerOpen, setNotePickerOpen] = useState(false)
  const [paperNotesList, setPaperNotesList] = useState<
    Array<{ path: string; name: string; stem: string; isPrimary: boolean }>
  >([])
  const notePickerRef = useRef<HTMLDivElement>(null)
  const [running, setRunning] = useState(false)

  const activeRunIdRef = useRef<string | null>(null)
  const activeRunSessionIdRef = useRef<string | null>(null)
  const listEndRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const draftPage = useRef<number | undefined>(undefined)

  const activeSession = sessions.find((s) => s.id === activeSessionId) || null
  const messages = activeSession?.messages || []
  const threadId = activeSession?.threadId || ''

  const commitSessions = (updater: (prev: AgySession[]) => AgySession[]) => {
    setSessions((prev) => {
      const next = updater(prev)
      saveAgySessions(next)
      return next
    })
  }

  useEffect(() => {
    if (settings.agyModel !== undefined && settings.agyModel !== modelSlug) {
      setModelSlug(settings.agyModel || '')
      if (!settings.agyModel) localStorage.removeItem('paperstudio:agyModel')
    }
    if (settings.agyApprovalMode && settings.agyApprovalMode !== approvalMode) {
      setApprovalMode(settings.agyApprovalMode)
    }
  }, [settings.agyModel, settings.agyApprovalMode])

  const persistModelSlug = (nextSlug: string) => {
    setModelSlug(nextSlug)
    if (nextSlug) {
      localStorage.setItem('paperstudio:agyModel', nextSlug)
      updateSettings({ agyModel: nextSlug }, { silent: true })
    }
  }

  const handleSelectApproval = (nextApproval: AgyApprovalMode) => {
    setApprovalMode(nextApproval)
    localStorage.setItem('paperstudio:agyApproval', nextApproval)
    updateSettings({ agyApprovalMode: nextApproval }, { silent: true })
  }

  const loadAgyInfo = async (forceRefresh = false) => {
    setRefreshingModels(true)
    try {
      const info = await window.paperApi.agy.info(forceRefresh)
      setConfigInfo(info)
      setModelSlug((prev) => prev || settings.agyModel || info.defaultModel)
      if (forceRefresh) {
        showToast(
          info.models.length > 0
            ? `已从 Antigravity CLI 读取 ${info.models.length} 个可用模型`
            : info.available
              ? '已刷新 Antigravity CLI 配置'
              : '未检测到本机 agy CLI',
          info.available ? 'success' : 'error'
        )
      }
    } catch {
      // ignore
    } finally {
      setRefreshingModels(false)
    }
  }

  useEffect(() => {
    loadAgyInfo(false)
  }, [])

  useEffect(() => {
    if (!historyOpen && !notePickerOpen) return
    const onDown = (e: MouseEvent) => {
      if (historyOpen && historyRef.current && !historyRef.current.contains(e.target as Node)) {
        setHistoryOpen(false)
      }
      if (notePickerOpen && notePickerRef.current && !notePickerRef.current.contains(e.target as Node)) {
        setNotePickerOpen(false)
      }
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [historyOpen, notePickerOpen])

  const openNotePicker = async () => {
    if (notePickerOpen) {
      setNotePickerOpen(false)
      return
    }
    if (!vaultPath) {
      showToast('请先打开本地论文目录', 'info')
      return
    }
    try {
      const res = await window.paperApi.notes.listForPaper(vaultPath, activePdfPath || undefined)
      setPaperNotesList(res.notes || [])
    } catch {
      setPaperNotesList([])
    }
    setNotePickerOpen(true)
  }

  // Subscribe to real-time stream-json events from Antigravity CLI
  useEffect(() => {
    const off = window.paperApi.agy.onEvent((ev: AgyStreamEvent) => {
      if (!activeRunIdRef.current || ev.runId !== activeRunIdRef.current) return
      const sid = activeRunSessionIdRef.current
      if (!sid) return

      if (ev.type === 'thread' && ev.threadId) {
        commitSessions((prev) =>
          prev.map((s) => (s.id === sid ? { ...s, threadId: ev.threadId! } : s))
        )
        return
      }

      commitSessions((prev) =>
        prev.map((s) => {
          if (s.id !== sid) return s
          return {
            ...s,
            threadId: ev.threadId || s.threadId,
            messages: s.messages.map((m) => {
              if (m.id !== `a_${ev.runId}`) return m
              if (ev.type === 'tool' && ev.text) {
                const nextTools = [...(m.tools || []), ev.text].slice(-8)
                return { ...m, tools: nextTools }
              }
              if (ev.type === 'message') {
                return { ...m, content: ev.text || m.content }
              }
              if (ev.type === 'error') {
                return { ...m, content: `⚠️ ${ev.text || '执行出错'}`, streaming: false, error: true }
              }
              if (ev.type === 'done') {
                return { ...m, content: ev.text || m.content || '（执行完成）', streaming: false }
              }
              return m
            })
          }
        })
      )
    })
    return off
  }, [])

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages.length, running])

  const handleStop = async () => {
    await window.paperApi.agy.cancel()
    setRunning(false)
    showToast('已停止 Antigravity CLI 执行', 'info')
  }

  const handleNewChat = () => {
    if (running) void handleStop()
    const newId = `agy_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`
    setActiveSessionId(newId)
    setHistoryOpen(false)
    draftPage.current = undefined
    setInput('')
    setAttachedImage(undefined)
    setAttachedPdfPath(undefined)
    setAttachedNotePaths([])
    requestAnimationFrame(() => textareaRef.current?.focus())
  }

  const handleDeleteSession = (id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    commitSessions((prev) => {
      const next = prev.filter((s) => s.id !== id)
      if (id === activeSessionId) {
        setActiveSessionId(next[0]?.id || `agy_${Date.now()}`)
      }
      return next
    })
  }

  const sendTurn = async (promptText: string, imgUrl?: string, pdfPath?: string, page?: number) => {
    const trimmed = promptText.trim()
    if ((!trimmed && !imgUrl && !pdfPath && attachedNotePaths.length === 0) || running) return

    const runId = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    const sid = activeSessionId
    activeRunIdRef.current = runId
    activeRunSessionIdRef.current = sid

    const nowStr = new Date().toLocaleTimeString('zh-CN', { hour12: false })
    const nowStamp = new Date().toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    })
    const pdfName = pdfPath ? pdfPath.split(/[\\/]/).pop() : undefined
    const effectivePrompt =
      trimmed ||
      (imgUrl
        ? '请解读这张论文截图（含公式与图表细节）。'
        : pdfName
          ? `请阅读论文《${pdfName}》并总结研究背景、核心方法与实验结论。`
          : '请结合附带的笔记内容帮我整理重点。')

    const notesToAttach = [...attachedNotePaths]
    const noteDisplayPrefix =
      notesToAttach.length > 0
        ? notesToAttach.map((p) => `[导入笔记：${p.split(/[\\/]/).pop()}]`).join(' ') + '\n\n'
        : ''

    const userMsg: AgyMsg = {
      id: `u_${runId}`,
      role: 'user',
      content: `${noteDisplayPrefix}${effectivePrompt}`,
      imageDataUrl: imgUrl,
      pdfName,
      page,
      timestamp: nowStr
    }
    const assistantMsg: AgyMsg = {
      id: `a_${runId}`,
      role: 'assistant',
      content: '',
      tools: [],
      page,
      timestamp: nowStr,
      streaming: true
    }

    const priorMsgs = activeSession?.messages || []
    const currentThread = activeSession?.threadId || ''
    const autoTitle =
      activeSession?.title ||
      effectivePrompt.replace(/\s+/g, ' ').slice(0, 26) + (effectivePrompt.length > 26 ? '…' : '')

    commitSessions((prev) => {
      const exists = prev.some((s) => s.id === sid)
      const nextSession: AgySession = {
        id: sid,
        title: autoTitle,
        threadId: currentThread,
        paperPath: activeSession?.paperPath || activePdfPath || undefined,
        updatedAt: nowStamp,
        messages: [...priorMsgs, userMsg, assistantMsg]
      }
      return exists ? [nextSession, ...prev.filter((s) => s.id !== sid)] : [nextSession, ...prev]
    })

    draftPage.current = undefined
    setInput('')
    setAttachedImage(undefined)
    setAttachedPdfPath(undefined)
    setAttachedNotePaths([])
    setRunning(true)

    try {
      const res = await window.paperApi.agy.run({
        runId,
        prompt: effectivePrompt,
        model: modelSlug.trim() || configInfo?.defaultModel,
        approvalMode,
        cwd: vaultPath || undefined,
        imageDataUrl: imgUrl,
        pdfPath,
        notePaths: notesToAttach.length > 0 ? notesToAttach : undefined,
        threadId: currentThread || undefined
      })
      commitSessions((prev) =>
        prev.map((s) => {
          if (s.id !== sid) return s
          return {
            ...s,
            threadId: res.threadId || s.threadId,
            updatedAt: nowStamp,
            messages: s.messages.map((m) => {
              if (m.id !== `a_${runId}`) return m
              if (!res.ok && res.error && res.error !== '已手动停止') {
                return { ...m, content: m.content || `⚠️ ${res.error}`, streaming: false, error: true }
              }
              return { ...m, content: m.content || res.message || m.content, streaming: false }
            })
          }
        })
      )
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      commitSessions((prev) =>
        prev.map((s) =>
          s.id === sid
            ? {
                ...s,
                messages: s.messages.map((m) =>
                  m.id === `a_${runId}` ? { ...m, content: `⚠️ ${msg}`, streaming: false, error: true } : m
                )
              }
            : s
        )
      )
    } finally {
      if (activeRunIdRef.current === runId) {
        activeRunIdRef.current = null
        activeRunSessionIdRef.current = null
      }
      setRunning(false)
    }
  }

  useEffect(() => {
    if (!pendingAgyAsk) return
    const { prompt, imageDataUrl, pdfPath, notePath, page, draftOnly } = pendingAgyAsk
    consumePendingAgyAsk()
    if (draftOnly) {
      setInput((previous) => (previous.trim() ? `${previous}\n\n${prompt}` : prompt))
      draftPage.current = page
      requestAnimationFrame(() => textareaRef.current?.focus())
      return
    }
    if (notePath) {
      setAttachedNotePaths((prev) => (prev.includes(notePath) ? prev : [...prev, notePath]))
      requestAnimationFrame(() => textareaRef.current?.focus())
      return
    }
    if (pdfPath) {
      setAttachedPdfPath(pdfPath)
      requestAnimationFrame(() => textareaRef.current?.focus())
      return
    }
    if (!prompt.trim() && imageDataUrl) {
      setAttachedImage(imageDataUrl)
      requestAnimationFrame(() => textareaRef.current?.focus())
      return
    }
    if (prompt.trim()) {
      void sendTurn(prompt, imageDataUrl, pdfPath, page)
    }
  }, [pendingAgyAsk])

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items
    if (!items) return
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const blob = item.getAsFile()
        if (!blob) continue
        e.preventDefault()
        const reader = new FileReader()
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            setAttachedImage(reader.result)
            showToast('已粘贴截图附件', 'info')
          }
        }
        reader.readAsDataURL(blob)
        return
      }
    }
  }

  // Group live models by family + effort (just like Codex Model + Reasoning Effort!)
  const rawModels = configInfo && configInfo.models.length > 0 ? configInfo.models : FALLBACK_MODELS
  const families = groupAgyModels(rawModels)
  const activeSlug = modelSlug || configInfo?.defaultModel || rawModels[0]?.slug || ''
  const parsedActive = splitSlugAndEffort(activeSlug)
  const activeFamily =
    families.find(
      (f) =>
        f.standaloneSlug === activeSlug ||
        f.baseSlug === parsedActive.base ||
        Object.values(f.variants).includes(activeSlug)
    ) || families[0]
  const activeEfforts = activeFamily?.efforts || []
  const currentEffort: AgyEffort = activeEfforts.includes(parsedActive.effort)
    ? parsedActive.effort
    : activeEfforts[0] || 'medium'
  const activeApprovalMeta = APPROVAL_OPTIONS.find((a) => a.value === approvalMode)

  const handleSelectFamily = (nextBase: string) => {
    const fam = families.find((f) => f.baseSlug === nextBase)
    if (!fam) {
      persistModelSlug(nextBase)
      return
    }
    if (fam.standaloneSlug) {
      persistModelSlug(fam.standaloneSlug)
      return
    }
    const targetEff = fam.efforts.includes(currentEffort)
      ? currentEffort
      : fam.efforts.includes('medium')
        ? 'medium'
        : fam.efforts[0]
    const resolved = (targetEff && fam.variants[targetEff]) || Object.values(fam.variants)[0] || nextBase
    persistModelSlug(resolved)
  }

  const handleSelectEffort = (nextEff: AgyEffort) => {
    if (!activeFamily) return
    const resolved = activeFamily.variants[nextEff]
    if (resolved) persistModelSlug(resolved)
  }

  const visibleSessions =
    historyScope === 'paper' && activePdfPath
      ? sessions.filter((s) => s.paperPath === activePdfPath)
      : sessions

  return (
    <div className="h-full flex flex-col bg-obsidian-bg overflow-hidden text-xs">
      {/* Clean Message List (Zero top clutter — 1:1 aligned with CodexPanel!) */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {configInfo && !configInfo.available && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-left space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-amber-600 dark:text-amber-300 flex items-center gap-1.5">
                <Zap size={13} />
                <span>本机尚未安装 Antigravity CLI (agy)</span>
              </span>
              <button
                type="button"
                onClick={() => void loadAgyInfo(true)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-obsidian-border bg-obsidian-secondary hover:bg-obsidian-hover text-[11px] text-obsidian-text"
              >
                <RefreshCw size={11} className={refreshingModels ? 'animate-spin' : ''} />
                <span>重新检测</span>
              </button>
            </div>
            <p className="text-[11px] text-obsidian-muted leading-relaxed">
              Antigravity CLI 属于独立客户端工具，请在 PowerShell 安装并完成一次登录即可直接使用。
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <code className="px-2 py-1 rounded-md bg-obsidian-bg border border-obsidian-border font-mono text-[11px] text-obsidian-text select-all">
                irm https://antigravity.google/cli/install.ps1 | iex
              </code>
              <button
                type="button"
                onClick={async () => {
                  await window.paperApi.vault.copyText('irm https://antigravity.google/cli/install.ps1 | iex')
                  showToast('已复制 Antigravity CLI 安装命令', 'success')
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-obsidian-accent hover:bg-obsidian-accentHover text-white text-[11px] font-medium"
              >
                <Copy size={11} />
                <span>复制安装命令</span>
              </button>
              <a
                href="https://antigravity.google/docs/getting-started"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-obsidian-border bg-obsidian-secondary hover:bg-obsidian-hover text-[11px] text-obsidian-text"
              >
                <ExternalLink size={11} />
                <span>官方文档</span>
              </a>
            </div>
          </div>
        )}

        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-obsidian-muted gap-2 px-4">
            <Zap size={26} className="text-obsidian-accent opacity-65" />
            <p className="text-obsidian-text font-medium flex items-center gap-1.5">
              <span>本地 Antigravity CLI (AGY)</span>
              {configInfo && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] ${
                    configInfo.available
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : 'bg-rose-500/15 text-rose-400'
                  }`}
                >
                  {configInfo.available ? '就绪' : '未检测到'}
                </span>
              )}
            </p>
            <p className="leading-relaxed max-w-xs">
              直接复用本机 Antigravity 账号，支持读取论文 PDF 源文件、框选截图、切换历史会话续接上下文；模型、思考强度与权限控制均在下方输入栏。
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`w-fit max-w-[85%] rounded-2xl px-3 py-2 border ${
                  msg.role === 'user'
                    ? 'bg-obsidian-accent/12 border-obsidian-accent/35 rounded-br-md'
                    : 'bg-obsidian-secondary border-obsidian-border rounded-bl-md'
                }`}
              >
                <div className="flex items-center justify-between gap-4 mb-1 text-[10px] text-obsidian-muted">
                  <span className="font-semibold text-obsidian-text flex items-center gap-1.5">
                    <span>{msg.role === 'user' ? '你' : 'AGY'}</span>
                    {msg.page ? <span>· 第 {msg.page} 页</span> : null}
                    {msg.streaming && <Loader2 size={10} className="animate-spin text-obsidian-accent" />}
                  </span>
                  <span className="shrink-0">{msg.timestamp}</span>
                </div>

                {msg.pdfName && (
                  <div className="mb-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-obsidian-tertiary border border-obsidian-border text-[11px] text-obsidian-text">
                    <FileText size={11} className="text-rose-400" />
                    <span>{msg.pdfName}</span>
                  </div>
                )}

                {msg.imageDataUrl && (
                  <div className="mb-2 rounded border border-obsidian-border bg-white p-1 max-h-36 overflow-hidden flex justify-center">
                    <img src={msg.imageDataUrl} alt="Attachment" className="max-h-32 object-contain" />
                  </div>
                )}

                {msg.tools && msg.tools.length > 0 && (
                  <div className="mb-2 space-y-1">
                    {msg.tools.map((t, idx) => (
                      <div
                        key={idx}
                        className="flex items-center gap-1.5 px-2 py-0.5 rounded bg-obsidian-tertiary/80 text-[10px] font-mono text-obsidian-muted truncate"
                      >
                        <Wrench size={10} className="text-obsidian-accent shrink-0" />
                        <span className="truncate">{t}</span>
                      </div>
                    ))}
                  </div>
                )}

                {msg.content ? (
                  <div
                    className="md-preview text-[13px] text-obsidian-text break-words"
                    dangerouslySetInnerHTML={{ __html: renderObsidianMarkdown(msg.content) }}
                  />
                ) : msg.streaming ? (
                  <div className="flex items-center gap-1.5 text-obsidian-muted py-1">
                    <Loader2 size={13} className="animate-spin text-obsidian-accent" />
                    <span>AGY 正在思考与分析...</span>
                  </div>
                ) : null}

                {msg.role === 'assistant' && !msg.streaming && !msg.error && msg.content && (
                  <div className="mt-2 pt-1.5 border-t border-obsidian-border flex items-center gap-1.5">
                    <button
                      onClick={() =>
                        appendToCurrentPaperNote(`### AGY 精读解析 (${msg.timestamp})\n\n${msg.content}`)
                      }
                      title="直接导入并追加到当前论文主笔记（*_data/<论文名>/<论文名>.md）"
                      className="flex items-center gap-1 px-2 py-0.5 rounded bg-obsidian-tertiary hover:bg-obsidian-hover border border-obsidian-border text-[11px] text-obsidian-text"
                    >
                      <NotebookPen size={11} className="text-obsidian-accent" />
                      <span>追加主笔记</span>
                    </button>
                    <button
                      onClick={() => openNewNoteDialog(msg.content)}
                      title="导出为独立笔记（默认命名 笔记N_概括，可重命名）"
                      className="flex items-center gap-1 px-2 py-0.5 rounded bg-obsidian-tertiary hover:bg-obsidian-hover border border-obsidian-border text-[11px] text-obsidian-text"
                    >
                      <FilePlus2 size={11} className="text-obsidian-accent" />
                      <span>导出笔记</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))
        )}
        <div ref={listEndRef} />
      </div>

      {/* Unified Bottom Composer Dock (1:1 aligned with CodexPanel!) */}
      <div className="p-2 border-t border-obsidian-border bg-obsidian-secondary shrink-0">
        <div className="rounded-xl bg-obsidian-bg border border-obsidian-border focus-within:border-obsidian-accent transition p-2 space-y-1.5">
          {(attachedImage || attachedPdfPath || attachedNotePaths.length > 0) && (
            <div className="flex flex-wrap items-center gap-2">
              {attachedPdfPath && (
                <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-obsidian-tertiary border border-obsidian-accent/50 text-[11px] text-obsidian-text max-w-full">
                  <FileText size={12} className="text-rose-400 shrink-0" />
                  <span className="truncate font-medium">{attachedPdfPath.split(/[\\/]/).pop()}</span>
                  <button
                    onClick={() => setAttachedPdfPath(undefined)}
                    className="p-0.5 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text"
                  >
                    <X size={11} />
                  </button>
                </div>
              )}
              {attachedNotePaths.map((np) => (
                <div
                  key={np}
                  className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-obsidian-tertiary border border-obsidian-accent/50 text-[11px] text-obsidian-text max-w-full"
                >
                  <NotebookPen size={12} className="text-obsidian-accent shrink-0" />
                  <span className="truncate font-medium">{np.split(/[\\/]/).pop()}</span>
                  <button
                    onClick={() => setAttachedNotePaths((prev) => prev.filter((x) => x !== np))}
                    className="p-0.5 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text"
                  >
                    <X size={11} />
                  </button>
                </div>
              ))}
              {attachedImage && (
                <div className="relative inline-block border border-obsidian-border rounded bg-white p-0.5">
                  <img src={attachedImage} alt="preview" className="h-14 object-contain" />
                  <button
                    onClick={() => setAttachedImage(undefined)}
                    className="absolute -top-1.5 -right-1.5 bg-obsidian-bg border border-obsidian-border rounded-full p-0.5"
                  >
                    <X size={10} />
                  </button>
                </div>
              )}
            </div>
          )}

          <textarea
            ref={textareaRef}
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onPaste={handlePaste}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void sendTurn(input, attachedImage, attachedPdfPath, draftPage.current)
              }
            }}
            placeholder={
              threadId
                ? '继续追问 AGY（已自动续接当前会话，Enter 发送）...'
                : '输入问题发送给本地 Antigravity CLI（Enter 发送 / Shift+Enter 换行）...'
            }
            className="w-full bg-transparent text-xs text-obsidian-text outline-none resize-none"
          />

          {/* Bottom Controls Footer */}
          <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-obsidian-border/70">
            <div className="flex flex-wrap items-center gap-1 text-[11px] min-w-0">
              {/* New AGY Session */}
              <button
                onClick={handleNewChat}
                title="新建 AGY 对话"
                className="p-1 rounded-md hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-accent"
              >
                <MessageSquarePlus size={14} />
              </button>

              {/* AGY History Manager (opens UPWARD, restores exact conversation_id for resume!) */}
              <div ref={historyRef} className="relative">
                <button
                  onClick={() => setHistoryOpen((v) => !v)}
                  title={`AGY 历史对话管理（共 ${sessions.length} 条，支持续接原会话）`}
                  className={`flex items-center gap-1 px-1.5 py-0.5 rounded-md transition ${
                    historyOpen
                      ? 'bg-obsidian-accent/15 text-obsidian-accent'
                      : 'text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-hover'
                  }`}
                >
                  <History size={13} />
                  <span className="font-mono text-[10px]">{sessions.length}</span>
                </button>

                {historyOpen && (
                  <div className="absolute left-0 bottom-full mb-2 w-64 max-h-72 overflow-y-auto rounded-xl bg-obsidian-secondary border border-obsidian-border shadow-2xl p-1.5 z-50 animate-pop-in space-y-0.5">
                    <div className="px-2 py-1 flex items-center justify-between text-[11px] text-obsidian-muted border-b border-obsidian-border mb-1 gap-1.5">
                      <span className="font-medium text-obsidian-text">AGY 历史对话</span>
                      <div className="flex items-center gap-1">
                        <div className="flex items-center rounded border border-obsidian-border overflow-hidden text-[9.5px]">
                          <button
                            type="button"
                            onClick={() => setHistoryScope('paper')}
                            className={`px-1.5 py-0.5 ${
                              historyScope === 'paper'
                                ? 'bg-obsidian-accent text-white'
                                : 'bg-obsidian-bg text-obsidian-muted'
                            }`}
                          >
                            本篇
                          </button>
                          <button
                            type="button"
                            onClick={() => setHistoryScope('all')}
                            className={`px-1.5 py-0.5 ${
                              historyScope === 'all'
                                ? 'bg-obsidian-accent text-white'
                                : 'bg-obsidian-bg text-obsidian-muted'
                            }`}
                          >
                            全部
                          </button>
                        </div>
                        {sessions.length > 0 && (
                          <button
                            onClick={() => {
                              commitSessions(() => [])
                              handleNewChat()
                            }}
                            className="text-rose-400 hover:underline text-[10px]"
                          >
                            清空
                          </button>
                        )}
                      </div>
                    </div>
                    {visibleSessions.length === 0 ? (
                      <div className="py-4 text-center text-[11px] text-obsidian-muted">暂无历史对话</div>
                    ) : (
                      visibleSessions.map((s) => (
                        <div
                          key={s.id}
                          onClick={() => {
                            if (running) void handleStop()
                            setActiveSessionId(s.id)
                            setHistoryOpen(false)
                          }}
                          className={`group flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg cursor-pointer transition ${
                            s.id === activeSessionId
                              ? 'bg-obsidian-accent/15 text-obsidian-accent'
                              : 'hover:bg-obsidian-hover text-obsidian-text'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1">
                              <MessageSquare size={11} className="shrink-0 opacity-70" />
                              <span className="truncate text-[11px] font-medium">{s.title}</span>
                            </div>
                            <div className="text-[10px] text-obsidian-muted truncate mt-0.5">
                              {s.messages.length} 条 · {s.updatedAt}
                              {s.threadId ? ' · 可续接' : ''}
                            </div>
                          </div>
                          <button
                            onClick={(e) => handleDeleteSession(s.id, e)}
                            title="删除该对话"
                            className="p-1 rounded opacity-0 group-hover:opacity-100 hover:bg-rose-500/20 text-obsidian-muted hover:text-rose-400"
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>

              {/* Attach current PDF */}
              <button
                onClick={() => {
                  if (!activePdfPath) {
                    showToast('请先打开一篇论文 PDF', 'info')
                    return
                  }
                  setAttachedPdfPath(activePdfPath)
                  requestAnimationFrame(() => textareaRef.current?.focus())
                }}
                title="附加当前论文 PDF 源文件"
                className="p-1 rounded-md text-obsidian-muted hover:text-obsidian-accent hover:bg-obsidian-hover transition"
              >
                <FileText size={13} />
              </button>

              {/* Import Paper Note into AGY Chat */}
              <div ref={notePickerRef} className="relative">
                <button
                  onClick={openNotePicker}
                  title="导入当前论文的笔记到对话"
                  className={`p-1 rounded-md transition ${
                    notePickerOpen
                      ? 'bg-obsidian-accent/15 text-obsidian-accent'
                      : 'text-obsidian-muted hover:text-obsidian-accent hover:bg-obsidian-hover'
                  }`}
                >
                  <NotebookPen size={13} />
                </button>
                {notePickerOpen && (
                  <div className="absolute left-0 bottom-full mb-2 w-60 max-h-60 overflow-y-auto rounded-xl bg-obsidian-secondary border border-obsidian-border shadow-2xl p-1.5 z-50 animate-pop-in space-y-0.5">
                    <div className="px-2 py-1 text-[11px] font-medium text-obsidian-text border-b border-obsidian-border mb-1">
                      导入笔记到 AGY 对话
                    </div>
                    {paperNotesList.length === 0 ? (
                      <div className="py-3 text-center text-[11px] text-obsidian-muted">
                        当前论文暂无笔记文件
                      </div>
                    ) : (
                      paperNotesList.map((n) => (
                        <button
                          key={n.path}
                          onClick={() => {
                            setAttachedNotePaths((prev) => (prev.includes(n.path) ? prev : [...prev, n.path]))
                            setNotePickerOpen(false)
                            requestAnimationFrame(() => textareaRef.current?.focus())
                          }}
                          className="w-full flex items-center gap-1.5 px-2 py-1.5 rounded-lg hover:bg-obsidian-hover text-left text-[11px] text-obsidian-text"
                        >
                          <NotebookPen size={11} className="text-obsidian-accent shrink-0" />
                          <span className="truncate flex-1">{n.stem}</span>
                          {n.isPrimary && (
                            <span className="text-[9px] px-1 rounded bg-obsidian-accent/15 text-obsidian-accent shrink-0">
                              主
                            </span>
                          )}
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              <div className="h-3.5 w-px bg-obsidian-border mx-0.5" />

              {/* Model Family Selector (live from `agy models`) */}
              <div
                className="flex items-center gap-1 px-1 py-0.5 rounded bg-obsidian-secondary border border-obsidian-border"
                title="Antigravity 模型（自动从本地 agy models 获取）"
              >
                <Cpu size={10} className="text-obsidian-accent shrink-0" />
                {customModelMode ? (
                  <input
                    autoFocus
                    value={modelSlug}
                    onChange={(e) => persistModelSlug(e.target.value)}
                    onBlur={() => setCustomModelMode(false)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === 'Escape') setCustomModelMode(false)
                    }}
                    placeholder="模型 slug..."
                    className="w-28 bg-transparent outline-none text-obsidian-text font-mono text-[10px]"
                  />
                ) : (
                  <select
                    value={activeFamily?.baseSlug || activeSlug}
                    onChange={(e) => {
                      if (e.target.value === '__custom__') setCustomModelMode(true)
                      else handleSelectFamily(e.target.value)
                    }}
                    className="bg-obsidian-secondary text-obsidian-text outline-none font-mono text-[10px] max-w-[118px] cursor-pointer"
                  >
                    {families.map((f) => (
                      <option key={f.baseSlug} value={f.baseSlug} className="bg-obsidian-secondary text-obsidian-text">
                        {f.label}
                      </option>
                    ))}
                    <option value="__custom__" className="bg-obsidian-secondary text-obsidian-accent">
                      自定义...
                    </option>
                  </select>
                )}
                <button
                  onClick={() => loadAgyInfo(true)}
                  title="重新从本地 agy CLI 获取模型列表"
                  className="p-0.5 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-accent"
                >
                  <RefreshCw size={9} className={refreshingModels ? 'animate-spin' : ''} />
                </button>
              </div>

              {/* Reasoning Effort (dynamically matches selected AGY model family's efforts!) */}
              {activeEfforts.length > 0 && (
                <div
                  className="flex items-center gap-0.5 px-1 py-0.5 rounded bg-obsidian-secondary border border-obsidian-border"
                  title="思考强度"
                >
                  <Brain size={10} className="text-obsidian-accent shrink-0" />
                  <select
                    value={currentEffort}
                    onChange={(e) => handleSelectEffort(e.target.value as AgyEffort)}
                    className="bg-obsidian-secondary text-obsidian-text outline-none text-[10px] cursor-pointer"
                  >
                    {activeEfforts.map((eff) => (
                      <option key={eff} value={eff} className="bg-obsidian-secondary text-obsidian-text">
                        {EFFORT_LABELS[eff] || eff}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Approval Policy */}
              <div
                className={`flex items-center gap-0.5 px-1 py-0.5 rounded bg-obsidian-secondary border ${
                  approvalMode === 'full-access' ? 'border-amber-500/60' : 'border-obsidian-border'
                }`}
                title={activeApprovalMeta?.desc || '权限与批准策略'}
              >
                <Shield
                  size={10}
                  className={
                    approvalMode === 'full-access' ? 'text-amber-400 shrink-0' : 'text-obsidian-accent shrink-0'
                  }
                />
                <select
                  value={approvalMode}
                  onChange={(e) => handleSelectApproval(e.target.value as AgyApprovalMode)}
                  className="bg-obsidian-secondary text-obsidian-text outline-none text-[10px] cursor-pointer"
                >
                  {APPROVAL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value} className="bg-obsidian-secondary text-obsidian-text">
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {running ? (
              <button
                onClick={() => void handleStop()}
                title="停止执行"
                className="h-7 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-medium flex items-center justify-center transition shrink-0"
              >
                <Square size={12} />
              </button>
            ) : (
              <button
                disabled={
                  (!input.trim() && !attachedImage && !attachedPdfPath && attachedNotePaths.length === 0) ||
                  configInfo?.available === false
                }
                onClick={() => void sendTurn(input, attachedImage, attachedPdfPath, draftPage.current)}
                title="发送 (Enter)"
                className="h-7 px-2.5 rounded-lg bg-obsidian-accent hover:bg-obsidian-accentHover text-white font-medium flex items-center justify-center disabled:opacity-40 transition shrink-0"
              >
                <Send size={13} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

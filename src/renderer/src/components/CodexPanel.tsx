import React, { useEffect, useRef, useState } from 'react'
import {
  Brain,
  ChevronDown,
  ChevronRight,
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
  Terminal,
  Trash2,
  Wrench,
  X
} from 'lucide-react'
import {
  CodexApprovalMode,
  CodexConfigInfo,
  CodexReasoningEffort,
  CodexStreamEvent
} from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import { renderObsidianMarkdown } from '../utils/markdown'

interface CodexMsg {
  id: string
  role: 'user' | 'assistant'
  content: string
  reasoning?: string
  tools?: string[]
  imageDataUrl?: string
  pdfName?: string
  page?: number
  timestamp: string
  streaming?: boolean
  error?: boolean
}

interface CodexSession {
  id: string
  title: string
  threadId: string
  updatedAt: string
  messages: CodexMsg[]
}

const CODEX_SESSIONS_KEY = 'paperstudio:codexSessions:v1'

const EFFORT_LABELS: Record<CodexReasoningEffort, string> = {
  minimal: '极简',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最大',
  ultra: '超强'
}

const DEFAULT_EFFORTS: CodexReasoningEffort[] = ['low', 'medium', 'high', 'xhigh']

const APPROVAL_OPTIONS: Array<{ value: CodexApprovalMode; label: string; desc: string }> = [
  { value: 'read-only', label: '只读', desc: '仅分析读取，禁止修改文件或执行写命令' },
  { value: 'on-request', label: '询问', desc: '工作区沙盒内按策略请求批准' },
  { value: 'approve-for-me', label: '自动', desc: '工作区可写 + 自动审查批准' },
  { value: 'full-access', label: '放行', desc: '跳过沙盒与确认提示（最高权限）' }
]

const BASE_MODELS = ['gpt-5.4', 'gpt-5.3-codex', 'o3', 'o4-mini']

function loadCodexSessions(): CodexSession[] {
  try {
    const raw = localStorage.getItem(CODEX_SESSIONS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed
  } catch {
    // ignore
  }
  return []
}

function saveCodexSessions(sessions: CodexSession[]): void {
  try {
    const compact = sessions.slice(0, 40).map((s) => ({
      ...s,
      messages: s.messages.map((m, idx) => ({
        ...m,
        streaming: false,
        imageDataUrl: idx < s.messages.length - 6 ? undefined : m.imageDataUrl
      }))
    }))
    localStorage.setItem(CODEX_SESSIONS_KEY, JSON.stringify(compact))
  } catch {
    // ignore quota errors
  }
}

export const CodexPanel: React.FC = () => {
  const {
    vaultPath,
    settings,
    activePdfPath,
    activePdfMeta,
    pendingCodexAsk,
    consumePendingCodexAsk,
    appendToCurrentPaperNote,
    openNewNoteDialog,
    updateSettings,
    showToast
  } = useAppStore()

  const [configInfo, setConfigInfo] = useState<CodexConfigInfo | null>(null)
  const [refreshingModels, setRefreshingModels] = useState(false)
  const [model, setModel] = useState<string>(
    () => settings.codexModel || localStorage.getItem('paperstudio:codexModel') || ''
  )
  const [customModelMode, setCustomModelMode] = useState(false)
  const [effort, setEffort] = useState<CodexReasoningEffort>(
    () =>
      settings.codexEffort ||
      (localStorage.getItem('paperstudio:codexEffort') as CodexReasoningEffort) ||
      'high'
  )
  const [approvalMode, setApprovalMode] = useState<CodexApprovalMode>(
    () =>
      settings.codexApprovalMode ||
      (localStorage.getItem('paperstudio:codexApproval') as CodexApprovalMode) ||
      'read-only'
  )

  const [sessions, setSessions] = useState<CodexSession[]>(() => loadCodexSessions())
  const [activeSessionId, setActiveSessionId] = useState<string>(() => {
    const initial = loadCodexSessions()
    return initial[0]?.id || `cs_${Date.now()}`
  })
  const [historyOpen, setHistoryOpen] = useState(false)
  const historyRef = useRef<HTMLDivElement>(null)

  const [expandedReasoning, setExpandedReasoning] = useState<Record<string, boolean>>({})
  const [input, setInput] = useState('')
  const [attachedImage, setAttachedImage] = useState<string | undefined>(undefined)
  const [attachedPdfPath, setAttachedPdfPath] = useState<string | undefined>(undefined)
  const [attachedNotePaths, setAttachedNotePaths] = useState<string[]>([])
  const [notePickerOpen, setNotePickerOpen] = useState(false)
  const [paperNotesList, setPaperNotesList] = useState<Array<{ path: string; name: string; stem: string; isPrimary: boolean }>>([])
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

  const commitSessions = (updater: (prev: CodexSession[]) => CodexSession[]) => {
    setSessions((prev) => {
      const next = updater(prev)
      saveCodexSessions(next)
      return next
    })
  }

  // Sync from persisted disk settings whenever settings hydrate or change in SettingsModal
  useEffect(() => {
    if (settings.codexModel && settings.codexModel !== model) {
      setModel(settings.codexModel)
    }
    if (settings.codexEffort && settings.codexEffort !== effort) {
      setEffort(settings.codexEffort)
    }
    if (settings.codexApprovalMode && settings.codexApprovalMode !== approvalMode) {
      setApprovalMode(settings.codexApprovalMode)
    }
  }, [settings.codexModel, settings.codexEffort, settings.codexApprovalMode])

  const handleSelectModel = (nextModel: string) => {
    setModel(nextModel)
    if (nextModel) {
      localStorage.setItem('paperstudio:codexModel', nextModel)
      updateSettings({ codexModel: nextModel }, { silent: true })
    }
  }

  const handleSelectEffort = (nextEffort: CodexReasoningEffort) => {
    setEffort(nextEffort)
    localStorage.setItem('paperstudio:codexEffort', nextEffort)
    updateSettings({ codexEffort: nextEffort }, { silent: true })
  }

  const handleSelectApproval = (nextApproval: CodexApprovalMode) => {
    setApprovalMode(nextApproval)
    localStorage.setItem('paperstudio:codexApproval', nextApproval)
    updateSettings({ codexApprovalMode: nextApproval }, { silent: true })
  }

  const loadCodexInfo = async (notify = false) => {
    setRefreshingModels(true)
    try {
      const info = await window.paperApi.codex.info()
      setConfigInfo(info)
      setModel((prev) => prev || settings.codexModel || info.defaultModel)
      if (!settings.codexEffort && !localStorage.getItem('paperstudio:codexEffort')) {
        setEffort(info.defaultEffort)
      }
      if (notify) {
        showToast(
          info.models.length > 0
            ? `已从 Codex CLI 读取 ${info.models.length} 个可用模型`
            : '已刷新 Codex CLI 配置',
          'success'
        )
      }
    } catch {
      // ignore
    } finally {
      setRefreshingModels(false)
    }
  }

  useEffect(() => {
    loadCodexInfo(false)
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

  // Subscribe to real-time JSONL stream events from Codex CLI
  useEffect(() => {
    const off = window.paperApi.codex.onEvent((ev: CodexStreamEvent) => {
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
              if (ev.type === 'reasoning') {
                return { ...m, reasoning: ev.text || m.reasoning }
              }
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
    await window.paperApi.codex.cancel()
    setRunning(false)
    showToast('已停止 Codex CLI 执行', 'info')
  }

  const handleNewChat = () => {
    if (running) handleStop()
    const newId = `cs_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`
    setActiveSessionId(newId)
    setHistoryOpen(false)
    draftPage.current = undefined
    setInput('')
    setAttachedImage(undefined)
    setAttachedPdfPath(undefined)
    requestAnimationFrame(() => textareaRef.current?.focus())
  }

  const handleDeleteSession = (id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    commitSessions((prev) => {
      const next = prev.filter((s) => s.id !== id)
      if (id === activeSessionId) {
        setActiveSessionId(next[0]?.id || `cs_${Date.now()}`)
      }
      return next
    })
  }

  const sendTurn = async (promptText: string, imgUrl?: string, pdfPath?: string, page?: number) => {
    const trimmed = promptText.trim()
    if (!trimmed || running) return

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

    const notesToAttach = [...attachedNotePaths]
    const noteDisplayPrefix =
      notesToAttach.length > 0
        ? notesToAttach.map((p) => `[导入笔记：${p.split(/[\\/]/).pop()}]`).join(' ') + '\n\n'
        : ''
    const notePromptPrefix =
      notesToAttach.length > 0
        ? notesToAttach.map((p) => `[附带论文笔记文件: ${p}]`).join('\n') + '\n\n'
        : ''

    const userMsg: CodexMsg = {
      id: `u_${runId}`,
      role: 'user',
      content: `${noteDisplayPrefix}${trimmed}`,
      imageDataUrl: imgUrl,
      pdfName,
      page,
      timestamp: nowStr
    }
    const assistantMsg: CodexMsg = {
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
      trimmed.replace(/\s+/g, ' ').slice(0, 26) + (trimmed.length > 26 ? '…' : '')

    commitSessions((prev) => {
      const exists = prev.some((s) => s.id === sid)
      const nextSession: CodexSession = {
        id: sid,
        title: autoTitle,
        threadId: currentThread,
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
      const res = await window.paperApi.codex.run({
        runId,
        prompt: `${notePromptPrefix}${trimmed}`,
        model: model.trim() || configInfo?.defaultModel,
        reasoningEffort: effort,
        approvalMode,
        cwd: vaultPath || undefined,
        imageDataUrl: imgUrl,
        pdfPath,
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
    if (!pendingCodexAsk) return
    const { prompt, imageDataUrl, pdfPath, notePath, page, draftOnly } = pendingCodexAsk
    consumePendingCodexAsk()
    if (draftOnly) {
      setInput((previous) => previous.trim() ? `${previous}\n\n${prompt}` : prompt)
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
      sendTurn(prompt, imageDataUrl, pdfPath, page)
    }
  }, [pendingCodexAsk])

  const liveModels = configInfo?.models || []
  const modelChoices: Array<{ slug: string; label: string }> = (() => {
    const map = new Map<string, string>()
    for (const m of liveModels) map.set(m.slug, m.displayName || m.slug)
    if (configInfo?.defaultModel && !map.has(configInfo.defaultModel)) {
      map.set(configInfo.defaultModel, configInfo.defaultModel)
    }
    if (model && !map.has(model)) map.set(model, model)
    if (map.size === 0) {
      for (const m of BASE_MODELS) map.set(m, m)
    }
    return Array.from(map.entries()).map(([slug, label]) => ({ slug, label }))
  })()
  const activeModelMeta = liveModels.find((m) => m.slug === model)
  const availableEfforts: CodexReasoningEffort[] =
    activeModelMeta && activeModelMeta.efforts.length > 0 ? activeModelMeta.efforts : DEFAULT_EFFORTS
  const activeApprovalMeta = APPROVAL_OPTIONS.find((a) => a.value === approvalMode)

  return (
    <div className="h-full flex flex-col bg-obsidian-bg overflow-hidden text-xs">
      {/* Clean Message List (Zero top clutter!) */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {configInfo && !configInfo.available && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-left space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-amber-600 dark:text-amber-300 flex items-center gap-1.5">
                <Terminal size={13} />
                <span>本机尚未安装 Codex CLI</span>
              </span>
              <button
                type="button"
                onClick={() => void loadCodexInfo(true)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-obsidian-border bg-obsidian-secondary hover:bg-obsidian-hover text-[11px] text-obsidian-text"
              >
                <RefreshCw size={11} className={refreshingModels ? 'animate-spin' : ''} />
                <span>重新检测</span>
              </button>
            </div>
            <p className="text-[11px] text-obsidian-muted leading-relaxed">
              Codex 属于独立客户端工具，未打包在应用内。如需使用 Codex 对话、MD 译文或论文摘要，请先自行安装并登录；也可直接切回 Gemini / DeepSeek / API 使用。
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <code className="px-2 py-1 rounded-md bg-obsidian-bg border border-obsidian-border font-mono text-[11px] text-obsidian-text select-all">
                npm i -g @openai/codex
              </code>
              <button
                type="button"
                onClick={async () => {
                  await window.paperApi.vault.copyText('npm i -g @openai/codex')
                  showToast('已复制 Codex CLI 安装命令（安装后运行 codex login 登录）', 'success')
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-obsidian-accent hover:bg-obsidian-accentHover text-white text-[11px] font-medium"
              >
                <Copy size={11} />
                <span>复制安装命令</span>
              </button>
              <a
                href="https://github.com/openai/codex"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-obsidian-border bg-obsidian-secondary hover:bg-obsidian-hover text-[11px] text-obsidian-text"
              >
                <ExternalLink size={11} />
                <span>下载说明</span>
              </a>
            </div>
          </div>
        )}
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-obsidian-muted gap-2 px-4">
            <Terminal size={26} className="text-obsidian-accent opacity-65" />
            <p className="text-obsidian-text font-medium flex items-center gap-1.5">
              <span>本地 Codex CLI</span>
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
              支持直接读取论文 PDF 源文件、框选截图、切换历史会话续接上下文；模型、思考强度与权限控制均在下方输入栏。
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
                    <span>{msg.role === 'user' ? '你' : 'Codex'}</span>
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

                {msg.reasoning && (
                  <div className="mb-2 rounded-md bg-obsidian-bg/80 border border-obsidian-border overflow-hidden">
                    <button
                      onClick={() =>
                        setExpandedReasoning((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                      }
                      className="w-full flex items-center gap-1.5 px-2 py-1 text-[11px] text-obsidian-muted hover:text-obsidian-text"
                    >
                      {expandedReasoning[msg.id] ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                      <Brain size={11} className="text-obsidian-accent" />
                      <span>思考过程</span>
                    </button>
                    {expandedReasoning[msg.id] && (
                      <div className="px-2.5 pb-2 text-[11px] text-obsidian-muted whitespace-pre-wrap leading-relaxed border-t border-obsidian-border/60 pt-1.5 max-h-48 overflow-y-auto">
                        {msg.reasoning}
                      </div>
                    )}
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
                    <span>Codex 正在思考与分析...</span>
                  </div>
                ) : null}

                {msg.role === 'assistant' && !msg.streaming && !msg.error && msg.content && (
                  <div className="mt-2 pt-1.5 border-t border-obsidian-border flex items-center gap-1.5">
                    <button
                      onClick={() =>
                        appendToCurrentPaperNote(`### Codex 精读解析 (${msg.timestamp})\n\n${msg.content}`)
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

      {/* Unified Bottom Composer Dock (ALL controls + Session Manager live at the bottom!) */}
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
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                sendTurn(input, attachedImage, attachedPdfPath, draftPage.current)
              }
            }}
            placeholder={
              threadId
                ? '继续追问 Codex（已自动续接当前会话，Enter 发送）...'
                : '输入问题发送给本地 Codex CLI（Enter 发送 / Shift+Enter 换行）...'
            }
            className="w-full bg-transparent text-xs text-obsidian-text outline-none resize-none"
          />

          {/* Bottom Controls Footer */}
          <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-obsidian-border/70">
            <div className="flex flex-wrap items-center gap-1 text-[11px] min-w-0">
              {/* New Codex Session */}
              <button
                onClick={handleNewChat}
                title="新建 Codex 对话"
                className="p-1 rounded-md hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-accent"
              >
                <MessageSquarePlus size={14} />
              </button>

              {/* Codex History Manager (opens UPWARD, restores exact threadId for resume!) */}
              <div ref={historyRef} className="relative">
                <button
                  onClick={() => setHistoryOpen((v) => !v)}
                  title={`Codex 历史对话管理（共 ${sessions.length} 条，支持续接原 Thread）`}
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
                    <div className="px-2 py-1 flex items-center justify-between text-[11px] text-obsidian-muted border-b border-obsidian-border mb-1">
                      <span className="font-medium text-obsidian-text">Codex 历史对话</span>
                      {sessions.length > 0 && (
                        <button
                          onClick={() => {
                            commitSessions(() => [])
                            handleNewChat()
                          }}
                          className="text-rose-400 hover:underline text-[10px]"
                        >
                          清空全部
                        </button>
                      )}
                    </div>
                    {sessions.length === 0 ? (
                      <div className="py-4 text-center text-[11px] text-obsidian-muted">暂无历史对话</div>
                    ) : (
                      sessions.map((s) => (
                        <div
                          key={s.id}
                          onClick={() => {
                            if (running) handleStop()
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

              {/* Import Paper Note into Codex Chat */}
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
                      导入笔记到 Codex 对话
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

              {/* Model Selector (live from local ~/.codex/models_cache.json) */}
              <div
                className="flex items-center gap-1 px-1 py-0.5 rounded bg-obsidian-secondary border border-obsidian-border"
                title="Codex 模型（自动从本地 Codex 账户获取）"
              >
                <Cpu size={10} className="text-obsidian-accent shrink-0" />
                {customModelMode ? (
                  <input
                    autoFocus
                    value={model}
                    onChange={(e) => handleSelectModel(e.target.value)}
                    onBlur={() => setCustomModelMode(false)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === 'Escape') setCustomModelMode(false)
                    }}
                    placeholder="模型名..."
                    className="w-24 bg-transparent outline-none text-obsidian-text font-mono text-[10px]"
                  />
                ) : (
                  <select
                    value={model}
                    onChange={(e) => {
                      if (e.target.value === '__custom__') setCustomModelMode(true)
                      else handleSelectModel(e.target.value)
                    }}
                    className="bg-obsidian-secondary text-obsidian-text outline-none font-mono text-[10px] max-w-[106px] cursor-pointer"
                  >
                    {modelChoices.map((m) => (
                      <option key={m.slug} value={m.slug} className="bg-obsidian-secondary text-obsidian-text">
                        {m.label}
                      </option>
                    ))}
                    <option value="__custom__" className="bg-obsidian-secondary text-obsidian-accent">
                      自定义...
                    </option>
                  </select>
                )}
                <button
                  onClick={() => loadCodexInfo(true)}
                  title="重新从本地 Codex CLI 获取模型列表"
                  className="p-0.5 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-accent"
                >
                  <RefreshCw size={9} className={refreshingModels ? 'animate-spin' : ''} />
                </button>
              </div>

              {/* Reasoning Effort (dynamically matches selected Codex model's supported efforts!) */}
              <div
                className="flex items-center gap-0.5 px-1 py-0.5 rounded bg-obsidian-secondary border border-obsidian-border"
                title="思考强度 (-c model_reasoning_effort)"
              >
                <Brain size={10} className="text-obsidian-accent shrink-0" />
                <select
                  value={availableEfforts.includes(effort) ? effort : availableEfforts[0]}
                  onChange={(e) => handleSelectEffort(e.target.value as CodexReasoningEffort)}
                  className="bg-obsidian-secondary text-obsidian-text outline-none text-[10px] cursor-pointer"
                >
                  {availableEfforts.map((eff) => (
                    <option key={eff} value={eff} className="bg-obsidian-secondary text-obsidian-text">
                      {EFFORT_LABELS[eff] || eff}
                    </option>
                  ))}
                </select>
              </div>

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
                  onChange={(e) => handleSelectApproval(e.target.value as CodexApprovalMode)}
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
                onClick={handleStop}
                title="停止执行"
                className="h-7 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-medium flex items-center justify-center transition shrink-0"
              >
                <Square size={12} />
              </button>
            ) : (
              <button
                disabled={!input.trim() || configInfo?.available === false}
                onClick={() => sendTurn(input, attachedImage, attachedPdfPath, draftPage.current)}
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

import { AgySelect } from './AgySelect'
import React, { useEffect, useRef, useState } from 'react'
import {
  BookMarked,
  Brain,
  Cpu,
  FilePlus2,
  FileText,
  History,
  Loader2,
  MessageSquare,
  MessageSquarePlus,
  NotebookPen,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  X
} from 'lucide-react'
import { ApiReasoningEffort, ChatMessage } from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import { renderObsidianMarkdown } from '../utils/markdown'

interface ApiSession {
  id: string
  title: string
  paperPath?: string
  paperPaths?: string[]
  paperTitle?: string
  updatedAt: string
  messages: ChatMessage[]
}

type HistoryScope = 'paper' | 'all'

const SESSIONS_KEY = 'paperstudio:apiChatSessions:v1'
const SCOPE_KEY = 'paperstudio:apiChatScope:v1'

function normPath(p?: string | null): string {
  return (p || '').trim().replace(/\\/g, '/').toLowerCase()
}

function sessionMatchesPaper(s: ApiSession, pdfPath?: string | null, pdfTitle?: string): boolean {
  const curPath = normPath(pdfPath)
  if (!curPath) return !s.paperPath && (!s.paperPaths || s.paperPaths.length === 0)
  if (Array.isArray(s.paperPaths) && s.paperPaths.length > 0) {
    return s.paperPaths.some((p) => normPath(p) === curPath)
  }
  if (s.paperPath) return normPath(s.paperPath) === curPath
  // Legacy sessions created before paperPath existed: fall back to matching paperTitle
  return Boolean(pdfTitle && s.paperTitle && s.paperTitle === pdfTitle)
}

const PROVIDER_MODELS: Record<'deepseek' | 'gemini' | 'openai', string[]> = {
  deepseek: ['deepseek-chat', 'deepseek-reasoner'],
  gemini: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-3-flash-preview'],
  openai: ['gpt-5.4', 'gpt-4.1', 'gpt-4o', 'gpt-4o-mini', 'o3-mini']
}

const EFFORT_OPTIONS: Array<{ value: ApiReasoningEffort; label: string }> = [
  { value: 'none', label: '关闭' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' }
]

function loadSessions(): ApiSession[] {
  try {
    const raw = localStorage.getItem(SESSIONS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed
  } catch {
    // ignore
  }
  return []
}

function saveSessions(sessions: ApiSession[]): void {
  try {
    const compact = sessions.slice(0, 40).map((s) => ({
      ...s,
      messages: s.messages.map((m, idx) =>
        idx < s.messages.length - 6 && m.imageDataUrl ? { ...m, imageDataUrl: undefined } : m
      )
    }))
    localStorage.setItem(SESSIONS_KEY, JSON.stringify(compact))
  } catch {
    // ignore quota errors
  }
}

export const ApiChatPanel: React.FC = () => {
  const {
    vaultPath,
    settings,
    activePdfPath,
    activePdfMeta,
    annotations,
    pendingApiAsk,
    consumePendingApiAsk,
    appendToCurrentPaperNote,
    openNewNoteDialog,
    updateSettings,
    setSettingsOpen,
    showToast
  } = useAppStore()

  const [sessions, setSessions] = useState<ApiSession[]>(() => loadSessions())
  const [historyScope, setHistoryScope] = useState<HistoryScope>(() => {
    const saved = localStorage.getItem(SCOPE_KEY)
    return saved === 'all' ? 'all' : 'paper'
  })
  const [activeSessionId, setActiveSessionId] = useState<string>(() => {
    const initial = loadSessions()
    return initial[0]?.id || `s_${Date.now()}`
  })
  const [historyOpen, setHistoryOpen] = useState(false)
  const historyRef = useRef<HTMLDivElement>(null)

  const [reasoningEffort, setReasoningEffort] = useState<ApiReasoningEffort>(
    () =>
      settings.apiReasoningEffort ||
      (localStorage.getItem('paperstudio:apiReasoningEffort') as ApiReasoningEffort) ||
      'medium'
  )
  const [customModelMode, setCustomModelMode] = useState(false)
  const [fetchedModels, setFetchedModels] = useState<Record<string, string[]>>({})
  const [fetchingModels, setFetchingModels] = useState(false)

  const [input, setInput] = useState('')
  const [attachedImage, setAttachedImage] = useState<string | undefined>(undefined)
  const [attachedPdf, setAttachedPdf] = useState<{ fileName: string; pageCount: number; text: string } | null>(null)
  const [attachedNotes, setAttachedNotes] = useState<Array<{ name: string; content: string }>>([])
  const [notePickerOpen, setNotePickerOpen] = useState(false)
  const [paperNotesList, setPaperNotesList] = useState<Array<{ path: string; name: string; stem: string; isPrimary: boolean }>>([])
  const notePickerRef = useRef<HTMLDivElement>(null)
  const [sending, setSending] = useState(false)
  const [generatingNote, setGeneratingNote] = useState(false)
  const listEndRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const draftPage = useRef<number | undefined>(undefined)

  const paperTitle = activePdfMeta?.title || (activePdfPath ? activePdfPath.split(/[\\/]/).pop() : undefined)
  const visibleSessions =
    historyScope === 'paper'
      ? sessions.filter((s) => sessionMatchesPaper(s, activePdfPath, paperTitle))
      : sessions
  const activeSession = sessions.find((s) => s.id === activeSessionId) || null
  const messages = activeSession?.messages || []

  const toggleHistoryScope = (next?: HistoryScope) => {
    const target: HistoryScope = next || (historyScope === 'paper' ? 'all' : 'paper')
    setHistoryScope(target)
    localStorage.setItem(SCOPE_KEY, target)
  }

  const useAgy = settings.generalEngine === 'agy'
  const currentProvider = settings.activeProvider
  const currentModel =
    currentProvider === 'gemini'
      ? settings.geminiModel || 'gemini-2.5-flash'
      : currentProvider === 'openai'
        ? settings.openaiModel || 'gpt-4o-mini'
        : settings.deepseekModel || 'deepseek-chat'

  useEffect(() => {
    if (settings.apiReasoningEffort && settings.apiReasoningEffort !== reasoningEffort) {
      setReasoningEffort(settings.apiReasoningEffort)
    }
  }, [settings.apiReasoningEffort])

  const handleSelectReasoningEffort = (next: ApiReasoningEffort) => {
    setReasoningEffort(next)
    localStorage.setItem('paperstudio:apiReasoningEffort', next)
    updateSettings({ apiReasoningEffort: next }, { silent: true })
  }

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

  const commitSessions = (updater: (prev: ApiSession[]) => ApiSession[]) => {
    setSessions((prev) => {
      const next = updater(prev)
      saveSessions(next)
      return next
    })
  }

  const handleNewChat = () => {
    const newId = `s_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`
    setActiveSessionId(newId)
    setHistoryOpen(false)
    draftPage.current = undefined
    setInput('')
    setAttachedImage(undefined)
    setAttachedPdf(null)
    requestAnimationFrame(() => textareaRef.current?.focus())
  }

  const handleDeleteSession = (id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    commitSessions((prev) => {
      const next = prev.filter((s) => s.id !== id)
      if (id === activeSessionId) {
        const nextVisible =
          historyScope === 'paper'
            ? next.filter((s) => sessionMatchesPaper(s, activePdfPath, paperTitle))
            : next
        setActiveSessionId(nextVisible[0]?.id || `s_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`)
      }
      return next
    })
  }

  const handleChangeModel = async (nextModel: string) => {
    const trimmed = nextModel.trim()
    if (!trimmed) return
    if (currentProvider === 'gemini') await updateSettings({ geminiModel: trimmed }, { silent: true })
    else if (currentProvider === 'openai') await updateSettings({ openaiModel: trimmed }, { silent: true })
    else await updateSettings({ deepseekModel: trimmed }, { silent: true })
  }

  const doSend = async (promptText: string, imgUrl?: string, page?: number) => {
    const trimmed = promptText.trim()
    if (!trimmed || sending) return

    const pdfAttachment = attachedPdf
    const notesAttachment = [...attachedNotes]
    const tags: string[] = []
    if (pdfAttachment) tags.push(`[附件：${pdfAttachment.fileName}]`)
    for (const n of notesAttachment) tags.push(`[导入笔记：${n.name}]`)
    const displayContent = tags.length > 0 ? `${tags.join(' ')}\n\n${trimmed}` : trimmed
    const nowTime = new Date().toLocaleTimeString('zh-CN', { hour12: false })
    const nowStamp = new Date().toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: displayContent,
      imageDataUrl: imgUrl,
      page,
      timestamp: nowTime
    }

    const sid = activeSessionId
    const priorMessages = activeSession?.messages || []
    const updatedHistory = [...priorMessages, userMsg]
    const autoTitle =
      activeSession?.title ||
      trimmed.replace(/\s+/g, ' ').slice(0, 26) + (trimmed.length > 26 ? '…' : '')

    commitSessions((prev) => {
      const exists = prev.some((s) => s.id === sid)
      const existingPaths = Array.from(
        new Set([
          ...(activeSession?.paperPaths || []),
          ...(activeSession?.paperPath ? [activeSession.paperPath] : []),
          ...(activePdfPath ? [activePdfPath] : [])
        ])
      )
      const nextSession: ApiSession = {
        id: sid,
        title: autoTitle,
        paperPath: activeSession?.paperPath || activePdfPath || undefined,
        paperPaths: existingPaths.length > 0 ? existingPaths : undefined,
        paperTitle: activeSession?.paperTitle || paperTitle,
        updatedAt: nowStamp,
        messages: updatedHistory
      }
      return exists ? [nextSession, ...prev.filter((s) => s.id !== sid)] : [nextSession, ...prev]
    })

    draftPage.current = undefined
    setInput('')
    setAttachedImage(undefined)
    setAttachedPdf(null)
    setAttachedNotes([])
    setSending(true)

    try {
      const apiHistory = [...updatedHistory]
      if ((pdfAttachment || notesAttachment.length > 0) && apiHistory.length > 0) {
        const lastIdx = apiHistory.length - 1
        const contextBlocks: string[] = []
        if (pdfAttachment) {
          contextBlocks.push(
            `以下为附带的论文《${pdfAttachment.fileName}》（共 ${pdfAttachment.pageCount} 页）全文内容：\n\n${pdfAttachment.text}`
          )
        }
        for (const n of notesAttachment) {
          contextBlocks.push(`以下为导入的论文笔记《${n.name}》：\n\n${n.content}`)
        }
        apiHistory[lastIdx] = {
          ...apiHistory[lastIdx],
          content: `${contextBlocks.join('\n\n---\n\n')}\n\n---\n用户问题：\n${trimmed}`
        }
      }
      const answer = await window.paperApi.ai.chat(apiHistory, paperTitle, {
        model: currentModel,
        reasoningEffort
      })
      const assistantMsg: ChatMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        content: answer,
        page,
        timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false })
      }
      commitSessions((prev) =>
        prev.map((s) =>
          s.id === sid ? { ...s, updatedAt: nowStamp, messages: [...s.messages, assistantMsg] } : s
        )
      )
    } catch (err) {
      const errMsg: ChatMessage = {
        id: `e_${Date.now()}`,
        role: 'assistant',
        content: `⚠️ 调用 API 失败：${err instanceof Error ? err.message : String(err)}`,
        timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false })
      }
      commitSessions((prev) =>
        prev.map((s) => (s.id === sid ? { ...s, messages: [...s.messages, errMsg] } : s))
      )
    } finally {
      setSending(false)
    }
  }

  useEffect(() => {
    if (!pendingApiAsk) return
    const { prompt, imageDataUrl, attachedPdf: pdfAtt, attachedNote: noteAtt, page, draftOnly } = pendingApiAsk
    consumePendingApiAsk()
    if (draftOnly) {
      setInput((previous) => previous.trim() ? `${previous}\n\n${prompt}` : prompt)
      draftPage.current = page
      requestAnimationFrame(() => textareaRef.current?.focus())
      return
    }
    if (noteAtt) {
      setAttachedNotes((prev) =>
        prev.some((x) => x.name === noteAtt.name) ? prev : [...prev, noteAtt]
      )
      requestAnimationFrame(() => textareaRef.current?.focus())
      return
    }
    if (pdfAtt) {
      setAttachedPdf(pdfAtt)
      requestAnimationFrame(() => textareaRef.current?.focus())
      return
    }
    if (!prompt.trim() && imageDataUrl) {
      setAttachedImage(imageDataUrl)
      requestAnimationFrame(() => textareaRef.current?.focus())
      return
    }
    doSend(prompt, imageDataUrl, page)
  }, [pendingApiAsk])

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages.length, sending])

  const handleGenerateStructuredNote = async () => {
    if (!activePdfPath) {
      showToast('请先打开一篇论文', 'info')
      return
    }
    const excerpts: string[] = []
    annotations.forEach((a) => {
      excerpts.push(`[第 ${a.page} 页批注] ${a.selectedText}${a.comment ? ` (想法: ${a.comment})` : ''}`)
    })
    messages.forEach((m) => {
      if (m.role === 'assistant' && !m.content.startsWith('⚠️')) {
        excerpts.push(`[AI 精读解答]\n${m.content.slice(0, 1400)}`)
      }
    })
    if (excerpts.length === 0) {
      excerpts.push(`用户正在精读论文《${paperTitle}》，请先给出通用结构化精读提纲框架。`)
    }

    setGeneratingNote(true)
    try {
      const md = await window.paperApi.ai.generateStructuredNote(paperTitle || '论文精读', excerpts)
      await appendToCurrentPaperNote(`## AI 自动汇总精读卡片\n\n${md}`)
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setGeneratingNote(false)
    }
  }

  const fetchLiveModels = async (provider: 'deepseek' | 'gemini' | 'openai', notify = false) => {
    setFetchingModels(true)
    try {
      const res = await window.paperApi.ai.listModels(provider)
      if (res.ok && res.models.length > 0) {
        setFetchedModels((prev) => ({ ...prev, [provider]: res.models }))
        if (notify) showToast(`已从 ${provider.toUpperCase()} 获取 ${res.models.length} 个模型`, 'success')
      } else if (notify) {
        showToast(res.error || '未能获取到模型列表', 'error')
      }
    } catch (err) {
      if (notify) showToast(`获取模型失败: ${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setFetchingModels(false)
    }
  }

  useEffect(() => {
    const hasKey =
      (currentProvider === 'deepseek' && Boolean(settings.deepseekApiKey)) ||
      (currentProvider === 'gemini' && Boolean(settings.geminiApiKey)) ||
      (currentProvider === 'openai' && Boolean(settings.openaiApiKey))
    if (!useAgy && hasKey && !fetchedModels[currentProvider]) {
      fetchLiveModels(currentProvider, false)
    }
  }, [useAgy, currentProvider, settings.deepseekApiKey, settings.geminiApiKey, settings.openaiApiKey])

  const modelChoices = Array.from(
    new Set([currentModel, ...(fetchedModels[currentProvider] || []), ...PROVIDER_MODELS[currentProvider]])
  )

  return (
    <div className="h-full flex flex-col bg-obsidian-bg overflow-hidden text-xs">
      {/* Clean Message List (Zero top clutter!) */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-obsidian-muted gap-2 px-4">
            <Sparkles size={26} className="text-obsidian-accent opacity-60" />
            <p className="text-obsidian-text font-medium">学术精读问答</p>
            <p className="leading-relaxed max-w-xs">
              支持 AGY CLI 和 DeepSeek / Gemini / OpenAI 兼容接口，所有模型、思考强度与历史对话控制都在下方输入栏。
            </p>
            <button
              onClick={() => setSettingsOpen(true)}
              className="mt-1 px-2.5 py-1 rounded border border-obsidian-border hover:bg-obsidian-hover text-obsidian-text"
            >
              配置 AI 引擎
            </button>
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
                  <span className="font-semibold text-obsidian-text">
                    {msg.role === 'user' ? '你' : 'AI 助手'}
                    {msg.page ? ` · 第 ${msg.page} 页` : ''}
                  </span>
                  <span className="shrink-0">{msg.timestamp}</span>
                </div>

                {msg.imageDataUrl && (
                  <div className="mb-2 rounded border border-obsidian-border bg-white p-1 max-h-36 overflow-hidden flex justify-center">
                    <img src={msg.imageDataUrl} alt="Attachment" className="max-h-32 object-contain" />
                  </div>
                )}

                <div
                  className="md-preview text-[13px] text-obsidian-text break-words"
                  dangerouslySetInnerHTML={{ __html: renderObsidianMarkdown(msg.content) }}
                />

                {msg.role === 'assistant' && !msg.content.startsWith('⚠️') && (
                  <div className="mt-2 pt-1.5 border-t border-obsidian-border flex items-center gap-1.5">
                    <button
                      onClick={() =>
                        appendToCurrentPaperNote(`### AI 精读问答 (${msg.timestamp})\n\n${msg.content}`)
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

        {sending && (
          <div className="flex items-center gap-2 text-obsidian-muted p-2">
            <Loader2 size={14} className="animate-spin text-obsidian-accent" />
            <span>AI 正在分析论文并推导回答...</span>
          </div>
        )}
        <div ref={listEndRef} />
      </div>

      {/* Unified Bottom Composer Dock (ALL controls live cleanly at the bottom!) */}
      <div className="p-2 border-t border-obsidian-border bg-obsidian-secondary shrink-0">
        <div className="rounded-xl bg-obsidian-bg border border-obsidian-border focus-within:border-obsidian-accent transition p-2 space-y-1.5">
          {(attachedImage || attachedPdf || attachedNotes.length > 0) && (
            <div className="flex flex-wrap items-center gap-2">
              {attachedPdf && (
                <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-obsidian-tertiary border border-obsidian-accent/50 text-[11px] text-obsidian-text max-w-full">
                  <FileText size={12} className="text-rose-400 shrink-0" />
                  <span className="truncate font-medium">{attachedPdf.fileName}</span>
                  <span className="text-obsidian-muted shrink-0">({attachedPdf.pageCount} 页)</span>
                  <button
                    onClick={() => setAttachedPdf(null)}
                    className="p-0.5 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text"
                  >
                    <X size={11} />
                  </button>
                </div>
              )}
              {attachedNotes.map((n) => (
                <div
                  key={n.name}
                  className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-obsidian-tertiary border border-obsidian-accent/50 text-[11px] text-obsidian-text max-w-full"
                >
                  <NotebookPen size={12} className="text-obsidian-accent shrink-0" />
                  <span className="truncate font-medium">{n.name}</span>
                  <button
                    onClick={() => setAttachedNotes((prev) => prev.filter((x) => x.name !== n.name))}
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
                doSend(input, attachedImage, draftPage.current)
              }
            }}
            placeholder="输入问题，Enter 发送 / Shift+Enter 换行..."
            className="w-full bg-transparent text-xs text-obsidian-text outline-none resize-none"
          />

          {/* Bottom Controls Footer */}
          <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-obsidian-border/70">
            <div className="flex flex-wrap items-center gap-1 text-[11px] min-w-0">
              {/* New Chat */}
              <button
                onClick={handleNewChat}
                title="新建对话"
                className="p-1 rounded-md hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-accent"
              >
                <MessageSquarePlus size={14} />
              </button>

              {/* History Popover (opens UPWARD!) */}
              <div ref={historyRef} className="relative flex items-center gap-0.5">
                <button
                  onClick={() => setHistoryOpen((v) => !v)}
                  title={
                    historyScope === 'paper'
                      ? `当前论文历史对话（${visibleSessions.length} 条）`
                      : `所有历史对话（共 ${visibleSessions.length} 条）`
                  }
                  className={`flex items-center gap-1 px-1.5 py-0.5 rounded-md transition ${
                    historyOpen
                      ? 'bg-obsidian-accent/15 text-obsidian-accent'
                      : 'text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-hover'
                  }`}
                >
                  <History size={13} />
                  <span className="font-mono text-[10px]">{visibleSessions.length}</span>
                </button>

                {/* Paper-only / All-history quick scope toggle right next to History */}
                <button
                  type="button"
                  onClick={() => toggleHistoryScope()}
                  title={
                    historyScope === 'paper'
                      ? '历史筛选：仅当前论文（切换论文不中断当前对话，点击切换为所有对话）'
                      : '历史筛选：所有对话记录（点击切换为仅当前论文）'
                  }
                  className={`px-1.5 py-0.5 rounded-md border text-[10px] font-medium transition shrink-0 ${
                    historyScope === 'paper'
                      ? 'bg-obsidian-accent/12 border-obsidian-accent/40 text-obsidian-accent'
                      : 'bg-obsidian-secondary border-obsidian-border text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-hover'
                  }`}
                >
                  {historyScope === 'paper' ? '本篇' : '全部'}
                </button>

                {historyOpen && (
                  <div className="absolute left-0 bottom-full mb-2 w-72 max-h-72 overflow-y-auto rounded-xl bg-obsidian-secondary border border-obsidian-border shadow-2xl p-1.5 z-50 animate-pop-in space-y-0.5">
                    <div className="px-2 py-1 flex items-center justify-between gap-1.5 text-[11px] text-obsidian-muted border-b border-obsidian-border mb-1">
                      <div className="flex items-center gap-1 bg-obsidian-bg p-0.5 rounded-md border border-obsidian-border">
                        <button
                          type="button"
                          onClick={() => toggleHistoryScope('paper')}
                          className={`px-1.5 py-0.5 rounded text-[10px] transition ${
                            historyScope === 'paper'
                              ? 'bg-obsidian-accent text-white font-medium'
                              : 'text-obsidian-muted hover:text-obsidian-text'
                          }`}
                        >
                          仅当前论文
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleHistoryScope('all')}
                          className={`px-1.5 py-0.5 rounded text-[10px] transition ${
                            historyScope === 'all'
                              ? 'bg-obsidian-accent text-white font-medium'
                              : 'text-obsidian-muted hover:text-obsidian-text'
                          }`}
                        >
                          所有对话
                        </button>
                      </div>
                      {visibleSessions.length > 0 && (
                        <button
                          onClick={() => {
                            if (historyScope === 'paper') {
                              commitSessions((prev) =>
                                prev.filter((s) => !sessionMatchesPaper(s, activePdfPath, paperTitle))
                              )
                            } else {
                              commitSessions(() => [])
                            }
                            handleNewChat()
                          }}
                          className="text-rose-400 hover:underline text-[10px] shrink-0"
                        >
                          {historyScope === 'paper' ? '清空本篇' : '清空全部'}
                        </button>
                      )}
                    </div>
                    {visibleSessions.length === 0 ? (
                      <div className="py-4 text-center text-[11px] text-obsidian-muted">
                        {historyScope === 'paper' ? '当前论文暂无历史对话' : '暂无历史对话'}
                      </div>
                    ) : (
                      visibleSessions.map((s) => (
                        <div
                          key={s.id}
                          onClick={() => {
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
                              {historyScope === 'all' && s.paperTitle ? ` · ${s.paperTitle}` : ''}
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

              {/* Import Paper Note into API Chat */}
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
                      导入笔记到 API 对话
                    </div>
                    {paperNotesList.length === 0 ? (
                      <div className="py-3 text-center text-[11px] text-obsidian-muted">
                        当前论文暂无笔记文件
                      </div>
                    ) : (
                      paperNotesList.map((n) => (
                        <button
                          key={n.path}
                          onClick={async () => {
                            const content = await window.paperApi.notes.read(n.path)
                            setAttachedNotes((prev) =>
                              prev.some((x) => x.name === n.name) ? prev : [...prev, { name: n.name, content }]
                            )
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

              {/* Generate Structured Note */}
              <button
                disabled={generatingNote || !activePdfPath}
                onClick={handleGenerateStructuredNote}
                title="汇总批注与问答，一键生成结构化精读笔记"
                className="p-1 rounded-md hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-accent disabled:opacity-35"
              >
                {generatingNote ? <Loader2 size={13} className="animate-spin text-obsidian-accent" /> : <BookMarked size={13} />}
              </button>

              <div className="h-3.5 w-px bg-obsidian-border mx-0.5" />

              {/* Provider Selector */}
              <select
                value={useAgy ? 'agy' : currentProvider}
                onChange={(e) =>
                  updateSettings(
                    e.target.value === 'agy' ? { generalEngine: 'agy' } : { generalEngine: 'api', activeProvider: e.target.value as 'deepseek' | 'gemini' | 'openai' },
                    { silent: true }
                  )
                }
                title="问答与笔记引擎"
                className="px-1 py-0.5 rounded bg-obsidian-secondary border border-obsidian-border text-obsidian-text outline-none text-[10px] font-medium cursor-pointer"
              >
                <option value="agy" className="bg-obsidian-secondary">AGY CLI</option>
                <option value="deepseek" className="bg-obsidian-secondary">DS</option>
                <option value="gemini" className="bg-obsidian-secondary">Gemini</option>
                <option value="openai" className="bg-obsidian-secondary">OpenAI</option>
              </select>

              {useAgy ? <AgySelect compact label="问答" value={settings.agyModel}
                onChange={agyModel => updateSettings({ agyModel }, { silent: true })}/> : <>
              <div
                className="flex items-center gap-1 px-1 py-0.5 rounded bg-obsidian-secondary border border-obsidian-border"
                title="模型选择（自动从 API 接口获取实时列表）"
              >
                <Cpu size={10} className="text-obsidian-accent shrink-0" />
                {customModelMode ? (
                  <input
                    autoFocus
                    defaultValue={currentModel}
                    onBlur={(e) => {
                      setCustomModelMode(false)
                      handleChangeModel(e.target.value)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        setCustomModelMode(false)
                        handleChangeModel(e.currentTarget.value)
                      } else if (e.key === 'Escape') {
                        setCustomModelMode(false)
                      }
                    }}
                    className="w-24 bg-transparent outline-none text-obsidian-text font-mono text-[10px]"
                  />
                ) : (
                  <select
                    value={currentModel}
                    onChange={(e) => {
                      if (e.target.value === '__custom__') setCustomModelMode(true)
                      else handleChangeModel(e.target.value)
                    }}
                    className="bg-obsidian-secondary text-obsidian-text outline-none font-mono text-[10px] max-w-[104px] cursor-pointer"
                  >
                    {modelChoices.map((m) => (
                      <option key={m} value={m} className="bg-obsidian-secondary text-obsidian-text">
                        {m}
                      </option>
                    ))}
                    <option value="__custom__" className="bg-obsidian-secondary text-obsidian-accent">
                      自定义...
                    </option>
                  </select>
                )}
                <button
                  onClick={() => fetchLiveModels(currentProvider, true)}
                  title="实时从 API 拉取可用模型列表"
                  className="p-0.5 rounded hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-accent"
                >
                  <RefreshCw size={9} className={fetchingModels ? 'animate-spin' : ''} />
                </button>
              </div>

              {/* Thinking Intensity Selector */}
              <div
                className="flex items-center gap-0.5 px-1 py-0.5 rounded bg-obsidian-secondary border border-obsidian-border"
                title="思考强度"
              >
                <Brain size={10} className="text-obsidian-accent shrink-0" />
                <select
                  value={reasoningEffort}
                  onChange={(e) => handleSelectReasoningEffort(e.target.value as ApiReasoningEffort)}
                  className="bg-obsidian-secondary text-obsidian-text outline-none text-[10px] cursor-pointer"
                >
                  {EFFORT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value} className="bg-obsidian-secondary text-obsidian-text">
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              </>}
            </div>

            <button
              disabled={sending || !input.trim()}
              onClick={() => doSend(input, attachedImage, draftPage.current)}
              title="发送 (Enter)"
              className="h-7 px-2.5 rounded-lg bg-obsidian-accent hover:bg-obsidian-accentHover text-white font-medium flex items-center justify-center disabled:opacity-40 transition shrink-0"
            >
              <Send size={13} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

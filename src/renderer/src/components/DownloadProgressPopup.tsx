import React, { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Download, Loader2, X } from 'lucide-react'
import type { ResourceDownloadEvent } from '@shared/types'
import { useAppStore } from '../store/useAppStore'

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function formatSpeed(ev: ResourceDownloadEvent): string {
  if (ev.speedText) return ev.speedText
  if (!ev.speedBps || ev.speedBps <= 0) return ''
  if (ev.speedBps < 1024) return `${Math.round(ev.speedBps)} B/s`
  if (ev.speedBps < 1024 * 1024) return `${(ev.speedBps / 1024).toFixed(1)} KB/s`
  return `${(ev.speedBps / (1024 * 1024)).toFixed(2)} MB/s`
}

function formatTransferred(ev: ResourceDownloadEvent): string {
  if (ev.transferredText) return ev.transferredText
  if (ev.downloadedBytes && ev.totalBytes) {
    return `${formatBytes(ev.downloadedBytes)} / ${formatBytes(ev.totalBytes)}`
  }
  if (ev.downloadedBytes) {
    return formatBytes(ev.downloadedBytes)
  }
  return ''
}

export const DownloadProgressPopup: React.FC = () => {
  const translationJobs = useAppStore((s) => s.translationJobs)
  const [ipcTasks, setIpcTasks] = useState<Record<string, ResourceDownloadEvent>>({})
  const [dismissedIds, setDismissedIds] = useState<Record<string, boolean>>({})

  useEffect(() => {
    const timers = new Map<string, ReturnType<typeof setTimeout>>()
    const unsub = window.paperApi.downloads.onProgress((ev) => {
      setDismissedIds((prev) => {
        if (!prev[ev.id]) return prev
        const next = { ...prev }
        delete next[ev.id]
        return next
      })
      setIpcTasks((prev) => ({ ...prev, [ev.id]: ev }))

      const existing = timers.get(ev.id)
      if (existing) clearTimeout(existing)
      if (ev.status !== 'downloading') {
        const t = setTimeout(() => {
          setIpcTasks((prev) => {
            const next = { ...prev }
            delete next[ev.id]
            return next
          })
          timers.delete(ev.id)
        }, ev.status === 'completed' ? 4200 : 6000)
        timers.set(ev.id, t)
      }
    })
    return () => {
      unsub()
      for (const t of timers.values()) clearTimeout(t)
    }
  }, [])

  // Merge active pdf2zh model download telemetry from Sidecar translationJobs
  const combinedItems = useMemo(() => {
    const list: ResourceDownloadEvent[] = Object.values(ipcTasks)
    const pdfJob = translationJobs.pdf
    if (pdfJob && pdfJob.status === 'running' && pdfJob.downloadInfo) {
      const id = `pdf2zh:${pdfJob.jobId}`
      list.unshift({
        id,
        category: 'model',
        title: 'pdf2zh 翻译模型下载',
        resource: pdfJob.downloadInfo.resource || '版面识别模型',
        percent: pdfJob.downloadInfo.percent ?? 15,
        speedText: pdfJob.downloadInfo.speedText,
        transferredText: pdfJob.downloadInfo.transferredText,
        status: 'downloading'
      })
    }
    return list.filter((item) => !dismissedIds[item.id])
  }, [ipcTasks, translationJobs.pdf, dismissedIds])

  if (combinedItems.length === 0) return null

  return (
    <div className="fixed bottom-14 right-[52px] z-[9990] w-[330px] max-w-[calc(100vw-2rem)] space-y-2 pointer-events-auto">
      {combinedItems.map((item) => {
        const speed = formatSpeed(item)
        const xfer = formatTransferred(item)
        const isDone = item.status === 'completed'
        const isErr = item.status === 'error'
        const isCancel = item.status === 'cancelled'
        const pct = Math.max(0, Math.min(100, Math.round(item.percent || 0)))

        return (
          <div
            key={item.id}
            className="rounded-2xl border border-obsidian-border bg-obsidian-secondary/95 glass-surface shadow-2xl p-3 text-xs animate-toast-in space-y-2"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div
                  className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 border ${
                    isDone
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-500'
                      : isErr
                        ? 'bg-rose-500/15 border-rose-500/40 text-rose-500'
                        : 'bg-obsidian-accent/15 border-obsidian-accent/40 text-obsidian-accent'
                  }`}
                >
                  {isDone ? (
                    <CheckCircle2 size={14} />
                  ) : isErr ? (
                    <AlertTriangle size={14} />
                  ) : item.status === 'downloading' ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Download size={14} />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-obsidian-text truncate">{item.title}</div>
                  <div className="text-[11px] text-obsidian-muted truncate" title={item.resource}>
                    {item.resource}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDismissedIds((prev) => ({ ...prev, [item.id]: true }))}
                title="关闭提醒"
                className="p-1 rounded-md hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text shrink-0"
              >
                <X size={13} />
              </button>
            </div>

            {/* Progress bar */}
            <div className="h-1.5 w-full rounded-full bg-obsidian-bg overflow-hidden border border-obsidian-border/60">
              <div
                className={`h-full transition-all duration-200 ${
                  isDone ? 'bg-emerald-500' : isErr ? 'bg-rose-500' : isCancel ? 'bg-obsidian-muted' : 'bg-obsidian-accent'
                }`}
                style={{ width: `${isDone ? 100 : pct}%` }}
              />
            </div>

            {/* Speed & Transferred Stats Row */}
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
              <span className="text-obsidian-muted truncate">
                {isDone
                  ? `下载完成${xfer ? ` · ${xfer}` : ''}`
                  : isErr
                    ? item.error || '下载失败'
                    : isCancel
                      ? '已取消下载'
                      : xfer || '正在连接资源服务器...'}
              </span>
              <span className="shrink-0 flex items-center gap-2">
                {item.status === 'downloading' && speed && (
                  <span className="text-obsidian-accent font-semibold">{speed}</span>
                )}
                <span className="text-obsidian-text font-semibold">{isDone ? '100%' : `${pct}%`}</span>
              </span>
            </div>
          </div>
        )
      })}
    </div>
  )
}

import React, { useEffect, useState } from 'react'
import { CircuitBoard, FolderOpen, X } from 'lucide-react'
import type { CircuitProgress } from '@shared/types'

export function CircuitStatus(): React.ReactElement | null {
  const [job, setJob] = useState<CircuitProgress | null>(null)
  useEffect(() => {
    let active = true
    let received = false
    const off = window.paperApi.circuit.onProgress(event => {
      received = true
      setJob(event)
    })
    void window.paperApi.circuit.status().then(current => {
      if (active && !received && current) setJob(current)
    })
    return () => { active = false; off() }
  }, [])
  if (!job) return null
  return (
    <div role="status" aria-live="polite" className="shrink-0 px-3 py-2 text-[11px] border-t border-obsidian-border bg-obsidian-secondary">
      <div className="flex items-center gap-1.5">
        <CircuitBoard size={15} className="shrink-0 text-obsidian-accent" />
        <span className="font-medium flex-1">第 {job.page} 页 · 电路图</span>
        {job.directory && <button title="打开电路图目录" className="text-obsidian-accent flex gap-1 items-center"
          onClick={() => void window.paperApi.vault.openWithDefault(job.directory!)}>
          <FolderOpen size={13} /> 打开
        </button>}
        {job.state === 'running' ? <><span>{job.percent}%</span>
          <button className="text-obsidian-accent" onClick={() => void window.paperApi.circuit.cancel()}>取消</button></> :
          <button title="关闭" onClick={() => setJob(null)}><X size={13} /></button>}
      </div>
      <p className="text-obsidian-muted truncate mt-1" title={job.paper}>{job.paper}</p>
      <p className="text-obsidian-muted truncate" title={job.model}>{job.model}</p>
      <p className={job.state === 'failed' ? 'text-red-500 break-words mt-1' : 'text-obsidian-muted mt-1'}>{job.label}</p>
      {job.state === 'running' && <div className="h-1 bg-obsidian-hover rounded-full mt-1.5">
        <div className="h-full rounded-full transition-all bg-obsidian-accent" style={{ width: job.percent + '%' }} />
      </div>}
    </div>
  )
}

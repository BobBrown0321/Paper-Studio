import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Copy, ExternalLink, FileText, FolderOpen, Loader2, Quote, RefreshCw, X } from 'lucide-react'
import type { CitationFormat, PaperDetails } from '@shared/types'
import { CITATION_FORMATS, formatPaperCitation } from '@shared/citation'
import { useAppStore } from '../store/useAppStore'
import { extractPaperDetails } from '../utils/paperDetails'

const CITATION_FORMAT_KEY = 'paper-studio-citation-format'

function readSavedCitationFormat(): CitationFormat {
  try {
    const saved = localStorage.getItem(CITATION_FORMAT_KEY)
    if (saved === 'gbt7714' || saved === 'ieee' || saved === 'bibtex' || saved === 'apa') {
      return saved
    }
  } catch {
    // ignore
  }
  return 'gbt7714'
}

function website(value?: string): React.ReactNode {
  if (!value) return undefined
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' || url.protocol === 'http:') {
      return (
        <a href={url.href} target="_blank" rel="noreferrer" className="inline text-obsidian-accent hover:underline">
          {value}<ExternalLink size={12} className="ml-1 inline align-baseline" />
        </a>
      )
    }
  } catch {
    // Display a value even when it is not a web URL.
  }
  return value
}

const TYPES: Record<string, string> = {
  'proceedings-article': '会议论文',
  'journal-article': '期刊论文',
  'posted-content': '预印本',
  'book-chapter': '图书章节',
  'dissertation': '学位论文',
  'report': '报告',
  'book': '图书'
}

export function PaperDetailsDialog({
  vaultPath,
  pdfPath,
  onClose
}: {
  vaultPath: string
  pdfPath: string
  onClose: () => void
}) {
  const fileName = pdfPath.split(/[\\/]/).pop() || pdfPath
  const showToast = useAppStore((s) => s.showToast)
  const [tagInput, setTagInput] = useState<string | null>(null)
  const [indexTags, setIndexTags] = useState<string[]>([])
  const [details, setDetails] = useState<PaperDetails>()
  const [dataPath, setDataPath] = useState<string>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [citationFormat, setCitationFormat] = useState<CitationFormat>(readSavedCitationFormat)
  const [copied, setCopied] = useState(false)
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    }
  }, [])

  const citationText = useMemo(
    () => (details ? formatPaperCitation(details, citationFormat) : ''),
    [details, citationFormat]
  )

  const handleSelectFormat = (fmt: CitationFormat) => {
    setCitationFormat(fmt)
    setCopied(false)
    try {
      localStorage.setItem(CITATION_FORMAT_KEY, fmt)
    } catch {
      // ignore
    }
  }

  const handleCopyCitation = async () => {
    if (!details) return
    try {
      await window.paperApi.paperDetails.copyCitation(details, citationFormat)
      const label = CITATION_FORMATS.find((f) => f.id === citationFormat)?.label || citationFormat
      setCopied(true)
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = setTimeout(() => setCopied(false), 1800)
      showToast(`已复制 ${label} 参考文献引用`, 'success')
    } catch {
      showToast('复制引用失败', 'error')
    }
  }

  useEffect(() => {
    let current = true
    async function load() {
      setLoading(true)
      setError('')
      try {
        const saved = await window.paperApi.paperDetails.load(vaultPath, pdfPath)
        if (current) setIndexTags(saved.indexTags || [])
        if (saved.details && attempt === 0) {
          if (current) {
            setDetails(saved.details)
            setDataPath(saved.dataPath)
          }
          return
        }
        const pdfDetails = await extractPaperDetails(pdfPath)
        if (current) setDetails(pdfDetails)
        const crossref = pdfDetails.doi ? await window.paperApi.paperDetails.lookupDoi(pdfDetails.doi) : null
        const result = { ...pdfDetails, ...crossref }
        if (current) setDetails(result)
        const dataPath = await window.paperApi.paperDetails.save(vaultPath, pdfPath, saved.signature, result)
        if (current) setDataPath(dataPath)
      } catch (error) {
        if (current) setError(error instanceof Error ? error.message : '论文详情提取失败。')
      } finally {
        if (current) setLoading(false)
      }
    }
    void load()
    return () => { current = false }
  }, [attempt, pdfPath, vaultPath])

  const rows: Array<[string, React.ReactNode]> = details ? [
    ['条目类型', details.type && (TYPES[details.type] || details.type)],
    ['作者', details.authors.length > 0 && (
      <ul className="space-y-0.5">{details.authors.map((author, index) => <li key={index}>{author}</li>)}</ul>
    )],
    ['期刊或论文集', details.container],
    ['会议名称', details.conference],
    ['地点', details.location],
    ['出版社', details.publisher],
    ['出版日期', details.date],
    ['卷次', details.volume],
    ['期号', details.issue],
    ['页码', details.pages],
    ['PDF 页数', details.pageCount],
    ['DOI', details.doi && (
      <a href={`https://doi.org/${details.doi}`} target="_blank" rel="noreferrer" className="text-obsidian-accent hover:underline">
        {details.doi}
      </a>
    )],
    ['ISBN', details.isbn?.join(' · ')],
    ['ISSN', details.issn?.join(' · ')],
    ['关键词', details.keywords?.join(' · ')],
    ['语言', details.language],
    ['网址', website(details.url)],
    ['许可', website(details.license)],
    ['信息来源', details.source === 'Crossref' ? 'PDF · Crossref' : 'PDF']
  ] : []

  return createPortal(
    <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="paper-details-title"
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape') { event.stopPropagation(); onClose() }
        }}
        className="animate-modal-in flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-obsidian-border bg-obsidian-bg text-obsidian-text shadow-2xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-obsidian-border bg-obsidian-secondary p-4">
          <div className="min-w-0">
            <div className="mb-2 flex items-center gap-1.5 text-xs text-obsidian-muted"><FileText size={14} /> 论文详情</div>
            <h2 id="paper-details-title" className="break-words text-base font-semibold">{details?.title || fileName}</h2>
          </div>
          <button type="button" autoFocus onClick={onClose} aria-label="关闭详情" className="rounded-md p-1.5 text-obsidian-muted hover:bg-obsidian-hover">
            <X size={17} />
          </button>
        </header>
        <div className="min-h-0 overflow-y-auto px-4 py-2">
          <div className="flex flex-wrap items-center gap-1.5 py-2 text-xs">
            <span className="text-obsidian-muted">索引关键词</span>
            {indexTags.map(tag => <span key={tag} className="px-2 py-1 rounded-md bg-obsidian-accent/10 text-obsidian-accent">{tag}</span>)}
            {indexTags.length < 3 && <span className="text-amber-500">材料不足，待补充</span>}
            <button className="text-obsidian-accent" onClick={() => setTagInput(indexTags.join('，'))}>编辑</button>
          </div>
          {tagInput !== null && <div className="flex items-center gap-2 pb-2 text-xs">
            <input className="flex-1 bg-obsidian-secondary rounded border border-obsidian-border p-2"
              value={tagInput} onChange={e => setTagInput(e.target.value)}
              placeholder="3～5 个关键词，用逗号分开，清空可恢复自动提取" />
            <button className="text-obsidian-accent" onClick={async () => {
              try {
                setIndexTags(await window.paperApi.paperDetails.keywords(vaultPath, pdfPath, tagInput))
                setTagInput(null)
                showToast(tagInput.trim() ? '关键词已保存' : '已恢复自动提取，索引更新后重新打开查看', 'success')
              } catch (error) { showToast(String(error), 'error') }
            }}>保存</button>
            <button onClick={() => setTagInput(null)}>取消</button>
          </div>}
          {loading && (
            <p role="status" className="flex items-center gap-1.5 py-2 text-xs text-obsidian-muted">
              <Loader2 size={13} className="animate-spin" />
              {details ? '正在补充书目信息…' : '正在提取论文信息…'}
            </p>
          )}
          {error && <p role="status" className="py-2 text-xs text-rose-500">{error}</p>}
          {details && (
            <section className="my-2.5 rounded-xl border border-obsidian-border bg-obsidian-secondary/75 p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-obsidian-text">
                  <Quote size={13} className="text-obsidian-accent" />
                  <span>参考文献引用</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="flex items-center rounded-lg border border-obsidian-border bg-obsidian-bg p-0.5">
                    {CITATION_FORMATS.map((fmt) => (
                      <button
                        key={fmt.id}
                        type="button"
                        title={fmt.shortDesc}
                        onClick={() => handleSelectFormat(fmt.id)}
                        className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
                          citationFormat === fmt.id
                            ? 'bg-obsidian-accent text-white shadow-sm'
                            : 'text-obsidian-muted hover:bg-obsidian-hover hover:text-obsidian-text'
                        }`}
                      >
                        {fmt.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyCitation()}
                    className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      copied
                        ? 'bg-emerald-600 text-white'
                        : 'bg-obsidian-accent text-white hover:bg-obsidian-accentHover'
                    }`}
                  >
                    {copied ? <Check size={12} /> : <Copy size={12} />}
                    <span>{copied ? '已复制' : '一键复制'}</span>
                  </button>
                </div>
              </div>
              <pre
                className={`max-h-36 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-obsidian-border/80 bg-obsidian-bg/90 px-2.5 py-2 text-xs leading-relaxed text-obsidian-text select-text ${
                  citationFormat === 'bibtex' ? 'font-mono text-[11px]' : 'font-sans'
                }`}
              >
                {citationText}
              </pre>
            </section>
          )}
          <dl className="divide-y divide-obsidian-border/70">
            {rows.filter(([, value]) => Boolean(value)).map(([label, value]) => (
              <div key={label} className="grid grid-cols-[6.75rem_minmax(0,1fr)] gap-3 py-2 text-sm">
                <dt className="text-obsidian-muted">{label}</dt>
                <dd className="break-words">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
        <footer className="flex flex-wrap justify-end gap-2 border-t border-obsidian-border bg-obsidian-secondary px-4 py-3">
          {dataPath && (
            <button
              type="button"
              onClick={() => void window.paperApi.vault.openInExplorer(dataPath)}
              className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-obsidian-text hover:bg-obsidian-hover"
            >
              <FolderOpen size={14} /> 查看数据文件
            </button>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => setAttempt((previous) => previous + 1)}
            className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-obsidian-text hover:bg-obsidian-hover disabled:opacity-50"
          >
            <RefreshCw size={13} /> 重新提取
          </button>
        </footer>
      </div>
    </div>,
    document.body
  )
}

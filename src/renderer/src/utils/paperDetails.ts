import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { PaperDetails } from '@shared/types'

GlobalWorkerOptions.workerSrc = pdfWorkerUrl

interface PageLine {
  text: string
  size: number
  y: number
  endsLine: boolean
}

function clean(value: unknown): string | undefined {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() || undefined : undefined
}

function findDoi(value: string): string | undefined {
  const doi = value.match(/10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i)?.[0]?.replace(/[.,;]+$/, '')
  return doi?.endsWith(')') && !doi.includes('(') ? doi.slice(0, -1) : doi
}

function inferTitleAndAuthors(lines: PageLine[]) {
  const abstract = lines.findIndex(({ text }) => /^abstract\b/i.test(text.trim()))
  const front = lines.slice(0, Math.min(18, abstract >= 0 ? abstract : lines.length))
  const probableTitle = front.filter(({ text }) =>
    text.trim().length > 10 && !/^(?:IEEE\b|\d{4}\s+IEEE|copyright\b|www\.)/i.test(text.trim())
  )
  const largest = Math.max(0, ...probableTitle.map(({ size }) => size))
  const start = front.findIndex((line) => line.size === largest && probableTitle.includes(line))
  if (start < 0) return { title: undefined, authors: [] }
  let end = start + 1
  while (end < front.length && end - start < 4 &&
      front[end].size >= largest * 0.92 && Math.abs(front[end - 1].y - front[end].y) < largest * 2.5) end++
  const title = clean(front.slice(start, end).map(({ text }) => text).join(' '))
  const authorLine = clean(front[end]?.text)
  const authors = authorLine && /,| and /i.test(authorLine) &&
    !/university|institute|laboratory|affiliation|@|\d{4}|department|corporation/i.test(authorLine)
    ? authorLine.split(/,|\s+and\s+/i).map((name) => name.trim())
        .filter((name) => /^[\p{L}.’'-]+(?:\s+[\p{L}.’'-]+){1,5}$/u.test(name))
    : []
  return { title, authors }
}

export async function extractPaperDetails(pdfPath: string): Promise<PaperDetails> {
  const data = await window.paperApi.vault.readPdfBytes(pdfPath)
  const loading = getDocument({ data: new Uint8Array(data) })
  try {
    const pdf = await loading.promise
    const [metadata, content] = await Promise.all([
      pdf.getMetadata().catch(() => null),
      pdf.getPage(1).then((page) => page.getTextContent()).catch(() => null)
    ])
    const lines: PageLine[] = []
    for (const item of content?.items ?? []) {
      if (!('str' in item) || !item.str.trim()) continue
      const size = Math.abs(item.transform[3])
      const y = item.transform[5]
      const last = lines.at(-1)
      if (last && !last.endsLine && Math.abs(last.y - y) < 2) {
        last.text += ` ${item.str}`
        last.endsLine = item.hasEOL
      } else {
        lines.push({ text: item.str, size, y, endsLine: item.hasEOL })
      }
    }
    const text = lines.map((line) => line.text).join('\n')
    const inferred = inferTitleAndAuthors(lines)
    const embedded = metadata?.metadata
    const info = metadata?.info as Record<string, unknown> | undefined
    const fileName = pdfPath.split(/[\\/]/).pop() || pdfPath
    const authorNames = embedded?.get('dc:creator') ?? info?.Author
    const authors = Array.isArray(authorNames)
      ? authorNames.map(clean).filter((name): name is string => Boolean(name))
      : clean(authorNames)?.split(/\s*;\s*|\s+and\s+/i).filter(Boolean)
    const doi = findDoi(
      [embedded?.get('prism:doi'), embedded?.get('dc:identifier'), info?.Subject, info?.Keywords]
        .filter((value): value is string => typeof value === 'string').join(' ')
    ) ?? findDoi(text.match(/(?:digital object identifier|\bdoi\s*:|doi\.org\/)\s*10\.[^\s]+/i)?.[0] || '')
    const keywords = clean(info?.Keywords) ??
      clean(text.match(/^(?:index terms|keywords)\s*[—–:-]\s*([^\n]+)/im)?.[1])

    return {
      title: clean(embedded?.get('dc:title')) ?? clean(info?.Title) ??
        inferred.title ?? fileName.replace(/\.pdf$/i, '').replaceAll('_', ' '),
      authors: authors?.length ? authors : inferred.authors,
      doi,
      container: clean(embedded?.get('prism:publicationname')),
      publisher: clean(embedded?.get('dc:publisher')),
      date: clean(embedded?.get('prism:publicationdate')),
      language: clean(embedded?.get('dc:language')),
      volume: clean(embedded?.get('prism:volume')),
      issue: clean(embedded?.get('prism:number')),
      pageCount: pdf.numPages,
      keywords: keywords?.split(/[,;，；]\s*/).filter(Boolean),
      url: doi ? `https://doi.org/${doi}` : clean(embedded?.get('prism:url')),
      source: 'PDF'
    }
  } finally {
    await loading.destroy()
  }
}

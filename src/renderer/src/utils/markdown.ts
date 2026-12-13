import { marked, Marked } from 'marked'
import katex from 'katex'

marked.setOptions({
  breaks: true,
  gfm: true
})

// Match the live editor's horizontal rule without changing chat or translation Markdown.
const noteMarkdown = new Marked({
  breaks: true,
  gfm: true,
  tokenizer: {
    lheading(src) {
      const match = this.rules.block.lheading.exec(src)
      if (match && /^-{3,}$/.test(match[2])) return undefined
      return false
    }
  }
})

// Top-level blocks are scroll anchors. Count original lines even when a multi-line
// formula was collapsed into a single placeholder for Markdown parsing.
function renderNoteBlocks(src: string, firstLine: number, mathLines: number[]): string {
  let line = firstLine
  const count = (text: string) => {
    let lines = text.match(/\n/g)?.length || 0
    for (const m of text.matchAll(/MathTokenPS(\d+)End/g)) lines += mathLines[Number(m[1])] || 0
    return lines
  }
  return noteMarkdown.lexer(src).map(token => {
    const start = line
    line += count(token.raw)
    const length = 1 + count(token.raw.trimEnd())
    const html = noteMarkdown.parser([token])
    return html.replace(/^<([a-z][\w-]*)\b/i, '<$1 data-note-line="' + start + '" data-note-count="' + length + '"')
  }).join('')
}

const SAFE_HTML_TAGS = new Set([
  'a', 'abbr', 'b', 'blockquote', 'br', 'code', 'dd', 'del', 'details', 'div', 'dl', 'dt',
  'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'ins', 'kbd', 'li', 'mark',
  'ol', 'p', 'pre', 'q', 's', 'samp', 'small', 'span', 'strong', 'sub', 'summary', 'sup',
  'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul',
  // KaTeX MathML / SVG subset
  'math', 'semantics', 'mrow', 'mi', 'mn', 'mo', 'ms', 'mspace', 'mtext', 'msqrt', 'mroot',
  'mfrac', 'msup', 'msub', 'msubsup', 'munder', 'mover', 'munderover', 'mtable', 'mtr', 'mtd',
  'annotation', 'svg', 'path', 'line', 'rect', 'g'
])

const DROP_SUBTREE_TAGS = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'applet', 'form', 'input', 'button',
  'textarea', 'select', 'option', 'link', 'meta', 'base', 'noscript', 'template', 'foreignobject'
])

const SAFE_ATTRS = new Set([
  'class', 'id', 'title', 'alt', 'colspan', 'rowspan', 'align', 'aria-hidden', 'role',
  'data-pdf-page', 'data-md-sec', 'data-note-line', 'data-note-count', 'encoding', 'xmlns', 'mathvariant', 'stretchy', 'fence',
  'separator', 'accent', 'lspace', 'rspace', 'columnalign', 'rowspacing', 'columnspacing',
  'width', 'height', 'viewbox', 'preserveaspectratio', 'd', 'x1', 'y1', 'x2', 'y2', 'fill', 'stroke'
])

const SAFE_STYLE_PROPS = new Set([
  'color', 'background-color', 'font-size', 'font-weight', 'font-style', 'text-align',
  'vertical-align', 'margin', 'margin-top', 'margin-bottom', 'margin-left', 'margin-right',
  'padding', 'padding-top', 'padding-bottom', 'padding-left', 'padding-right',
  'width', 'min-width', 'max-width', 'height', 'min-height', 'top', 'bottom', 'left', 'right',
  'border-bottom-width', 'border-top-width', 'border-color', 'border-right-width', 'border-left-width',
  'display', 'position', 'transform'
])

function isSafeUrl(urlRaw: string, allowDataImage = false): boolean {
  const cleaned = urlRaw.replace(/[\u0000-\u0020]+/g, '').trim()
  if (!cleaned) return true
  if (cleaned.startsWith('#') || cleaned.startsWith('/') || cleaned.startsWith('./') || cleaned.startsWith('../')) {
    return true
  }
  const lower = cleaned.toLowerCase()
  if (lower.startsWith('https://') || lower.startsWith('http://') || lower.startsWith('mailto:') || lower.startsWith('paper://')) {
    return true
  }
  if (allowDataImage && (lower.startsWith('vault-asset://') || /^data:image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,/i.test(cleaned))) {
    return true
  }
  return false
}

export function resolveVaultImageSrc(rawSrc: string): string {
  const cleaned = rawSrc.trim()
  if (!cleaned) return ''
  const lower = cleaned.toLowerCase()
  if (
    lower.startsWith('https://') ||
    lower.startsWith('http://') ||
    lower.startsWith('data:image/') ||
    lower.startsWith('vault-asset://')
  ) {
    return cleaned
  }
  const normalized = cleaned.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
  const encoded = normalized
    .split('/')
    .map((seg) => encodeURIComponent(decodeURIComponentSafe(seg)))
    .join('/')
  return `vault-asset://vault/${encoded}`
}

// Both ![[file|320]] and ![caption|320](file) keep their width in the note.
export function imageCaption(raw: string): { label: string; width?: number } {
  const match = /(?:^|\|)(\d{1,4})(?:x\d+)?$/.exec(raw)
  return match
    ? { label: raw.slice(0, match.index), width: Math.max(24, Math.min(4096, Number(match[1]))) }
    : { label: raw }
}

function imageHtml(src: string, raw: string): string {
  const { label, width } = imageCaption(raw)
  const size = width ? ` width="${width}"` : ''
  return `<img src="${escapeHtmlAttr(resolveVaultImageSrc(src))}" alt="${escapeHtmlAttr(label)}"${size} class="note-embed-img" />`
}

function decodeURIComponentSafe(seg: string): string {
  try {
    return decodeURIComponent(seg)
  } catch {
    return seg
  }
}

function sanitizeStyleAttr(rawStyle: string): string {
  const kept: string[] = []
  for (const decl of rawStyle.split(';')) {
    const idx = decl.indexOf(':')
    if (idx <= 0) continue
    const prop = decl.slice(0, idx).trim().toLowerCase()
    const val = decl.slice(idx + 1).trim()
    if (!SAFE_STYLE_PROPS.has(prop)) continue
    if (/(?:expression|url\s*\(|javascript:|behavior|@import)/i.test(val)) continue
    kept.push(`${prop}:${val}`)
  }
  return kept.join(';')
}

/**
 * Strict DOM allowlist HTML sanitizer to block XSS from untrusted Markdown notes, translations, or LLM replies
 * while preserving KaTeX math rendering and internal paper:// / data-pdf-page jump anchors.
 */
export function sanitizeRenderedHtml(dirtyHtml: string): string {
  if (typeof DOMParser === 'undefined') {
    return dirtyHtml.replace(/<script[\s\S]*?<\/script>/gi, '')
  }
  const doc = new DOMParser().parseFromString(dirtyHtml, 'text/html')

  const cleanNode = (node: Node): void => {
    const children = Array.from(node.childNodes)
    for (const child of children) {
      if (child.nodeType === Node.COMMENT_NODE) {
        node.removeChild(child)
        continue
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue
      const el = child as Element
      const tag = el.tagName.toLowerCase()
      if (DROP_SUBTREE_TAGS.has(tag)) {
        node.removeChild(el)
        continue
      }
      if (!SAFE_HTML_TAGS.has(tag)) {
        // Unwrap disallowed tag while sanitizing its text/children
        cleanNode(el)
        while (el.firstChild) node.insertBefore(el.firstChild, el)
        node.removeChild(el)
        continue
      }
      // Filter attributes strictly
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase()
        const val = attr.value
        if (name.startsWith('on')) {
          el.removeAttribute(attr.name)
          continue
        }
        if (name === 'href') {
          if (!isSafeUrl(val, false)) {
            el.removeAttribute(attr.name)
          } else if (/^https?:\/\//i.test(val.trim())) {
            el.setAttribute('rel', 'noopener noreferrer')
            el.setAttribute('target', '_blank')
          }
          continue
        }
        if (name === 'src') {
          if (!isSafeUrl(val, true)) el.removeAttribute(attr.name)
          continue
        }
        if (name === 'style') {
          const safeStyle = sanitizeStyleAttr(val)
          if (safeStyle) el.setAttribute('style', safeStyle)
          else el.removeAttribute(attr.name)
          continue
        }
        if (!SAFE_ATTRS.has(name)) {
          el.removeAttribute(attr.name)
        }
      }
      cleanNode(el)
    }
  }

  cleanNode(doc.body)
  return doc.body.innerHTML
}

function escapeHtmlAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Renders Obsidian-compatible Markdown including:
 * - Block math $$...$$ and inline math $...$ via KaTeX
 * - Clickable PDF page anchors: [[something.pdf#page=5]] or [p.5](paper://page/5)
 * - Obsidian [[wikilinks]]
 * - Strict XSS HTML sanitization
 */
export function renderObsidianMarkdown(rawMarkdown: string, note = false): string {
  // Strip YAML frontmatter for clean preview
  let src = rawMarkdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')

  const firstLine = 1 + (rawMarkdown.slice(0, rawMarkdown.length - src.length).match(/\n/g)?.length || 0)
  const mathLines: number[] = []
  const mathPlaceholders: string[] = []
  const stashMath = (html: string, extraLines = 0): string => {
    mathLines.push(extraLines)
    const idx = mathPlaceholders.length
    mathPlaceholders.push(html)
    return `MathTokenPS${idx}End`
  }

  // Block math $$...$$
  src = src.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr: string) => {
    try {
      return stashMath(
        `<div class="my-2 overflow-x-auto">${katex.renderToString(expr.trim(), {
          displayMode: true,
          throwOnError: false
        })}</div>`, expr.match(/\n/g)?.length || 0
      )
    } catch {
      return `$$${expr}$$`
    }
  })

  // Inline math $...$ (avoid matching currency like $100)
  src = src.replace(/(?<!\$)\$(?!\s)([^\n$]+?)(?<!\s)\$(?!\$)/g, (_m, expr: string) => {
    try {
      return stashMath(
        katex.renderToString(expr.trim(), {
          displayMode: false,
          throwOnError: false
        })
      )
    } catch {
      return `$${expr}$`
    }
  })

  // Convert Obsidian image embeds ![[image.png]] or ![[path/image.png|alt]] into real <img> tags
  src = src.replace(
    /!\[\[([^\]|]+\.(?:png|jpe?g|gif|webp|bmp|avif))(?:\|([^\]]*))?\]\]/gi,
    (_m, fileRef: string, alt?: string) => {
      return imageHtml(fileRef, (alt || '').trim())
    }
  )

  // Convert standard Markdown images ![alt](relative-path) into vault-asset:// URLs so local vault screenshots render cleanly
  src = src.replace(/!\[([^\]]*)\]\(([^)\n]+)\)/g, (_m, alt: string, rawPath: string) => {
    return imageHtml(rawPath, alt.trim())
  })

  // Convert [[file.pdf#page=N]] into clickable PDF jump anchors
  src = src.replace(/\[\[([^\]#]+\.pdf)#page=(\d+)\]\]/gi, (_m, fname: string, p: string) => {
    return `<a href="#" class="pdf-anchor-link" data-pdf-page="${escapeHtmlAttr(p)}">📄 ${escapeHtmlAttr(fname)} · 第 ${escapeHtmlAttr(p)} 页</a>`
  })

  // Convert [label](paper://page/N) into clickable PDF jump anchors
  src = src.replace(/\[([^\]]+)\]\(paper:\/\/page\/(\d+)\)/g, (_m, label: string, p: string) => {
    return `<a href="#" class="pdf-anchor-link" data-pdf-page="${escapeHtmlAttr(p)}">${escapeHtmlAttr(label)}</a>`
  })

  // Convert Obsidian ==highlight== into <mark>
  src = src.replace(/==(?=\S)([^=\n]+?)(?<=\S)==/g, '<mark>$1</mark>')

  // Convert Obsidian [[wikilinks]] into styled pills
  src = src.replace(/\[\[([^\]]+)\]\]/g, (_m, target: string) => {
    return `<span class="wikilink-pill">[[${escapeHtmlAttr(target)}]]</span>`
  })

  let html = note ? renderNoteBlocks(src, firstLine, mathLines) : marked.parse(src, { async: false }) as string

  // Replace GFM disabled checkbox inputs with XSS-safe styled span indicators before sanitization
  html = html.replace(
    /<input\s+[^>]*type="checkbox"[^>]*checked[^>]*>/gi,
    '<span class="md-task-box checked" aria-hidden="true">✓</span>'
  )
  html = html.replace(
    /<input\s+[^>]*type="checkbox"[^>]*>/gi,
    '<span class="md-task-box" aria-hidden="true"></span>'
  )

  // Restore rendered KaTeX tokens
  mathPlaceholders.forEach((rendered, idx) => {
    html = html.replace(`MathTokenPS${idx}End`, () => rendered)
  })

  return sanitizeRenderedHtml(html)
}

export interface MdTocHeading {
  id: string
  level: number
  text: string
  excerpt: string
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
}

/**
 * Renders Markdown with KaTeX and injects sequential id="md-sec-N" anchors on H1/H2/H3,
 * plus extracts each section's clean plain-text excerpt for the Codex-style floating hover card.
 */
export function renderMarkdownWithToc(rawMarkdown: string, note = false): { html: string; headings: MdTocHeading[] } {
  const baseHtml = renderObsidianMarkdown(rawMarkdown, note)
  const headings: MdTocHeading[] = []
  let idx = 0

  const html = baseHtml.replace(/<h([1-3])([^>]*)>([\s\S]*?)<\/h\1>/gi, (_m, lvl: string, attrs: string, inner: string) => {
    const id = `md-sec-${idx++}`
    const plain = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim()
    if (plain) {
      headings.push({ id, level: Number(lvl), text: plain, excerpt: '' })
    }
    return `<h${lvl}${attrs} id="${id}" data-md-sec="${id}">${inner}</h${lvl}>`
  })

  // Extract a concise 2-3 line plain-text excerpt immediately following each heading
  for (let i = 0; i < headings.length; i++) {
    const startMarker = `data-md-sec="${headings[i].id}"`
    const startPos = html.indexOf(startMarker)
    if (startPos < 0) continue
    const closeHeading = html.indexOf('</h', startPos)
    if (closeHeading < 0) continue
    const afterHeading = html.indexOf('>', closeHeading)
    if (afterHeading < 0) continue

    const nextMarker = i + 1 < headings.length ? `data-md-sec="${headings[i + 1].id}"` : ''
    const endPos = nextMarker ? html.indexOf(nextMarker, afterHeading) : html.length
    const slice = html.slice(afterHeading + 1, endPos > afterHeading ? endPos : html.length)
    // Strip KaTeX mathml duplicates & HTML tags for clean readable preview
    const cleaned = decodeHtmlEntities(
      slice
        .replace(/<annotation[\s\S]*?<\/annotation>/gi, '')
        .replace(/<math[\s\S]*?<\/math>/gi, '')
        .replace(/<[^>]+>/g, ' ')
    )
      .replace(/\s+/g, ' ')
      .trim()
    headings[i].excerpt = cleaned.slice(0, 150) + (cleaned.length > 150 ? '…' : '')
  }

  return { html, headings }
}

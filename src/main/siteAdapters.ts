import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import { SiteAdapterConfig, WebAiTarget } from '@shared/types'

export const DEFAULT_SITE_ADAPTERS: Record<WebAiTarget, SiteAdapterConfig> = {
  gemini: {
    id: 'gemini',
    name: 'Gemini Web',
    url: 'https://gemini.google.com/app',
    inputSelectors: [
      'rich-textarea .ql-editor[contenteditable="true"]',
      'div.ql-editor[contenteditable="true"]',
      'div[contenteditable="true"][role="textbox"]',
      'textarea'
    ],
    sendButtonSelectors: [
      'button.send-button',
      'button[aria-label*="Send"]',
      'button[aria-label*="发送"]',
      'button[data-test-id="send-button"]'
    ],
    responseSelectors: [
      'model-response .markdown',
      'message-content .markdown',
      '.model-response-text',
      'model-response'
    ]
  },
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek Web',
    url: 'https://chat.deepseek.com/',
    inputSelectors: [
      'textarea#chat-input',
      'textarea[placeholder*="DeepSeek"]',
      'textarea[placeholder*="发消息"]',
      'textarea[placeholder*="Message"]',
      'textarea',
      'div[contenteditable="true"]'
    ],
    sendButtonSelectors: [
      'div[role="button"][aria-disabled="false"]:has(svg)',
      'button[aria-label*="Send"]',
      'button[aria-label*="发送"]',
      'button[type="submit"]'
    ],
    responseSelectors: [
      '.ds-markdown',
      '.ds-markdown--block',
      '[class*="markdown"]',
      'article'
    ]
  },
  claude: {
    id: 'claude',
    name: 'Claude Web',
    url: 'https://claude.ai/new',
    inputSelectors: [
      'div.ProseMirror[contenteditable="true"]',
      'div[contenteditable="true"][aria-label*="Claude"]',
      'div[contenteditable="true"][role="textbox"]',
      'fieldset div[contenteditable="true"]',
      'textarea'
    ],
    sendButtonSelectors: [
      'button[aria-label*="Send Message"]',
      'button[aria-label*="Send message"]',
      'button[aria-label*="发送"]',
      'button[type="submit"]'
    ],
    responseSelectors: [
      '.font-claude-response',
      '.font-claude-message',
      '[data-is-streaming] .grid-cols-1',
      '[class*="claude-message"]',
      '.prose'
    ]
  },
  chatgpt: {
    id: 'chatgpt',
    name: 'ChatGPT Web',
    url: 'https://chatgpt.com/',
    inputSelectors: [
      '#prompt-textarea',
      'div#prompt-textarea[contenteditable="true"]',
      'textarea[data-id="root"]',
      'div[contenteditable="true"][role="textbox"]',
      'textarea'
    ],
    sendButtonSelectors: [
      'button[data-testid="send-button"]',
      'button[aria-label*="Send prompt"]',
      'button[aria-label*="发送"]',
      'button[type="submit"]'
    ],
    responseSelectors: [
      '[data-message-author-role="assistant"] .markdown',
      'article[data-turn="assistant"] .markdown',
      '[data-message-author-role="assistant"]',
      '.markdown.prose'
    ]
  }
}

function adapterConfigPath(): string {
  return path.join(app.getPath('userData'), 'site-adapters.json')
}

export function loadSiteAdapters(): Record<WebAiTarget, SiteAdapterConfig> {
  try {
    const p = adapterConfigPath()
    if (fs.existsSync(p)) {
      const saved = JSON.parse(fs.readFileSync(p, 'utf-8'))
      return {
        gemini: { ...DEFAULT_SITE_ADAPTERS.gemini, ...(saved.gemini || {}) },
        deepseek: { ...DEFAULT_SITE_ADAPTERS.deepseek, ...(saved.deepseek || {}) },
        claude: { ...DEFAULT_SITE_ADAPTERS.claude, ...(saved.claude || {}) },
        chatgpt: { ...DEFAULT_SITE_ADAPTERS.chatgpt, ...(saved.chatgpt || {}) }
      }
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_SITE_ADAPTERS }
}

export function buildInjectPromptScript(
  adapter: SiteAdapterConfig,
  prompt: string,
  imageBase64?: string,
  autoSend = false
): string {
  const payload = JSON.stringify({
    inputSelectors: adapter.inputSelectors,
    sendButtonSelectors: adapter.sendButtonSelectors,
    prompt,
    imageBase64: imageBase64 || null,
    autoSend
  })

  return `(async () => {
    const cfg = ${payload};
    function findFirst(selectors) {
      for (const sel of selectors) {
        try {
          const el = document.querySelector(sel);
          if (el && el.offsetParent !== null) return el;
        } catch {}
      }
      for (const sel of selectors) {
        try {
          const el = document.querySelector(sel);
          if (el) return el;
        } catch {}
      }
      return null;
    }

    const inputEl = findFirst(cfg.inputSelectors);
    if (!inputEl) {
      return { ok: false, reason: '未找到网页输入框（请确认已登录并打开对话界面，内容已同步复制到剪贴板可直接 Ctrl+V）' };
    }

    inputEl.focus();

    // 1. Attach image via synthetic Paste event if provided (no duplicate file-input dispatch unless paste ignored)
    let imageAttached = false;
    if (cfg.imageBase64) {
      try {
        const resp = await fetch(cfg.imageBase64);
        const blob = await resp.blob();
        const file = new File([blob], 'paper_region.png', { type: 'image/png' });
        const dt = new DataTransfer();
        dt.items.add(file);
        const pasteEvt = new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: dt
        });
        const notPrevented = inputEl.dispatchEvent(pasteEvt);
        if (notPrevented) {
          const fileInput = document.querySelector('input[type="file"]');
          if (fileInput) {
            const dt2 = new DataTransfer();
            dt2.items.add(file);
            fileInput.files = dt2.files;
            fileInput.dispatchEvent(new Event('change', { bubbles: true }));
          }
        }
        imageAttached = true;
      } catch (e) {
        console.warn('Image paste injection error:', e);
      }
    }

    // 2. Insert prompt text ONLY if non-empty (when user sends pure image, leave input clean for user to type!)
    if (cfg.prompt && cfg.prompt.length > 0) {
      if (inputEl.tagName === 'TEXTAREA' || inputEl.tagName === 'INPUT') {
        const proto = inputEl.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) {
          setter.call(inputEl, cfg.prompt);
        } else {
          inputEl.value = cfg.prompt;
        }
        inputEl.dispatchEvent(new Event('input', { bubbles: true }));
        inputEl.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        // Contenteditable (e.g. Gemini Quill editor)
        try {
          document.execCommand('selectAll', false);
          document.execCommand('insertText', false, cfg.prompt);
        } catch {
          inputEl.innerText = cfg.prompt;
        }
        inputEl.dispatchEvent(new InputEvent('input', { bubbles: true, data: cfg.prompt, inputType: 'insertText' }));
      }
    }

    // 3. Optional auto-send (never auto-send when prompt is empty!)
    let sent = false;
    if (cfg.autoSend && cfg.prompt && cfg.prompt.trim().length > 0) {
      await new Promise(r => setTimeout(r, cfg.imageBase64 ? 650 : 200));
      const btn = findFirst(cfg.sendButtonSelectors);
      if (btn && !btn.disabled) {
        btn.click();
        sent = true;
      } else {
        inputEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
        sent = true;
      }
    }

    return { ok: true, imageAttached, sent };
  })();`
}

export function buildAttachFileScript(
  adapter: SiteAdapterConfig,
  fileName: string,
  mimeType: string,
  fileBase64: string
): string {
  const payload = JSON.stringify({
    inputSelectors: adapter.inputSelectors,
    fileName,
    mimeType,
    fileBase64
  })

  return `(async () => {
    const cfg = ${payload};
    function findFirst(selectors) {
      for (const sel of selectors) {
        try {
          const el = document.querySelector(sel);
          if (el && el.offsetParent !== null) return el;
        } catch {}
      }
      for (const sel of selectors) {
        try {
          const el = document.querySelector(sel);
          if (el) return el;
        } catch {}
      }
      return null;
    }

    // Decode base64 into a genuine File object
    const binary = atob(cfg.fileBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const file = new File([bytes], cfg.fileName, { type: cfg.mimeType, lastModified: Date.now() });

    // Strategy 1: Native <input type="file"> (DeepSeek Web and standard upload bars)
    const fileInputs = Array.from(document.querySelectorAll('input[type="file"]'));
    const pdfInput = fileInputs.find((inp) => {
      const acc = (inp.getAttribute('accept') || '').toLowerCase();
      return !acc || acc.includes('pdf') || acc.includes('*') || acc.includes('application');
    }) || fileInputs[0];

    let method = '';
    if (pdfInput) {
      try {
        const dt = new DataTransfer();
        dt.items.add(file);
        pdfInput.files = dt.files;
        pdfInput.dispatchEvent(new Event('input', { bubbles: true }));
        pdfInput.dispatchEvent(new Event('change', { bubbles: true }));
        method = 'file-input';
      } catch (e) {
        console.warn('file-input attach failed:', e);
      }
    }

    const inputEl = findFirst(cfg.inputSelectors);
    if (inputEl) inputEl.focus();

    // Strategy 2: Synthetic Drag-and-Drop onto composer / document (Gemini Web & SPA dropzones)
    if (!method) {
      try {
        const dt = new DataTransfer();
        dt.items.add(file);
        const dropTarget = inputEl?.closest('form, [role="main"], main, .input-area, rich-textarea') || inputEl || document.body;
        dropTarget.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
        dropTarget.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
        dropTarget.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
        method = 'drop';
      } catch (e) {
        console.warn('drop attach failed:', e);
      }
    }

    // Strategy 3: Synthetic Paste onto input box as last fallback
    if (!method && inputEl) {
      try {
        const dt = new DataTransfer();
        dt.items.add(file);
        inputEl.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
        method = 'paste';
      } catch (e) {
        console.warn('paste attach failed:', e);
      }
    }

    if (!method) {
      return { ok: false, reason: '未在当前页面找到文件上传入口，请先确认已登录并进入对话界面' };
    }
    return { ok: true, method };
  })();`
}

export function buildCaptureResponseScript(adapter: SiteAdapterConfig, memoryOnly = false): string {
  const payload = JSON.stringify({ responseSelectors: adapter.responseSelectors, memoryOnly })
  return `(() => {
    const cfg = ${payload};
    if (cfg.memoryOnly && Array.from(document.querySelectorAll(
      'button[aria-label*="Stop" i], button[aria-label*="停止"], [data-testid="stop-button"]'
    )).some(button => button.getClientRects().length > 0)) return { ok: false };
    let nodes = [];
    for (const sel of cfg.responseSelectors) {
      try {
        const found = Array.from(document.querySelectorAll(sel)).filter(n => (n.innerText || '').trim().length > 0);
        if (found.length > 0) {
          nodes = found;
          break;
        }
      } catch {}
    }
    if (nodes.length === 0) {
      return { ok: false, reason: '未在当前页面检测到 AI 回复内容，请先等待回答生成完成。' };
    }
    const last = nodes[nodes.length - 1];
    if (cfg.memoryOnly) {
      const questions = [...document.querySelectorAll(
        'user-query, [data-message-author-role="user"], [data-role="user"], [data-testid="user-message"], [class*="user-message"]'
      )].filter(node => !node.contains(last) &&
        (node.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
        node.innerText?.trim());
      return {
        ok: true,
        answer: last.innerText.trim().slice(0, 24000),
        question: questions.at(-1)?.innerText.trim().slice(0, 2000)
      };
    }
    return {
      ok: true,
      html: last.innerHTML,
      text: last.innerText
    };
  })();`
}

import React from 'react'
import {
  ArrowDownLeft,
  ExternalLink,
  FileText,
  Languages,
  PanelRight,
  Plug,
  Settings
} from 'lucide-react'
import { PaneId, RightTab } from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import {
  AntigravityIcon,
  ClaudeIcon,
  CodexIcon,
  DeepSeekIcon,
  GeminiIcon,
  ObsidianIcon,
  OpenAIIcon
} from './BrandIcons'

const ALL_RAIL_TABS: Array<{ id: RightTab; label: string; icon: React.ReactNode }> = [
  { id: 'agy', label: 'Antigravity CLI (AGY)', icon: <AntigravityIcon size={16} /> },
  { id: 'codex', label: 'Codex CLI', icon: <CodexIcon size={16} /> },
  { id: 'api', label: '直连 API 对话', icon: <Plug size={16} /> },
  { id: 'gemini', label: 'Gemini 网页端', icon: <GeminiIcon size={16} /> },
  { id: 'deepseek', label: 'DeepSeek 网页端', icon: <DeepSeekIcon size={16} /> },
  { id: 'claude', label: 'Claude 网页端', icon: <ClaudeIcon size={16} /> },
  { id: 'chatgpt', label: 'ChatGPT 网页端', icon: <OpenAIIcon size={16} /> },
  { id: 'notes', label: '论文双链笔记', icon: <ObsidianIcon size={16} /> }
]

/** 底部快捷区：面板显隐（原文 / 译文 / AI 笔记）+ Gemini 网页端 + 设置 */
const DIRECT_PANES: Array<{ id: PaneId; label: string; icon: React.ReactNode }> = [
  { id: 'pdf', label: '原文', icon: <FileText size={16} /> },
  { id: 'bilingual', label: '译文', icon: <Languages size={16} /> },
  { id: 'ai-notes', label: 'AI/笔记', icon: <PanelRight size={16} /> }
]

export const RightAiRail: React.FC = () => {
  const {
    settings,
    layoutPreset,
    classicRightTab,
    classicSplitAi,
    rightTab,
    visiblePanes,
    detachedPanes,
    setRightTab,
    setClassicRightTab,
    togglePaneVisible,
    dockAllPanes,
    updateSettings,
    setSettingsOpen
  } = useAppStore()

  const paneDetached = detachedPanes.includes('ai-notes')
  const isClassic = layoutPreset === 'classic-3pane'
  const paneOpen = visiblePanes['ai-notes']

  const enabledTabsSet = new Set<RightTab>(
    settings.enabledRightTabs && settings.enabledRightTabs.length > 0
      ? settings.enabledRightTabs
      : ['agy', 'codex', 'api', 'gemini', 'deepseek', 'claude', 'chatgpt', 'notes']
  )
  const railTabs = ALL_RAIL_TABS.filter((t) => enabledTabsSet.has(t.id))
  const currentTab = isClassic && !classicSplitAi ? classicRightTab : rightTab

  const handleClickTab = (tabId: RightTab) => {
    if (paneOpen && currentTab === tabId) {
      togglePaneVisible('ai-notes')
      return
    }

    if (isClassic && !classicSplitAi) setClassicRightTab(tabId)
    else setRightTab(tabId)

    if (!visiblePanes['ai-notes']) {
      togglePaneVisible('ai-notes')
    }
  }

  return (
    <aside
      aria-label="AI 与笔记侧边切换栏"
      className="w-[40px] shrink-0 h-full bg-obsidian-secondary border-l border-obsidian-border flex flex-col items-center justify-start pt-10 pb-2 select-none z-20"
    >
      {paneDetached ? (
        <div className="flex-1" />
      ) : (
        <div className="flex-1 min-h-0 flex flex-col items-center gap-1.5 w-full px-1 overflow-y-auto overflow-x-hidden no-scrollbar">
          {isClassic && !classicSplitAi && (
            <button
              type="button"
              onClick={() => {
                if (paneOpen && classicRightTab === 'bilingual') {
                  togglePaneVisible('ai-notes')
                } else {
                  setClassicRightTab('bilingual')
                  if (!visiblePanes['ai-notes']) togglePaneVisible('ai-notes')
                }
              }}
              title={paneOpen && classicRightTab === 'bilingual' ? '中英对照（再次点击收起面板）' : '中英对照'}
              className={`relative w-8 h-8 rounded-lg flex items-center justify-center transition ${
                paneOpen && classicRightTab === 'bilingual'
                  ? 'bg-obsidian-accent/15 text-obsidian-accent'
                  : 'text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-hover'
              }`}
            >
              {paneOpen && classicRightTab === 'bilingual' && (
                <span className="absolute -left-1 top-1.5 bottom-1.5 w-[2.5px] rounded-r bg-obsidian-accent" />
              )}
              <Languages size={16} />
            </button>
          )}

          {railTabs.map((t) => {
            const isActive = paneOpen && currentTab === t.id
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => handleClickTab(t.id)}
                title={`${t.label}${isActive ? '（再次点击收起面板）' : ''}`}
                className={`relative w-8 h-8 rounded-lg flex items-center justify-center transition ${
                  isActive
                    ? 'bg-obsidian-accent/15 text-obsidian-accent'
                    : 'text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-hover'
                }`}
              >
                {isActive && (
                  <span className="absolute -left-1 top-1.5 bottom-1.5 w-[2.5px] rounded-r bg-obsidian-accent" />
                )}
                {t.icon}
              </button>
            )
          })}
        </div>
      )}

      {/* Bottom cluster: pane toggles + Gemini bridge + Settings (moved down from the TopBar) */}
      <div className="shrink-0 w-full flex flex-col items-center gap-1.5 px-1 pt-2 mt-1 border-t border-obsidian-border">
        {DIRECT_PANES.map((p) => {
          const isDetached = detachedPanes.includes(p.id)
          const isShown = !isDetached && visiblePanes[p.id]
          const scKey =
            p.id === 'pdf'
              ? settings.shortcuts?.togglePdf
              : p.id === 'bilingual'
                ? settings.shortcuts?.toggleBilingual
                : settings.shortcuts?.toggleAiNotes
          const scHint = scKey ? ` (${scKey})` : ''
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => togglePaneVisible(p.id)}
              title={
                isDetached
                  ? `${p.label} 已在独立窗口打开（点击吸回主窗口${scHint}）`
                  : isShown
                    ? `隐藏「${p.label}」${scHint}`
                    : `显示「${p.label}」${scHint}`
              }
              aria-pressed={isShown}
              className={`relative w-8 h-8 rounded-lg flex items-center justify-center transition hover:bg-obsidian-hover ${
                isDetached || isShown
                  ? 'text-obsidian-accent'
                  : 'text-obsidian-muted hover:text-obsidian-text'
              }`}
            >
              {p.icon}
              {isDetached && <ExternalLink size={9} className="absolute right-0.5 top-0.5" />}
            </button>
          )
        })}

        {/* Icon-only Gemini Edge Bridge Toggle */}
        <button
          type="button"
          onClick={() => {
            const next = !settings.geminiEdgeBridge
            void updateSettings({ geminiEdgeBridge: next }, { silent: true })
            if (next && settings.geminiEdgeAutoLaunch !== false) {
              void window.paperApi.edgeBridge
                .openGemini(settings.geminiEdgeAppWindow !== false, false)
                .catch(() => {})
            }
          }}
          title={
            settings.geminiEdgeBridge
              ? 'Edge Gemini 桥接已启用（点击关闭）'
              : '启用 Edge Gemini 桥接（划词/截图/PDF 直发 Edge Gemini）'
          }
          aria-pressed={Boolean(settings.geminiEdgeBridge)}
          className={`w-8 h-8 rounded-lg flex items-center justify-center transition hover:bg-obsidian-hover ${
            settings.geminiEdgeBridge
              ? 'text-obsidian-accent'
              : 'text-obsidian-muted hover:text-obsidian-text'
          }`}
        >
          <GeminiIcon size={16} />
        </button>

        {/* Settings */}
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          title="设置（主题配色、界面缩放、AI 模型、翻译引擎、数据管理）"
          className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text"
        >
          <Settings size={16} />
        </button>

        {/* 一键收回：仅当有独立窗口时出现 */}
        {detachedPanes.length > 0 && (
          <button
            type="button"
            onClick={dockAllPanes}
            title="将副屏上所有独立窗口一键吸回主界面"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-obsidian-accent hover:bg-obsidian-hover"
          >
            <ArrowDownLeft size={16} />
          </button>
        )}
      </div>
    </aside>
  )
}

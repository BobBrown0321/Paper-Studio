import React, { useEffect, useState } from 'react'
import { BookOpen, Minus, PanelLeftClose, PanelLeftOpen, Square, X } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'

export const TopBar: React.FC = () => {
  const { settings, activePdfPath, sidebarCollapsed, setSidebarCollapsed } = useAppStore()

  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    window.paperApi.window.isMaximized().then(setMaximized).catch(() => {})
    return window.paperApi.window.onMaximizedChanged(setMaximized)
  }, [])

  const paperName = activePdfPath ? activePdfPath.split(/[\\/]/).pop() : '未打开文献'

  return (
    <header
      onDoubleClick={async (e) => {
        if ((e.target as HTMLElement).closest('.app-no-drag')) return
        const next = await window.paperApi.window.toggleMaximize()
        setMaximized(next)
      }}
      className="h-11 shrink-0 bg-obsidian-secondary border-b border-obsidian-border pl-3 pr-0 flex items-center justify-between gap-2 text-xs app-drag relative z-30 select-none"
    >
      {/* Left: Sidebar toggle + Brand + Wide Paper Title Breadcrumb */}
      <div className="flex-1 flex items-center gap-2 min-w-0">
        <button
          onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
          title={`${sidebarCollapsed ? '展开左侧目录' : '收回左侧目录'}${
            settings.shortcuts?.toggleSidebar ? ` (${settings.shortcuts.toggleSidebar})` : ''
          }`}
          className="p-1.5 rounded-md hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text shrink-0 app-no-drag"
        >
          {sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
        </button>

        <div className="flex items-center gap-1.5 font-semibold text-obsidian-accent tracking-tight pr-0.5 select-none shrink-0">
          <BookOpen size={16} />
          <span className="text-sm">PaperStudio</span>
        </div>

        <span className="text-obsidian-muted shrink-0">/</span>
        <span
          className="truncate text-obsidian-text font-medium flex-1 min-w-0 text-xs pr-2"
          title={activePdfPath || ''}
        >
          {paperName}
        </span>
      </div>

      {/* Right: Frameless Custom Window Controls */}
      <div className="flex items-center h-full shrink-0 app-no-drag">
        <div className="flex items-center h-full ml-0.5 border-l border-obsidian-border">
          <button
            onClick={() => window.paperApi.window.minimize()}
            title="最小化"
            className="h-full px-3.5 hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text flex items-center justify-center"
          >
            <Minus size={14} />
          </button>
          <button
            onClick={async () => {
              const next = await window.paperApi.window.toggleMaximize()
              setMaximized(next)
            }}
            title={maximized ? '还原窗口' : '最大化'}
            className="h-full px-3.5 hover:bg-obsidian-hover text-obsidian-muted hover:text-obsidian-text flex items-center justify-center"
          >
            <Square size={12} />
          </button>
          <button
            onClick={() => window.paperApi.window.close()}
            title="关闭"
            className="h-full px-3.5 hover:bg-rose-600 text-obsidian-muted hover:text-white flex items-center justify-center"
          >
            <X size={15} />
          </button>
        </div>
      </div>
    </header>
  )
}

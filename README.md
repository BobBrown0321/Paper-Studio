# PaperStudio

一个Vibe-Coding的、本地优先的学术文献精读、双语对照与 AI 伴学工作台（Electron + React + Vite + Tailwind CSS + Python FastAPI Sidecar）。

> 这是面向开源发布的 **无 Live2D 版本**：仓库不包含 Live2D 运行时、角色模型、语音/台词语料，也不包含任何个人账号、论文库或本机配置。
> 程序启动后的配置默认隔离在 `PaperStudio-Public` 目录，不会读取其他安装的账号或阅读记录。

## 核心功能

- **Obsidian 风格本地文献库**：实时磁盘监听、拖拽导入/导出、元数据与 DOI 补全、引用复制（GB/T 7714 / IEEE / BibTeX / APA）、撤销/重做。
- **原文 PDF 精读**：双缓冲无闪烁缩放（`Ctrl + 滚轮`）、中键自动滚动、高亮与批注、划词翻译、框选截图、文本框插入、原排版行内编辑。
- **三模式译文与摘要**：`pdf2zh` 原排版翻译、流式 Markdown 全文译文（KaTeX + 章节导航）、结构化论文摘要；任务由 Python Sidecar 后台托管。
- **多端 AI 联动**：内嵌 Gemini / DeepSeek / Claude / ChatGPT 网页端；本地 Codex CLI、Antigravity CLI（agy）；直连 DeepSeek / Gemini / OpenAI 兼容 API；论文框选提问与笔记联动。
- **电路图识别（可选）**：Alt 框选电路图，通过内置 Analog Canvas 在本地生成 SVG 与 SPICE 网表（由设置中的开关启用）。（该功能未修好，慎用）
- **导入/导出配置**、便携数据目录、多显示器独立面板等。

## 环境要求

- Windows 10/11 x64（当前主要目标平台）
- Node.js 24+、npm
- Python 3.12（Sidecar；使用 `uv` 或 `venv` 均可）
- 可选：本机已安装并登录 `codex` / `agy` CLI（用于对应引擎）

## 快速开始

```powershell
# 1. 前端与 Electron 依赖
npm ci

# 2. Python Sidecar（推荐 uv；也可用 venv + pip）
cd sidecar
uv venv --python 3.12 .venv
uv pip install --python .venv\Scripts\python.exe -r pyproject.toml --extra pdf2zh
cd ..

# 或使用固定版本清单（Windows x64 / Python 3.12）：
# sidecar\.venv\Scripts\pip.exe install -r sidecar\requirements-win-py312.txt

# 3. 下载并校验内置的 Analog Canvas（第三方 AGPL 运行时，未随仓库提交二进制）
python scripts/setup-canvas.py

# 4. 开发运行
npm run dev

# 类型检查 / 生产构建 / 离线回归测试
npm run typecheck
npm run build
npm test
```

`scripts/setup-canvas.py` 会从 Analog Canvas 官方发布页下载固定版本 `0.17.119`，校验 SHA-256 后放入 `resources/analog-canvas/0.17.119/`；脚本不会执行上游安装钩子。

## 配置与隐私

- 公开版配置目录：`%APPDATA%\PaperStudio-Public`（可在设置中切换为便携/自定义数据目录）。
- 仓库不包含 API Key；密钥只保存在用户本机，导出配置时默认脱敏。
- 内嵌网页端需要用户自行登录对应账号；本项目不附带任何登录态。
- 测试使用临时目录和内置样例，不需要真实模型/账号。

## 许可与署名

本项目以 **AGPL-3.0-or-later** 开源，并依据 AGPL-3.0 第 7 条附加**保留署名**条款：

- 可以自由使用、修改、商用与分发；但分发或作为网络服务提供时，必须公开完整对应源码。
- 必须保留 [NOTICE](NOTICE) 中的作者署名、版权声明与许可证；修改版需注明修改。
- 不得把修改版闭源发布；不得未经授权使用 "PaperStudio" 名称/Logo 冒充原项目。
- 第三方组件与许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)，完整说明见 [LICENSING.md](LICENSING.md)。

Copyright (C) 2026 Bob Brown · <https://github.com/BobBrown0321/Paper-Studio>

## 第三方组件

本项目使用 PyMuPDF、pdf2zh、babeldoc、Analog Canvas（AGPL-3.0），以及 PDF.js（Apache-2.0）、KaTeX（MIT + 字体 OFL-1.1）、Electron（MIT）等组件；详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 与 `licenses/`。

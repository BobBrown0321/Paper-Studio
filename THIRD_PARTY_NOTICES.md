# 第三方组件与许可（THIRD-PARTY NOTICES）

PaperStudio 以 **AGPL-3.0-or-later** 发布（见 `LICENSE` / `NOTICE`）。
本文件列出运行时依赖的第三方组件与许可位置；`licenses/` 下保存了大部分原文。

> 本仓库是**源码仓库**，不提交 `node_modules`、Python 虚拟环境、模型或便携程序。
> 用户按 README 安装依赖后，安装的第三方包仍受其各自许可证约束。

## 1. AGPL-3.0 组件（分发二进制/服务时必须提供源码）

| 组件 | 版本 | 许可 | 源码 / 许可位置 |
|---|---|---|---|
| PyMuPDF | 1.25.2 | AGPL-3.0（或 Artifex 商业授权） | https://github.com/pymupdf/PyMuPDF ；`licenses/python-sources.json` 记录 PyPI 源码归档 |
| pdf2zh | 1.9.10 | AGPL-3.0 | https://github.com/Byaidu/PDFMathTranslate ；同上 |
| babeldoc | 0.2.33 | AGPL-3.0 | https://github.com/funstory-ai/BabelDOC ；同上 |
| Analog Canvas（MCP + Headless） | 0.17.119 | AGPL-3.0-only | `resources/analog-canvas/0.17.119/LICENSE.md`、`NOTICE.txt`；版本与 SHA-256 见 `scripts/setup-canvas.py`；上游 https://github.com/cascode-ai/analog-canvas |

## 2. GPL（与 AGPL 兼容）

| 组件 | 版本 | 许可 | 说明 |
|---|---|---|---|
| levenshtein / python-Levenshtein | 0.27.5 | GPL-2.0-or-later | babeldoc 运行期依赖；`licenses/GPL-2.0-or-later.txt` |

## 3. 宽松许可证（保留版权与许可声明）

| 组件 | 许可 | 位置 |
|---|---|---|
| PDF.js（pdfjs-dist） | Apache-2.0 | `licenses/npm-runtime.txt`（含 Apache 全文） |
| KaTeX 代码 | MIT | `licenses/npm-runtime.txt` |
| KaTeX 字体 | SIL OFL-1.1 | `licenses/KaTeX-fonts.txt`（字体版权）+ `licenses/OFL-1.1.txt`（全文） |
| Lucide / LobeHub Icons | ISC / MIT | `licenses/npm-runtime.txt`、`licenses/LobeHub-Icons-MIT.txt` |
| React、Electron、Zustand、Marked、Turndown、Chokidar、CodeMirror 等 | MIT / ISC / BSD / Apache-2.0 / BlueOak | `licenses/npm-runtime.txt` |
| Python 生态（FastAPI、uvicorn、pydantic、httpx、Pillow、numpy、scipy 等） | MIT / BSD / Apache / PSF | 由 `sidecar/requirements-win-py312.txt` 固定版本；用户安装时随包获得各自许可 |
| certifi / pikepdf / tqdm / orjson | MPL-2.0（orjson 另有 Apache/MIT） | `licenses/MPL-2.0.txt`；未修改的源码可向上游取得 |

## 4. 不随包的运行期依赖（用户自行安装）

| 工具 | 许可/条款 |
|---|---|
| OpenAI Codex CLI | Apache-2.0 |
| Google Antigravity CLI（agy） | Google 专有条款 |
| Gemini / DeepSeek / Claude / ChatGPT 网页端 | 各站点服务条款 |

## 5. 生成 / 校验许可清单

```powershell
# npm 运行时依赖的完整许可原文（写入 licenses/npm-runtime.txt）
npm ci
python scripts/collect-licenses.py

# 下载并校验固定版本的 PyPI 源码归档（本地 release/sources，不提交）
python scripts/get-python-sources.py

# 下载并校验 Analog Canvas 0.17.119（不提交二进制）
python scripts/setup-canvas.py
```

## 6. 说明

- 本仓库不含 Live2D Cubism Core、角色模型或台词语料；如用户自行导入第三方角色资源，需自行遵守其许可。
- 通过 npm/PyPI 安装的依赖，其版权与许可归各自权利人所有；本文件不改变这些许可证的条款。

# PaperStudio 许可与署名说明

Copyright (C) 2026 Bob Brown
https://github.com/BobBrown0321/Paper-Studio

PaperStudio 采用 **GNU Affero General Public License v3.0 或更高版本（AGPL-3.0-or-later）**，
并依据 AGPL-3.0 第 7 条附加了**保留署名**条款。完整法律文本见根目录 [LICENSE](LICENSE)，
必须保留的署名见 [NOTICE](NOTICE)。

> 本文件用中文说明常见场景；如与 LICENSE / NOTICE 的英文法律文本冲突，以英文文本为准。
> 本文不构成法律意见。

## 1. 一句话概括

**你可以自由使用、修改、商用、分发、部署成网络服务，但只要你把它（或修改版）交给别人或对外提供服务，
就必须按 AGPL-3.0 公开完整对应源码，并保留原作者署名。**

- ✅ 可以：个人/公司内部使用、二次开发、商用、收费、SaaS、再分发。
- ✅ 可以：基于它做自己的开源项目（继续使用 AGPL-3.0 或兼容许可证）。
- ❌ 不可以：把修改版做成闭源软件分发。
- ❌ 不可以：改成闭源 SaaS 而不公开源码（AGPL 网络条款覆盖）。
- ❌ 不可以：删除版权声明、LICENSE、NOTICE，或去掉 About/致谢中的作者署名。
- ❌ 不可以：用 "PaperStudio" 名称或 Logo 发布修改版，冒充原项目或暗示作者背书。
- 本仓库**不包含 Live2D 运行时与模型**；如果你自行加入第三方角色资源，需另行遵守其许可，且不能把它们当作 AGPL 内容再授权。

如果只想闭源使用或闭源分发，需要另行取得授权；但项目内置了多个 **AGPL-3.0** 第三方组件
（PyMuPDF、pdf2zh、babeldoc、Analog Canvas），闭源授权不是作者单方面能给出的，必须同时解决这些上游组件的授权。

## 2. 分发 / 网络服务时的义务

1. **公开完整对应源码**：包括你的修改、构建脚本、sidecar（Python）代码，以及你实际使用的第三方 AGPL 组件源码/获取方式。
   以网络服务形式提供时，必须向用户提供获取源码的入口。
2. **保留版权与许可声明**：LICENSE、NOTICE、源码版权头不得删除。
3. **标注修改**：修改过的文件需要“已修改”的显著说明（AGPL-3.0 §5）。
4. **保留署名**（AGPL-3.0 §7 附加条款）：在 About / 致谢 / 法律声明以及源码分发中保留：
   `Based on PaperStudio by Bob Brown` 与 `https://github.com/BobBrown0321/Paper-Studio`。
5. **随附第三方许可文本**：至少包括 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 中的组件，
   以及 PDF.js 的 Apache-2.0、KaTeX 字体的 SIL OFL-1.1 等。
6. **不要重新授权第三方组件**：它们仍归各自版权方，适用各自许可证。

### 2.1 源码获取

- 项目源码：<https://github.com/BobBrown0321/Paper-Studio>
- 每个公开发布版本对应同一 commit/tag 的源码；无法从仓库取得时可通过 Issues 索取。
- 第三方 AGPL 组件的精确版本与 PyPI 源码归档 URL/SHA-256 记录在 [licenses/python-sources.json](licenses/python-sources.json)；
  Analog Canvas 的固定版本与下载地址见 [scripts/setup-canvas.py](scripts/setup-canvas.py) 及 `resources/analog-canvas/0.17.119/`。
- GPL-2.0-or-later 的 `levenshtein` 通过 babeldoc 引入，随附 `licenses/GPL-2.0-or-later.txt`。

## 3. 署名与商标

### 3.1 署名（必须保留）

- 源码：保留根目录 `NOTICE`、`LICENSE` 与各文件版权声明。
- 产品界面：修改版必须在其 About / 致谢 / 法律声明中保留 “Based on PaperStudio…” 署名。
- 文档/发布页：README、发布说明或产品页中注明基于 PaperStudio，并链接原仓库。
- 不得移除、隐藏或替换原作者署名来冒充原创。

### 3.2 商标（名称与 Logo 不随 AGPL 授权）

- "PaperStudio" 名称、书形 Logo、`paperstudio-book.ico` 等品牌标识**不包含**在 AGPL 授权中。
- 修改版必须使用不同的名称和图标，不得让用户误以为它是原版或获得作者背书。
- 允许在“基于/兼容/来源于 PaperStudio”的说明性语境中提及名称，但需注明非官方。

### 3.3 学术引用（建议，非许可条件）

> PaperStudio: a local-first academic paper reading workbench, Bob Brown, 2026.
> https://github.com/BobBrown0321/Paper-Studio

## 4. 第三方组件

| 组件 | 许可 | 义务 |
|---|---|---|
| PyMuPDF / pdf2zh / babeldoc | AGPL-3.0（PyMuPDF 另有 Artifex 商业授权） | 分发时提供源码/获取方式；闭源需商业授权 |
| Analog Canvas 0.17.119 | AGPL-3.0-only | 保留其 LICENSE/NOTICE；由 `scripts/setup-canvas.py` 下载并校验 |
| levenshtein / python-Levenshtein | GPL-2.0-or-later（babeldoc 依赖） | 与 AGPL 兼容；保留 GPL 文本 |
| PDF.js | Apache-2.0 | 保留 Apache LICENSE/NOTICE |
| KaTeX（含字体） | MIT + 字体 SIL OFL-1.1 | 保留 MIT、OFL 文本与字体版权声明 |
| React / Electron / 其他 npm 包 | MIT / ISC / BSD / Apache / BlueOak | 保留版权与许可声明（见 `licenses/npm-runtime.txt`） |
| Python 生态（FastAPI 等） | MIT / BSD / Apache / MPL-2.0 | 保留声明；MPL 包提供源码获取方式 |

> 本公开仓库不含 Live2D Cubism Core、模型或台词语料。若你另行分发 Live2D 相关内容，请遵守 Live2D 的专有许可。

## 5. Fork / 二次开发检查清单

- [ ] 保留 `LICENSE`、`NOTICE`，不删除源码版权头。
- [ ] 修改过的文件加“已修改”说明。
- [ ] 继续使用 AGPL-3.0（或兼容许可证）发布修改版。
- [ ] 在 About / 致谢 / README 中保留 “Based on PaperStudio by Bob Brown” 与原仓库链接。
- [ ] 换成自己的产品名和 Logo，注明“非官方”。
- [ ] 随包附带 `THIRD_PARTY_NOTICES.md` 与所有第三方许可文本。
- [ ] 提供网络服务时，提供获取完整源码的入口。

## 6. 免责声明

PaperStudio 按“现状”提供，不附带任何明示或暗示担保。作者不对使用本软件造成的任何损失负责。
第三方组件的版权与许可归各自权利人所有；本文件不改变这些许可证的条款。

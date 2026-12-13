# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Bob Brown

from __future__ import annotations

import hashlib
import json
import importlib.util
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, Optional

import httpx
import pymupdf


@dataclass
class TranslationJob:
    job_id: str
    pdf_path: str
    mode: str  # 'page' | 'full'
    engine: str  # 'pdf2zh' | 'llm-overlay'
    service: str
    status: str = "queued"  # queued | running | completed | error
    progress: int = 0
    message: str = "Queued"
    mono_path: Optional[str] = None
    dual_path: Optional[str] = None
    md_path: Optional[str] = None
    md_content: Optional[str] = None
    page: Optional[int] = None
    download_info: Optional[dict] = None
    scope: tuple[str, str] | None = None

    def to_dict(self) -> dict:
        return {
            "jobId": self.job_id,
            "pdfPath": self.pdf_path,
            "mode": self.mode,
            "engine": self.engine,
            "service": self.service,
            "status": self.status,
            "progress": self.progress,
            "message": self.message,
            "monoPath": self.mono_path,
            "dualPath": self.dual_path,
            "mdPath": self.md_path,
            "mdContent": self.md_content,
            "page": self.page,
            "downloadInfo": self.download_info,
        }


def compute_sha256(file_path: str) -> str:
    h = hashlib.sha256()
    with open(file_path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()[:16]


CODEX_MISSING_MSG = (
    "本机未检测到 Codex CLI，如需使用请自行安装"
    "（终端执行 npm i -g @openai/codex 并运行 codex login 登录），"
    "或前往「设置 → 翻译与摘要引擎」切换为 DeepSeek / Gemini / OpenAI API。"
)


def find_pdf2zh_command() -> Optional[list[str]]:
    # Portable first: invoke pdf2zh directly via the active Python interpreter (zero hardcoded .exe shebangs!)
    if importlib.util.find_spec("pdf2zh") is not None:
        return [
            sys.executable,
            "-c",
            "import sys; from pdf2zh.pdf2zh import main; sys.exit(main())",
        ]
    py_dir = Path(sys.executable).parent
    for sub in (py_dir, py_dir / "Scripts"):
        for name in ("pdf2zh.exe", "pdf2zh", "pdf2zh_next.exe", "pdf2zh_next"):
            candidate = sub / name
            if candidate.exists():
                return [str(candidate)]
    for name in ("pdf2zh", "pdf2zh_next"):
        found = shutil.which(name)
        if found:
            return [found]
    return None


def find_pdf2zh_executable() -> Optional[str]:
    if importlib.util.find_spec("pdf2zh") is not None:
        return f"{sys.executable} (module:pdf2zh)"
    cmd = find_pdf2zh_command()
    return cmd[0] if cmd else None


def call_agy_text(prompt: str, model: Optional[str] = None) -> str:
    local = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData/Local")
    paths = [os.environ.get("AGY_CLI_PATH"), local / "agy/bin/agy.exe",
             Path.home() / ".local/bin/agy", shutil.which("agy")]
    binary = next((str(p) for p in paths if p and Path(p).is_file()), None)
    if not binary:
        raise RuntimeError("未找到 AGY CLI，请安装并登录 Antigravity CLI")
    settings = {"allowNonWorkspaceAccess": False, "permissions": {
        "deny": ["write_file(*)", "command(*)", "read_url(*)", "mcp(*)", "read_file(*)"]}}
    args = [binary, "--input-format", "stream-json", "--output-format", "stream-json",
            "--disable-slash-commands", "--sandbox", "--settings", json.dumps(settings)]
    if model and model.strip():
        args.extend(["--model", model.strip()])
    env = os.environ.copy()
    env.pop("PAPERSTUDIO_SIDECAR_TOKEN", None)
    proxy = env.pop("PAPERSTUDIO_AGY_PROXY", "")
    if proxy:
        env.setdefault("HTTPS_PROXY", proxy)
    payload = json.dumps({"event": "user", "message": {"content": prompt}}, ensure_ascii=False)
    try:
        with tempfile.TemporaryDirectory(prefix="paperstudio-agy-") as cwd:
            proc = subprocess.run(args, cwd=cwd, env=env, input=payload + "\n", capture_output=True,
                                  text=True, encoding="utf-8", errors="replace", timeout=240,
                                  creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0)
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError("AGY CLI 处理超时（240 秒）") from exc
    for line in reversed(proc.stdout.splitlines()):
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if not isinstance(event, dict) or event.get("event") != "result":
            continue
        result = event.get("result") or {}
        text = (result.get("response") or "").strip()
        if proc.returncode == 0 and result.get("status") in (None, "", "SUCCESS") and text:
            return text
        reason = result.get("error") or result.get("status") or "未返回结果"
        raise RuntimeError(f"AGY CLI 调用失败，{str(reason)[:300]}")
    errors = [s for s in proc.stderr.splitlines() if not re.match(r"^[IWEF]\d{4}\s", s)]
    raise RuntimeError("AGY CLI 未返回完整结果，请检查登录状态及额度。" + "\n".join(errors)[-240:])


def find_codex_executable() -> Optional[str]:
    env_bin = os.environ.get("CODEX_CLI_PATH")
    if env_bin and os.path.exists(env_bin):
        return env_bin
    found = shutil.which("codex")
    if found:
        return found
    appdata = os.environ.get("APPDATA") or ""
    for candidate in (
        str(Path.home() / ".codex" / "bin" / "codex.exe"),
        str(Path(appdata) / "npm" / "codex.cmd") if appdata else "",
        str(Path(appdata) / "npm" / "codex.exe") if appdata else "",
    ):
        if candidate and os.path.exists(candidate):
            return candidate
    return None


class TranslationManager:
    def __init__(self) -> None:
        self.jobs: Dict[str, TranslationJob] = {}
        self._lock = threading.Lock()

    @staticmethod
    def _scope(pdf_path: str, vault_root: str) -> tuple[str, str]:
        root = vault_root or os.path.dirname(pdf_path)
        return os.path.normcase(os.path.realpath(pdf_path)), os.path.normcase(os.path.realpath(root))

    def _submit(self, job: TranslationJob, target, vault_root: str, *args) -> TranslationJob:
        scope = self._scope(job.pdf_path, vault_root)
        job.scope = scope
        with self._lock:
            for previous in reversed(self.jobs.values()):
                if (
                    previous.scope == scope
                    and previous.mode == job.mode
                    and previous.page == job.page
                    and previous.status in ("queued", "running")
                ):
                    return previous
            self.jobs[job.job_id] = job
        threading.Thread(target=target, args=(job, vault_root, *args), daemon=True).start()
        return job

    def jobs_for_paper(self, pdf_path: str, vault_root: str) -> dict:
        scope = self._scope(pdf_path, vault_root)
        jobs = {}
        with self._lock:
            for job in reversed(self.jobs.values()):
                if job.scope != scope:
                    continue
                kind = job.mode if job.mode in ("md", "summary") else "pdf"
                current = jobs.get(kind)
                if current is None or (
                    current["status"] not in ("queued", "running") and job.status in ("queued", "running")
                ):
                    snapshot = job.to_dict()
                    if job.status not in ("queued", "running"):
                        snapshot.pop("mdContent", None)
                    jobs[kind] = snapshot
                if len(jobs) == 3 and all(item["status"] in ("queued", "running") for item in jobs.values()):
                    break
        return jobs

    @staticmethod
    def _paper_dir(pdf_path: str, vault_root: str = "") -> Path:
        # Keep in sync with main/paperFolders.ts, including pre-existing owners.
        src = Path(pdf_path).absolute()
        vault = Path(vault_root).absolute() if vault_root.strip() else src.parent
        rel = Path(os.path.relpath(src, vault)).as_posix()
        def key(s: str) -> str:
            return s.replace("\\", "/").lower() if os.name == "nt" else s.replace("\\", "/")
        registry = vault / ".paperstudio" / "paper-folders.json"
        state = json.loads(registry.read_text(encoding="utf-8")) if registry.exists() else {}
        stem = src.stem
        name = stem.lower()
        owner = state.get("owners", {}).get(name)
        unique = key(owner) == key(rel) if owner else name not in state.get("conflicts", {}) and "/" not in rel
        if (not unique or re.search(r"^(?:图片|索引|assets|\.|$)|--[a-f0-9]{16}$|[. ]$", name)):
            suffix = hashlib.sha256(key(rel).encode()).hexdigest()[:16]
            stem = re.sub(r"^\.+", "_", stem[:96]) + "--" + suffix
        return vault / f"{vault.name or 'vault'}_data" / stem

    def get_paper_translation_dir(self, pdf_path: str, vault_root: str = "") -> Path:
        folder = self._paper_dir(pdf_path, vault_root)
        folder.mkdir(parents=True, exist_ok=True)
        return folder

    def _candidate_paper_dirs(self, pdf_path: str, vault_root: str = "") -> list[Path]:
        src = Path(pdf_path)
        return [self._paper_dir(pdf_path, vault_root), src.parent / src.stem]

    def _find_artifact(self, directory: Path, stem: str, kind: str, ext: str) -> Optional[str]:
        for name in (f"{kind}-{stem}.{ext}", f"{stem}-{kind}.{ext}"):
            candidate = directory / name
            if candidate.is_file():
                return str(candidate)
        return self._find_first(directory, [f"{kind}-*.{ext}", f"*-{kind}.{ext}"])

    def get_cache_info(self, pdf_path: str, vault_root: str) -> dict:
        sha = compute_sha256(pdf_path)
        src = Path(pdf_path)
        stem = src.stem
        cand_dirs = self._candidate_paper_dirs(pdf_path, vault_root)

        full_mono: Optional[str] = None
        full_dual: Optional[str] = None
        md_file: Optional[str] = None
        for d in cand_dirs:
            if not full_mono:
                full_mono = self._find_artifact(d, stem, "mono", "pdf")
            if not full_dual:
                full_dual = self._find_artifact(d, stem, "dual", "pdf")
            if not md_file:
                md_file = self._find_artifact(d, stem, "md-zh", "md")

        # Also detect sibling translated files placed directly beside the source PDF
        if not full_mono:
            sib_mono = src.parent / f"{stem}-mono.pdf"
            if sib_mono.exists():
                full_mono = str(sib_mono)
        if not full_dual:
            sib_dual = src.parent / f"{stem}-dual.pdf"
            if sib_dual.exists():
                full_dual = str(sib_dual)

        pages: Dict[str, dict] = {}
        for d in cand_dirs:
            pages_root = d / "pages"
            if pages_root.exists():
                for pdir in pages_root.iterdir():
                    if pdir.is_dir() and pdir.name.isdigit() and pdir.name not in pages:
                        mono = self._find_artifact(pdir, stem, "mono", "pdf")
                        dual = self._find_artifact(pdir, stem, "dual", "pdf")
                        if mono or dual:
                            pages[pdir.name] = {
                                "monoPath": mono,
                                "dualPath": dual,
                            }

        return {
            "sha256": sha,
            "fullMonoPath": full_mono,
            "fullDualPath": full_dual,
            "mdPath": md_file,
            "pages": pages,
        }

    def read_md_translation(self, pdf_path: str, vault_root: str = "") -> dict:
        src = Path(pdf_path)
        stem = src.stem
        for d in self._candidate_paper_dirs(pdf_path, vault_root):
            md_file = self._find_artifact(d, stem, "md-zh", "md")
            if md_file and os.path.exists(md_file):
                return {
                    "exists": True,
                    "mdPath": md_file,
                    "content": Path(md_file).read_text(encoding="utf-8"),
                }
        return {"exists": False, "mdPath": None, "content": ""}

    def read_summary(self, pdf_path: str, vault_root: str = "") -> dict:
        src = Path(pdf_path)
        stem = src.stem
        for d in self._candidate_paper_dirs(pdf_path, vault_root):
            sum_file = self._find_artifact(d, stem, "summary-zh", "md")
            if sum_file and os.path.exists(sum_file):
                return {
                    "exists": True,
                    "mdPath": sum_file,
                    "content": Path(sum_file).read_text(encoding="utf-8"),
                }
        return {"exists": False, "mdPath": None, "content": ""}

    def start_summary_job(self, pdf_path: str, vault_root: str, api_config: Optional[dict] = None) -> TranslationJob:
        job_id = str(uuid.uuid4())[:12]
        job = TranslationJob(
            job_id=job_id,
            pdf_path=pdf_path,
            mode="summary",
            engine="llm-summary",
            service=(api_config or {}).get("summaryProvider", "codex"),
            status="queued",
            progress=10,
            message="正在提取论文结构准备生成精要摘要...",
            md_content="",
        )
        return self._submit(job, self._run_summary_job, vault_root, api_config or {})

    def _run_summary_job(self, job: TranslationJob, vault_root: str, api_config: dict) -> None:
        try:
            summary_provider = (
                api_config.get("summaryProvider")
                or (api_config.get("mdTranslationProvider") if api_config.get("mdTranslationProvider") in ("codex", "agy") else api_config.get("activeProvider") or "deepseek")
            )
            summary_model = (api_config.get("summaryModel") or "").strip()
            use_codex = summary_provider == "codex"
            codex_effort = api_config.get("summaryCodexEffort") or api_config.get("codexTranslateEffort") or "medium"
            api_effort = api_config.get("summaryApiReasoningEffort") or "medium"

            if summary_provider == "agy":
                summary_model = summary_model or api_config.get("agyModel") or ""
                engine_label = f"AGY CLI ({summary_model or '默认'})"
            elif use_codex:
                if not find_codex_executable():
                    raise RuntimeError(CODEX_MISSING_MSG)
                codex_model = summary_model or (api_config.get("codexModel") or "").strip()
                engine_label = f"Codex CLI ({codex_model or 'default'} · {codex_effort})"
                api_key = base_url = model = ""
                is_gemini = False
            else:
                api_key, base_url, model, is_gemini = self._resolve_llm_config(
                    api_config,
                    provider_override=summary_provider,
                    model_override=summary_model,
                )
                if not api_key:
                    raise RuntimeError(f"请先在「设置 → AI 与模型配置」中填写 {summary_provider.upper()} 的 API Key，或将摘要引擎切换为 Codex CLI。")
                engine_label = f"{model}" + (f" · 思考:{api_effort}" if api_effort and api_effort != "none" else "")

            paper_dir = self.get_paper_translation_dir(job.pdf_path, vault_root)
            stem = Path(job.pdf_path).stem
            out_md = paper_dir / f"summary-zh-{stem}.md"

            job.status = "running"
            job.progress = 20
            job.message = "正在按栏阅读顺序提取全文..."

            chunks = self._extract_reading_order_chunks(job.pdf_path, max_chars=36000)
            if not chunks:
                raise RuntimeError("未能从该 PDF 提取出文字内容。")
            full_text = "\n\n".join(chunks)[:36000]

            job.progress = 45
            job.message = f"正在使用 {engine_label} 深度提炼论文摘要与核心要点..."

            custom_prompts = api_config.get("customPrompts") if isinstance(api_config, dict) else None
            custom_summary_prompt = (
                str(custom_prompts.get("paperSummary") or "").strip()
                if isinstance(custom_prompts, dict)
                else ""
            )
            system_prompt = custom_summary_prompt or (
                "你是顶刊/顶会级别的科研论文精读专家。请根据提供的整篇论文全文，"
                "输出一份高信息密度、条理严密、可直接用于科研归档与快速吃透论文的中文 Markdown 结构化摘要。\n"
                "【必须严格包含并按以下二级标题顺序输出，不得遗漏或合并任何一项】：\n"
                "# <论文中文标题>（附英文原题）\n"
                "## 一、技术分类\n"
                "- 必须在首行给出清晰的多级技术分类路径（用 `-` 分隔，从大领域细化到具体子方向/拓扑/方法，例如：`电源管理 - 驱动电路 - 双降压变换器（DSD） - 瞬态响应控制` 或按该论文实际学科自动精确细分到 3~5 级）。\n"
                "- 随后用 1~2 句话说明该论文的具体研究对象与典型应用场景。\n"
                "## 二、精读导览（建议细读与建议略读）\n"
                "### 2.1 建议细读部分\n"
                "- 明确点出最值得逐字精读的具体章节/小节名称、核心图号（Fig. X）、表号（Table Y）及关键公式，并逐项说明为什么值得细读（如核心机理推导、关键工作时序、核心权衡设计）。\n"
                "### 2.2 建议略读部分\n"
                "- 明确列出可以快速扫读或直接跳过的章节/段落（如常规背景铺垫、通用电路/基础概念复述、常规测试平台介绍、冗长常规推导），并说明扫读时只需抓哪 1 句结论即可。\n"
                "## 三、前人工作\n"
                "- 系统梳理论文所针对方向上已有的主流方案、代表性拓扑/架构/算法路线，以及前人各自是怎么做的。\n"
                "## 四、不足之处\n"
                "- 逐条精准提炼前人工作与传统方案存在的核心缺陷、性能瓶颈、电路/物理/算法限制或权衡矛盾（如效率、面积、延时、稳定性、精度、功耗、复杂度等）。\n"
                "## 五、创新点（做了什么，解决什么不足）\n"
                "- 按核心创新点分条阐述，每一条必须明确写出：\n"
                "  1. **做了什么**：具体提出了什么新结构/电路/控制策略/算法模块及其工作原理（关键公式用标准 LaTeX `$...$` / `$$...$$` 给出）。\n"
                "  2. **解决什么不足**：明确点出该设计针对性解决了「四、不足之处」中的哪一条痛点，以及为什么能打破原有权衡。\n"
                "## 六、指标如何\n"
                "- 汇总工艺/实验平台/测试条件、本文最终达到的所有核心定量指标，并用 Markdown 表格列出与前人代表工作（SOTA）的关键指标对比与提升幅度。\n\n"
                "严格要求：忠实原文数据、符号与公式，绝不编造不存在的数值（原文未给出的数据注明「原文未报告」）；"
                "直接输出纯净 Markdown 正文，不要包裹在 ```markdown 代码块中，不要调用任何工具或读写文件。"
            )
            user_prompt = f"论文文件：{stem}\n\n以下为论文全文内容：\n\n{full_text}"

            if summary_provider == "agy":
                raw = call_agy_text(f"{system_prompt}\n\n{user_prompt}", summary_model)
            elif use_codex:
                raw = self._call_codex_cli_text(
                    f"{system_prompt}\n\n{user_prompt}",
                    effort=codex_effort,
                    model=codex_model or None,
                )
            else:
                raw = self._call_llm_text(
                    system_prompt=system_prompt,
                    user_prompt=user_prompt,
                    api_key=api_key,
                    base_url=base_url,
                    model=model,
                    is_gemini=is_gemini,
                    reasoning_effort=api_effort,
                    temperature=0.25,
                )

            cleaned = raw.strip()
            if cleaned.startswith("```markdown"):
                cleaned = cleaned[len("```markdown") :].strip()
            elif cleaned.startswith("```"):
                cleaned = cleaned[3:].strip()
            if cleaned.endswith("```"):
                cleaned = cleaned[:-3].strip()

            out_md.write_text(cleaned + "\n", encoding="utf-8")
            job.md_content = cleaned
            job.md_path = str(out_md)
            job.progress = 100
            job.status = "completed"
            job.message = "论文精要摘要生成完成"
        except Exception as exc:
            job.status = "error"
            job.message = f"生成摘要失败: {exc}"

    def start_md_job(self, pdf_path: str, vault_root: str, api_config: Optional[dict] = None) -> TranslationJob:
        job_id = str(uuid.uuid4())[:12]
        job = TranslationJob(
            job_id=job_id,
            pdf_path=pdf_path,
            mode="md",
            engine="llm-markdown",
            service=(api_config or {}).get("mdTranslationProvider", "api"),
            status="queued",
            progress=5,
            message="正在提取全文结构并按栏排序...",
            md_content="",
        )
        return self._submit(job, self._run_md_job, vault_root, api_config or {})

    def _run_md_job(self, job: TranslationJob, vault_root: str, api_config: dict) -> None:
        try:
            raw_md_prov = api_config.get("mdTranslationProvider") or "api"
            use_codex = raw_md_prov == "codex"
            explicit_api_prov = raw_md_prov if raw_md_prov in ("deepseek", "gemini", "openai") else None
            md_model_override = (api_config.get("mdTranslationModel") or "").strip()
            codex_effort = api_config.get("codexTranslateEffort") or "low"
            api_effort = api_config.get("mdApiReasoningEffort") or "none"
            if raw_md_prov == "agy":
                cli_model = md_model_override or api_config.get("agyModel") or ""
                engine_label = f"AGY CLI ({cli_model or '默认'})"
            elif use_codex:
                codex_bin = find_codex_executable()
                if not codex_bin:
                    raise RuntimeError(CODEX_MISSING_MSG)
                cli_model = md_model_override or (api_config.get("codexModel") or "").strip()
                engine_label = f"Codex CLI ({cli_model or 'default'} · {codex_effort})"
            else:
                api_key, base_url, model, is_gemini = self._resolve_llm_config(
                    api_config, provider_override=explicit_api_prov, model_override=md_model_override)
                if not api_key:
                    raise RuntimeError("请先在「设置 → AI 与模型配置」中填写 API Key，或在翻译设置中切换为 Codex CLI。")
                engine_label = f"{model}" + (f" · 思考:{api_effort}" if api_effort and api_effort != "none" else "")

            paper_dir = self.get_paper_translation_dir(job.pdf_path, vault_root)
            stem = Path(job.pdf_path).stem
            out_md = paper_dir / f"md-zh-{stem}.md"

            job.status = "running"
            job.progress = 8
            job.message = "正在按阅读顺序提取论文全文..."

            chunks = self._extract_reading_order_chunks(job.pdf_path, max_chars=4400)
            if not chunks:
                raise RuntimeError("未能从该 PDF 中提取出可翻译的文字内容（可能是纯扫描图片 PDF）。")

            total = len(chunks)
            translated_parts: list[str] = []
            custom_prompts = api_config.get("customPrompts") if isinstance(api_config, dict) else None
            custom_md_prompt = (
                str(custom_prompts.get("mdTranslation") or "").strip()
                if isinstance(custom_prompts, dict)
                else ""
            )

            for idx, chunk in enumerate(chunks):
                job.progress = 10 + int((idx / total) * 85)
                job.message = f"正在使用 {engine_label} 翻译第 {idx + 1}/{total} 部分..."

                if use_codex or raw_md_prov == "agy":
                    part_md = self._translate_markdown_chunk_cli(
                        engine=raw_md_prov,
                        chunk_text=chunk,
                        part_index=idx + 1,
                        total_parts=total,
                        paper_title=stem,
                        effort=codex_effort,
                        model=cli_model or None,
                        custom_system_prompt=custom_md_prompt,
                    )
                else:
                    part_md = self._translate_markdown_chunk(
                        chunk_text=chunk,
                        part_index=idx + 1,
                        total_parts=total,
                        paper_title=stem,
                        api_key=api_key,
                        base_url=base_url,
                        model=model,
                        is_gemini=is_gemini,
                        reasoning_effort=api_effort,
                        custom_system_prompt=custom_md_prompt,
                    )
                translated_parts.append(part_md.strip())
                merged = "\n\n".join(p for p in translated_parts if p)
                job.md_content = merged
                job.md_path = str(out_md)
                out_md.write_text(merged + "\n", encoding="utf-8")

            job.progress = 100
            job.status = "completed"
            job.message = f"全文 MD 译文已完成（共 {total} 部分）"
        except Exception as exc:
            job.status = "error"
            job.message = f"MD 翻译失败: {exc}"

    @staticmethod
    def _call_codex_cli_text(prompt: str, effort: str = "low", model: Optional[str] = None) -> str:
        codex_bin = find_codex_executable()
        if not codex_bin:
            raise RuntimeError(CODEX_MISSING_MSG)

        fd, out_file = tempfile.mkstemp(prefix="paperstudio_codex_tr_", suffix=".txt")
        os.close(fd)
        try:
            cmd = [
                codex_bin,
                "exec",
                "--skip-git-repo-check",
                "-s",
                "read-only",
                "-c",
                'approval_policy="never"',
                "-c",
                f'model_reasoning_effort="{effort}"',
            ]
            if model and model.strip():
                cmd.extend(["-m", model.strip()])
            cmd.extend(["-o", out_file, "-"])
            creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
            proc = subprocess.run(
                cmd,
                input=prompt,
                text=True,
                encoding="utf-8",
                errors="replace",
                capture_output=True,
                timeout=240,
                creationflags=creationflags,
            )
            output = ""
            if os.path.exists(out_file):
                output = Path(out_file).read_text(encoding="utf-8", errors="replace").strip()
            if not output and proc.returncode != 0:
                err_tail = (proc.stderr or proc.stdout or "").strip()[-400:]
                raise RuntimeError(f"Codex CLI 退出码 {proc.returncode}: {err_tail}")
            return output
        finally:
            try:
                if os.path.exists(out_file):
                    os.remove(out_file)
            except OSError:
                pass

    @classmethod
    def _translate_markdown_chunk_cli(
        cls,
        engine: str,
        chunk_text: str,
        part_index: int,
        total_parts: int,
        paper_title: str,
        effort: str = "low",
        model: Optional[str] = None,
        custom_system_prompt: str = "",
    ) -> str:
        header_prompt = (custom_system_prompt or "").strip() or (
            "你是顶会/顶刊级学术论文翻译专家。请将以下论文原文片段完全脱离双栏 PDF 排版束缚，"
            "按从上到下的清晰阅读顺序翻译成结构化、流畅、忠实原意的中文 Markdown 文档。\n"
            "严格要求：\n"
            "1. 仅在第 1 部分开头用 `# 中文标题` 给出标题与 `## 摘要`；主要章节用 `## 一、引言` / `## 二、...` 或 `## 1. ...`；子章节用 `### 2.1 ...`。\n"
            "2. 所有数学公式、符号和变量使用标准 LaTeX 语法（行内 `$...$`，独立公式 `$$...$$`）。\n"
            "3. 关键专业术语首次出现保留英文括号标注；忽略页眉页脚噪声；不要运行任何命令或读写文件。\n"
            "4. 直接输出纯净 Markdown 正文，不要包裹 ```markdown 代码块，不要添加前后解释。"
        )
        full_prompt = (
            f"{header_prompt}\n\n"
            f"论文：{paper_title}（第 {part_index} / {total_parts} 部分）\n\n"
            f"原文：\n{chunk_text}"
        )
        cleaned = (call_agy_text(full_prompt, model) if engine == "agy" else
                   cls._call_codex_cli_text(full_prompt, effort=effort, model=model)).strip()
        if cleaned.startswith("```markdown"):
            cleaned = cleaned[len("```markdown") :].strip()
        elif cleaned.startswith("```"):
            cleaned = cleaned[3:].strip()
        if cleaned.endswith("```"):
            cleaned = cleaned[:-3].strip()
        return cleaned

    @staticmethod
    def _resolve_llm_config(
        api_config: dict,
        provider_override: Optional[str] = None,
        model_override: Optional[str] = None,
    ) -> tuple[str, str, str, bool]:
        provider = provider_override or api_config.get("activeProvider", "deepseek")
        # If an explicit provider is requested, inspect it first (and only fallback when not explicitly overridden)
        candidates = [provider] if provider_override else [provider, "deepseek", "gemini", "openai"]
        seen: set[str] = set()
        for p in candidates:
            if p in seen:
                continue
            seen.add(p)
            if p == "deepseek" and api_config.get("deepseekApiKey"):
                return (
                    api_config["deepseekApiKey"],
                    (api_config.get("deepseekBaseUrl") or "https://api.deepseek.com").rstrip("/"),
                    (model_override or "").strip() or api_config.get("deepseekModel") or "deepseek-chat",
                    False,
                )
            if p == "gemini" and api_config.get("geminiApiKey"):
                return (
                    api_config["geminiApiKey"],
                    (api_config.get("geminiBaseUrl") or "https://generativelanguage.googleapis.com").rstrip("/"),
                    (model_override or "").strip() or api_config.get("geminiModel") or "gemini-2.5-flash",
                    True,
                )
            if p == "openai" and api_config.get("openaiApiKey"):
                return (
                    api_config["openaiApiKey"],
                    (api_config.get("openaiBaseUrl") or "https://api.openai.com/v1").rstrip("/"),
                    (model_override or "").strip() or api_config.get("openaiModel") or "gpt-4o-mini",
                    False,
                )
        return ("", "", "", False)

    @staticmethod
    def _call_llm_text(
        system_prompt: str,
        user_prompt: str,
        api_key: str,
        base_url: str,
        model: str,
        is_gemini: bool,
        reasoning_effort: str = "none",
        temperature: float = 0.2,
    ) -> str:
        effort = (reasoning_effort or "none").lower()
        with httpx.Client(timeout=180.0) as client:
            if is_gemini:
                url = f"{base_url}/v1beta/models/{model}:generateContent?key={api_key}"
                gen_cfg: dict = {"temperature": temperature}
                if "2.5" in model or "3-" in model or "thinking" in model.lower():
                    budget_map = {"none": 0, "low": 1024, "medium": 4096, "high": 10240}
                    if effort in budget_map:
                        gen_cfg["thinkingConfig"] = {"thinkingBudget": budget_map[effort]}
                payload = {
                    "systemInstruction": {"parts": [{"text": system_prompt}]},
                    "contents": [{"parts": [{"text": user_prompt}]}],
                    "generationConfig": gen_cfg,
                }
                resp = client.post(url, json=payload)
                if resp.status_code == 400 and "thinkingConfig" in gen_cfg:
                    gen_cfg.pop("thinkingConfig", None)
                    resp = client.post(url, json=payload)
                resp.raise_for_status()
                return resp.json()["candidates"][0]["content"]["parts"][0]["text"]
            else:
                endpoint = (
                    base_url
                    if base_url.endswith("/chat/completions")
                    else (f"{base_url}/chat/completions" if base_url.endswith("/v1") else f"{base_url}/v1/chat/completions")
                )
                body: dict = {
                    "model": model,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                }
                is_reasoner = "reasoner" in model.lower() or model.lower().startswith(("o1", "o3", "o4"))
                if not is_reasoner:
                    body["temperature"] = temperature
                if effort in ("low", "medium", "high"):
                    body["reasoning_effort"] = effort
                headers = {
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                }
                resp = client.post(endpoint, headers=headers, json=body)
                if resp.status_code in (400, 422) and "reasoning_effort" in body:
                    body.pop("reasoning_effort", None)
                    resp = client.post(endpoint, headers=headers, json=body)
                resp.raise_for_status()
                return resp.json()["choices"][0]["message"]["content"]

    @staticmethod
    def _extract_reading_order_chunks(pdf_path: str, max_chars: int = 4400) -> list[str]:
        """Extract text in clean column-aware reading order (top full-width -> left col -> right col -> bottom)."""
        doc = pymupdf.open(pdf_path)
        paragraphs: list[str] = []

        for page_idx, page in enumerate(doc):
            pw = page.rect.width
            mid_x = pw * 0.5
            raw_blocks = [b for b in page.get_text("blocks") if b[6] == 0 and b[4].strip()]
            if not raw_blocks:
                continue

            # Detect whether page is two-column
            left_col = [b for b in raw_blocks if b[2] < mid_x + pw * 0.05]
            right_col = [b for b in raw_blocks if b[0] > mid_x - pw * 0.05]
            is_two_col = len(left_col) >= 2 and len(right_col) >= 2

            if is_two_col:
                # Partition into full-width top bands (spanning across mid_x), left col, right col, full-width bottom
                span_blocks = [b for b in raw_blocks if b[0] < mid_x - pw * 0.05 and b[2] > mid_x + pw * 0.05]
                col_min_y = min((b[1] for b in left_col + right_col), default=0.0)
                top_full = sorted([b for b in span_blocks if b[1] <= col_min_y + 20], key=lambda b: (b[1], b[0]))
                bot_full = sorted([b for b in span_blocks if b[1] > col_min_y + 20], key=lambda b: (b[1], b[0]))
                ordered = (
                    top_full
                    + sorted(left_col, key=lambda b: (b[1], b[0]))
                    + sorted(right_col, key=lambda b: (b[1], b[0]))
                    + bot_full
                )
            else:
                ordered = sorted(raw_blocks, key=lambda b: (b[1], b[0]))

            paragraphs.append(f"[Page {page_idx + 1}]")
            for b in ordered:
                txt = re.sub(r"[ \t]+", " ", b[4]).strip()
                txt = re.sub(r"-\n([a-z])", r"\1", txt)
                txt = re.sub(r"(?<!\n)\n(?!\n)", " ", txt)
                if txt:
                    paragraphs.append(txt)

        doc.close()

        # Group paragraphs into section-friendly chunks
        heading_re = re.compile(
            r"^(?:Abstract|ABSTRACT|Index Terms|References|REFERENCES|Acknowledgment|[IVX]+\.\s+[A-Z]|\d+(?:\.\d+)?\s+[A-Z])"
        )
        chunks: list[str] = []
        buf: list[str] = []
        buf_len = 0

        for p in paragraphs:
            is_sec = bool(heading_re.match(p))
            if buf and ((buf_len + len(p) > max_chars) or (is_sec and buf_len > max_chars * 0.55)):
                chunks.append("\n\n".join(buf))
                buf = [p]
                buf_len = len(p)
            else:
                buf.append(p)
                buf_len += len(p) + 2

        if buf:
            chunks.append("\n\n".join(buf))
        return chunks

    @classmethod
    def _translate_markdown_chunk(
        cls,
        chunk_text: str,
        part_index: int,
        total_parts: int,
        paper_title: str,
        api_key: str,
        base_url: str,
        model: str,
        is_gemini: bool,
        reasoning_effort: str = "none",
        custom_system_prompt: str = "",
    ) -> str:
        system_prompt = (custom_system_prompt or "").strip() or (
            "你是顶会/顶刊级学术论文翻译专家。请将用户提供的论文原文片段，完全脱离双栏 PDF 排版束缚，"
            "按从上到下的清晰阅读顺序翻译成结构化、流畅、忠实原意的中文 Markdown 文档。\n"
            "严格要求：\n"
            "1. 使用清晰的 Markdown 标题层级：\n"
            "   - 仅在第 1 部分开头用 `# 中文标题` 给出论文标题（可附英文原题）与 `## 摘要`。\n"
            "   - 每个主要章节用 `## 一、引言` / `## 二、...` 或 `## 1. 引言` / `## 2. ...` 这样的二级标题；子章节用 `### 2.1 ...`。\n"
            "   - 如果某个片段处于章节中间接续前文，不要强行编造重复的一级标题，直接自然衔接段落或继续写对应的子章节标题。\n"
            "2. 所有数学公式、符号和变量使用标准 LaTeX 语法（行内 `$...$`，独立公式 `$$...$$`）。\n"
            "3. 关键专业术语首次出现可保留英文括号标注，例如「双降压变换器 (DSD converter)」。\n"
            "4. 忽略页眉页脚噪声，保留图表题注（如 `**图 1**：...`）和参考文献要点。\n"
            "5. 直接输出纯净 Markdown 正文，不要包裹在 ```markdown 代码块中，也不要添加任何前后寒暄说明。"
        )
        user_prompt = (
            f"论文文件：{paper_title}\n"
            f"当前进度：第 {part_index} / {total_parts} 部分\n\n"
            f"以下是原文内容，请输出对应的中文 Markdown 译文：\n\n{chunk_text}"
        )

        raw = cls._call_llm_text(
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            api_key=api_key,
            base_url=base_url,
            model=model,
            is_gemini=is_gemini,
            reasoning_effort=reasoning_effort,
            temperature=0.2,
        )

        cleaned = raw.strip()
        if cleaned.startswith("```markdown"):
            cleaned = cleaned[len("```markdown") :].strip()
        elif cleaned.startswith("```"):
            cleaned = cleaned[3:].strip()
        if cleaned.endswith("```"):
            cleaned = cleaned[:-3].strip()
        return cleaned

    @staticmethod
    def _find_first(directory: Path, patterns: list[str]) -> Optional[str]:
        if not directory.exists():
            return None
        for pat in patterns:
            matches = sorted(directory.glob(pat))
            if matches:
                return str(matches[0])
        return None

    def start_job(
        self,
        pdf_path: str,
        vault_root: str,
        mode: str = "page",
        page: Optional[int] = None,
        engine: str = "pdf2zh",
        service: str = "bing",
        hf_mirror: bool = True,
        api_config: Optional[dict] = None,
    ) -> TranslationJob:
        job_id = str(uuid.uuid4())[:12]
        job = TranslationJob(
            job_id=job_id,
            pdf_path=pdf_path,
            mode=mode,
            engine=engine,
            service=service,
            page=page,
            status="queued",
            progress=5,
            message="正在准备翻译任务...",
        )
        return self._submit(job, self._run_job, vault_root, hf_mirror, api_config or {})

    def get_job(self, job_id: str) -> Optional[TranslationJob]:
        with self._lock:
            return self.jobs.get(job_id)

    def _run_job(
        self,
        job: TranslationJob,
        vault_root: str,
        hf_mirror: bool,
        api_config: dict,
    ) -> None:
        try:
            paper_dir = self.get_paper_translation_dir(job.pdf_path, vault_root)
            if job.mode == "page" and job.page is not None:
                out_dir = paper_dir / "pages" / str(job.page)
            else:
                out_dir = paper_dir
            out_dir.mkdir(parents=True, exist_ok=True)

            job.status = "running"
            job.progress = 15

            if job.engine in ("llm-overlay", "codex-overlay", "agy-overlay"):
                self._run_llm_overlay(job, out_dir, api_config, use_codex=(job.engine == "codex-overlay"))
            else:
                self._run_pdf2zh(job, out_dir, hf_mirror, api_config)

            # Once full translation succeeds, remove redundant single-page previews to save disk space
            if job.mode == "full" and job.status == "completed":
                pages_tmp = paper_dir / "pages"
                if pages_tmp.exists():
                    shutil.rmtree(pages_tmp, ignore_errors=True)

        except Exception as exc:
            job.status = "error"
            job.message = f"翻译失败: {exc}"

    def _run_pdf2zh(
        self,
        job: TranslationJob,
        out_dir: Path,
        hf_mirror: bool,
        api_config: dict,
    ) -> None:
        stem = Path(job.pdf_path).stem
        # pdf2zh chooses its own names. Publish the outputs only after the job succeeds.
        with tempfile.TemporaryDirectory(prefix=".pdf2zh-", dir=out_dir) as staging_dir:
            staging = Path(staging_dir)
            self._generate_pdf2zh(job, staging, hf_mirror, api_config)
            paths: dict[str, Optional[str]] = {"mono": None, "dual": None}
            for kind in paths:
                generated = self._find_artifact(staging, stem, kind, "pdf")
                if generated:
                    target = out_dir / f"{kind}-{stem}.pdf"
                    Path(generated).replace(target)
                    paths[kind] = str(target)
            if not any(paths.values()):
                raise RuntimeError("pdf2zh 运行完成但未找到生成的译文 PDF 文件。")

        job.mono_path = paths["mono"]
        job.dual_path = paths["dual"]
        job.progress = 100
        job.status = "completed"
        job.message = "翻译完成"

    def _generate_pdf2zh(
        self,
        job: TranslationJob,
        out_dir: Path,
        hf_mirror: bool,
        api_config: dict,
    ) -> None:
        base_cmd = find_pdf2zh_command()
        if not base_cmd:
            raise RuntimeError("未找到 pdf2zh 模块，请检查内置 Python 环境或切换为快速 LLM 双语引擎。")

        env = os.environ.copy()
        if hf_mirror:
            env["HF_ENDPOINT"] = "https://hf-mirror.com"

        # In portable or custom data directory mode, keep ALL pdf2zh / babeldoc / HuggingFace caches
        # strictly inside <PAPERSTUDIO_DATA_DIR> so ZERO files are written to C:\Users\<user>\.cache!
        portable_data_dir = env.get("PAPERSTUDIO_DATA_DIR", "").strip()
        portable_mode = env.get("PAPERSTUDIO_DATA_MODE", "system").strip()
        if portable_data_dir and portable_mode != "system":
            cache_root = Path(portable_data_dir) / ".cache"
            config_root = Path(portable_data_dir) / ".config"
            cache_root.mkdir(parents=True, exist_ok=True)
            config_root.mkdir(parents=True, exist_ok=True)
            env["USERPROFILE"] = portable_data_dir
            env["HOME"] = portable_data_dir
            env["XDG_CACHE_HOME"] = str(cache_root)
            env["XDG_CONFIG_HOME"] = str(config_root)
            env["HF_HOME"] = str(cache_root / "huggingface")
            env["HUGGINGFACE_HUB_CACHE"] = str(cache_root / "huggingface" / "hub")
            env["BABELDOC_CACHE_DIR"] = str(cache_root / "babeldoc")

        # Inject API credentials if configured
        if api_config.get("deepseekApiKey"):
            env["DEEPSEEK_API_KEY"] = api_config["deepseekApiKey"]
            if api_config.get("deepseekModel"):
                env["DEEPSEEK_MODEL"] = api_config["deepseekModel"]
        if api_config.get("geminiApiKey"):
            env["GEMINI_API_KEY"] = api_config["geminiApiKey"]
            if api_config.get("geminiModel"):
                env["GEMINI_MODEL"] = api_config["geminiModel"]
        if api_config.get("openaiApiKey"):
            env["OPENAI_API_KEY"] = api_config["openaiApiKey"]
            if api_config.get("openaiBaseUrl"):
                env["OPENAI_BASE_URL"] = api_config["openaiBaseUrl"]
            if api_config.get("openaiModel"):
                env["OPENAI_MODEL"] = api_config["openaiModel"]

        # Map pdf2zh service string
        service_arg = job.service or "bing"
        if service_arg == "deepseek" and api_config.get("deepseekModel"):
            service_arg = f"deepseek:{api_config['deepseekModel']}"
        elif service_arg == "gemini" and api_config.get("geminiModel"):
            service_arg = f"gemini:{api_config['geminiModel']}"
        elif service_arg == "openai" and api_config.get("openaiModel"):
            service_arg = f"openai:{api_config['openaiModel']}"

        cmd = [
            *base_cmd,
            job.pdf_path,
            "-o",
            str(out_dir),
            "-li",
            "en",
            "-lo",
            "zh",
            "-s",
            service_arg,
        ]
        if job.mode == "page" and job.page is not None:
            cmd.extend(["-p", str(job.page)])
            job.message = f"pdf2zh 正在翻译第 {job.page} 页（首次运行需加载版面模型）..."
        else:
            job.message = "pdf2zh 正在后台翻译整篇论文（保真公式与双栏排版）..."

        job.progress = 25

        creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=env,
            creationflags=creationflags,
        )

        last_lines: list[str] = []
        assert proc.stdout is not None
        active_dl_name = "pdf2zh 版面识别模型"
        for line in proc.stdout:
            clean = line.strip()
            if clean:
                last_lines.append(clean)
                if len(last_lines) > 25:
                    last_lines.pop(0)
                lower = clean.lower()
                m_file = re.search(r"([A-Za-z0-9._-]+\.(?:onnx|pt|bin|ttf|otf|json|zip|safetensors))", clean)
                if m_file:
                    active_dl_name = m_file.group(1)

                # Detect HuggingFace / BabelDOC / tqdm download lines (e.g. "model.onnx: 42%|...| 16.4M/39.0M [.., 5.12MB/s]")
                is_dl_line = (
                    "downloading" in lower
                    or "fetching" in lower
                    or bool(re.search(r"\b\d+(?:\.\d+)?\s*[KMGT]?B/s\b", clean, re.I))
                    or (m_file is not None and "%" in clean)
                )
                if is_dl_line:
                    m_pct = re.search(r"(\d{1,3})\s*%", clean)
                    m_spd = re.search(r"(\d+(?:\.\d+)?\s*[KMGT]?i?B/s)", clean, re.I)
                    m_xfer = re.search(r"(\d+(?:\.\d+)?\s*[KMGT]?i?B?\s*/\s*\d+(?:\.\d+)?\s*[KMGT]?i?B?)", clean, re.I)
                    dl_pct = min(100, int(m_pct.group(1))) if m_pct else None
                    job.download_info = {
                        "resource": active_dl_name,
                        "percent": dl_pct,
                        "speedText": m_spd.group(1) if m_spd else None,
                        "transferredText": m_xfer.group(1) if m_xfer else None,
                    }
                    job.message = f"正在下载模型: {active_dl_name}" + (f" ({dl_pct}%)" if dl_pct is not None else "")
                elif "%" in clean:
                    job.download_info = None
                    job.message = f"pdf2zh 进度: {clean[:90]}"
                    if job.progress < 85:
                        job.progress += 2

        job.download_info = None
        ret = proc.wait()
        if ret != 0:
            tail = " | ".join(last_lines[-4:])
            raise RuntimeError(f"pdf2zh 退出码 {ret}: {tail}")

    def _run_llm_overlay(
        self,
        job: TranslationJob,
        out_dir: Path,
        api_config: dict,
        use_codex: bool = False,
    ) -> None:
        """Fast PyMuPDF + LLM / Codex CLI bilingual overlay translator."""
        codex_effort = api_config.get("codexTranslateEffort") or "low"
        use_agy = job.engine == "agy-overlay"
        if not use_agy and not use_codex:
            api_key, base_url, model, is_gemini = self._resolve_llm_config(api_config)
        if use_codex:
            if not find_codex_executable():
                raise RuntimeError(CODEX_MISSING_MSG)
        elif not use_agy and not api_key:
            raise RuntimeError("快速 LLM 双语引擎需要先在设置中填写 DeepSeek / Gemini / OpenAI API Key。")

        src_doc = pymupdf.open(job.pdf_path)
        total_pages = len(src_doc)
        if job.mode == "page" and job.page is not None:
            target_pages = [max(0, min(total_pages - 1, job.page - 1))]
        else:
            target_pages = list(range(total_pages))

        mono_doc = pymupdf.open()
        dual_doc = pymupdf.open()

        label = "AGY CLI" if use_agy else "Codex CLI" if use_codex else "快速 LLM"
        font_css = self._get_cjk_css()

        for idx, pno in enumerate(target_pages):
            job.progress = 20 + int((idx / max(1, len(target_pages))) * 70)
            job.message = f"{label} 引擎正在翻译第 {pno + 1} 页 ({idx + 1}/{len(target_pages)})..."

            # Build single-page copy for mono
            mono_doc.insert_pdf(src_doc, from_page=pno, to_page=pno)
            mpage = mono_doc[-1]

            blocks = mpage.get_text("blocks")
            # Filter meaningful prose blocks (skip tiny labels/page numbers/pure formulas)
            text_blocks = []
            for b in blocks:
                x0, y0, x1, y1, text, block_no, block_type = b
                if block_type != 0:
                    continue
                cleaned = " ".join(text.split())
                if len(cleaned) < 20:
                    continue
                # Skip if mostly non-alphabetic (likely pure formula/table numbers)
                alpha_count = sum(1 for c in cleaned if c.isalpha())
                if alpha_count < 10:
                    continue
                text_blocks.append((pymupdf.Rect(x0, y0, x1, y1), cleaned))

            if text_blocks:
                if use_codex or use_agy:
                    translated_list = self._translate_blocks_batch_cli(
                        [t for _, t in text_blocks],
                        use_agy=use_agy, model=api_config.get("agyOverlayModel") or api_config.get("agyModel"),
                        effort=codex_effort,
                    )
                else:
                    translated_list = self._translate_blocks_batch(
                        [t for _, t in text_blocks],
                        api_key=api_key,
                        base_url=base_url,
                        model=model,
                        is_gemini=is_gemini,
                    )
                for (rect, _orig), zh_text in zip(text_blocks, translated_list):
                    if not zh_text.strip():
                        continue
                    mpage.add_redact_annot(rect, fill=(1, 1, 1))
                mpage.apply_redactions(images=pymupdf.PDF_REDACT_IMAGE_NONE)

                for (rect, _orig), zh_text in zip(text_blocks, translated_list):
                    if not zh_text.strip():
                        continue
                    safe_html = (
                        zh_text.replace("&", "&amp;")
                        .replace("<", "&lt;")
                        .replace(">", "&gt;")
                    )
                    html = f"<div style='font-size:8.5pt;line-height:1.35;color:#111;'>{safe_html}</div>"
                    mpage.insert_htmlbox(rect, html, css=font_css)

            # Dual doc: interleave original + translated
            dual_doc.insert_pdf(src_doc, from_page=pno, to_page=pno)
            dual_doc.insert_pdf(mono_doc, from_page=len(mono_doc) - 1, to_page=len(mono_doc) - 1)

        stem = Path(job.pdf_path).stem
        mono_out = out_dir / f"mono-{stem}.pdf"
        dual_out = out_dir / f"dual-{stem}.pdf"
        mono_doc.save(str(mono_out), garbage=3, deflate=True)
        dual_doc.save(str(dual_out), garbage=3, deflate=True)
        mono_doc.close()
        dual_doc.close()
        src_doc.close()

        job.mono_path = str(mono_out)
        job.dual_path = str(dual_out)
        job.progress = 100
        job.status = "completed"
        job.message = f"{label} 双语翻译完成"

    @staticmethod
    def _get_cjk_css() -> str:
        # Try standard Windows Microsoft YaHei or SimSun font for clean Chinese rendering
        for fp in (
            r"C:\Windows\Fonts\msyh.ttc",
            r"C:\Windows\Fonts\simsun.ttc",
            r"C:\Windows\Fonts\simhei.ttf",
        ):
            if os.path.exists(fp):
                uri = Path(fp).as_posix()
                return f"@font-face {{ font-family: 'CJK'; src: url('{uri}'); }} body, div {{ font-family: 'CJK', sans-serif; }}"
        return "body, div { font-family: sans-serif; }"

    @staticmethod
    def _translate_blocks_batch(
        texts: list[str],
        api_key: str,
        base_url: str,
        model: str,
        is_gemini: bool,
    ) -> list[str]:
        numbered = "\n".join([f"[[{i}]] {t}" for i, t in enumerate(texts)])
        system_prompt = (
            "你是专业学术论文翻译专家。将用户提供的英文学术段落逐条翻译为精准、流畅的中文。"
            "严格保留每条开头的 [[编号]] 标记，保留专业术语与公式变量，不要输出任何额外解释。"
        )

        with httpx.Client(timeout=90.0) as client:
            if is_gemini:
                url = f"{base_url}/v1beta/models/{model}:generateContent?key={api_key}"
                resp = client.post(
                    url,
                    json={
                        "systemInstruction": {"parts": [{"text": system_prompt}]},
                        "contents": [{"parts": [{"text": numbered}]}],
                        "generationConfig": {"temperature": 0.2},
                    },
                )
                resp.raise_for_status()
                data = resp.json()
                raw = data["candidates"][0]["content"]["parts"][0]["text"]
            else:
                endpoint = base_url if base_url.endswith("/chat/completions") else (
                    f"{base_url}/chat/completions" if base_url.endswith("/v1") else f"{base_url}/v1/chat/completions"
                )
                resp = client.post(
                    endpoint,
                    headers={
                        "Authorization": f"Bearer {api_key}",
                        "Content-Type": "application/json",
                    },
                    json={
                        "model": model,
                        "temperature": 0.2,
                        "messages": [
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": numbered},
                        ],
                    },
                )
                resp.raise_for_status()
                data = resp.json()
                raw = data["choices"][0]["message"]["content"]

        # Parse [[i]] markers
        results = [""] * len(texts)
        current_idx: Optional[int] = None
        buf: list[str] = []

        def flush() -> None:
            if current_idx is not None and 0 <= current_idx < len(results):
                results[current_idx] = " ".join(buf).strip()

        for line in raw.splitlines():
            stripped = line.strip()
            if stripped.startswith("[[") and "]]" in stripped:
                end = stripped.index("]]")
                idx_str = stripped[2:end]
                if idx_str.isdigit():
                    flush()
                    current_idx = int(idx_str)
                    buf = [stripped[end + 2 :].strip()]
                    continue
            if current_idx is not None:
                buf.append(stripped)
        flush()

        # Fallback if model didn't follow markers strictly
        for i in range(len(results)):
            if not results[i]:
                results[i] = texts[i]
        return results

    @classmethod
    def _translate_blocks_batch_cli(cls, texts: list[str], effort: str = "low", use_agy: bool = False, model: Optional[str] = None) -> list[str]:
        numbered = "\n".join([f"[[{i}]] {t}" for i, t in enumerate(texts)])
        prompt = (
            "你是专业学术论文翻译专家。请将下方每条带 [[编号]] 的英文学术段落翻译为精准、流畅的中文。\n"
            "严格保留每条开头的 [[编号]] 标记，保留专业术语与公式变量，不要调用任何工具或输出额外解释：\n\n"
            f"{numbered}"
        )
        raw = call_agy_text(prompt, model) if use_agy else cls._call_codex_cli_text(prompt, effort=effort)
        results = [""] * len(texts)
        current_idx: Optional[int] = None
        buf: list[str] = []

        def flush() -> None:
            if current_idx is not None and 0 <= current_idx < len(results):
                results[current_idx] = " ".join(buf).strip()

        for line in raw.splitlines():
            stripped = line.strip()
            if stripped.startswith("[[") and "]]" in stripped:
                end = stripped.index("]]")
                idx_str = stripped[2:end]
                if idx_str.isdigit():
                    flush()
                    current_idx = int(idx_str)
                    buf = [stripped[end + 2 :].strip()]
                    continue
            if current_idx is not None:
                buf.append(stripped)
        flush()

        for i in range(len(results)):
            if not results[i]:
                results[i] = texts[i]
        return results

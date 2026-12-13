# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Bob Brown

from __future__ import annotations

import argparse
import base64
import hmac
import html as html_lib
import os
import re
import shutil
import tempfile
import time
from pathlib import Path
from typing import List, Optional

import pymupdf
import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from translator import TranslationManager, compute_sha256, find_pdf2zh_executable

app = FastAPI(title="PaperStudio Python Sidecar", version="0.1.0")

# Security: Require per-launch cryptographic token from Electron main process & do NOT enable wildcard CORS
SIDECAR_AUTH_TOKEN = os.environ.get("PAPERSTUDIO_SIDECAR_TOKEN", "").strip()


@app.middleware("http")
async def verify_sidecar_token(request: Request, call_next):
    # Reject cross-origin browser requests unconditionally
    if request.headers.get("origin"):
        return JSONResponse(status_code=403, content={"detail": "Cross-origin requests are forbidden"})
    if SIDECAR_AUTH_TOKEN:
        provided = request.headers.get("x-paperstudio-token", "")
        if not provided or not hmac.compare_digest(provided, SIDECAR_AUTH_TOKEN):
            return JSONResponse(status_code=401, content={"detail": "Unauthorized sidecar request"})
    return await call_next(request)


def _assert_safe_pdf_path(pdf_path: str) -> str:
    resolved = os.path.realpath(pdf_path)
    if not os.path.isfile(resolved) or not resolved.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Invalid PDF file path")
    return resolved

translator_mgr = TranslationManager()

# Pure in-memory undo/redo stacks per PDF (zero hidden files on disk, max 15 steps)
PDF_UNDO_STACK: dict[str, list[bytes]] = {}
PDF_REDO_STACK: dict[str, list[bytes]] = {}
MAX_UNDO_STEPS = 15


def _push_undo_snapshot(pdf_path: str) -> None:
    key = os.path.abspath(pdf_path).lower()
    try:
        raw = Path(pdf_path).read_bytes()
    except OSError:
        return
    stack = PDF_UNDO_STACK.setdefault(key, [])
    stack.append(raw)
    if len(stack) > MAX_UNDO_STEPS:
        stack.pop(0)
    PDF_REDO_STACK[key] = []


def _safe_write_pdf_bytes(pdf_path: str, data: bytes) -> None:
    """Write PDF bytes directly without ever creating tmp*.pdf junk files inside the user's paper folder."""
    try:
        with open(pdf_path, "wb") as f:
            f.write(data)
    except PermissionError:
        raise HTTPException(
            status_code=423,
            detail="无法保存：该 PDF 正被其他程序（如 Adobe Acrobat / Edge）打开占用，请先关闭后再试。",
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"写入 PDF 失败: {exc}")


class NormRect(BaseModel):
    x: float
    y: float
    w: float
    h: float


class PdfPathReq(BaseModel):
    pdfPath: str


class CropReq(BaseModel):
    pdfPath: str
    page: int  # 1-based
    rect: NormRect
    dpi: int = 240
    saveDir: Optional[str] = None
    vaultRoot: Optional[str] = None


class TextBlocksReq(BaseModel):
    pdfPath: str
    page: int  # 1-based


class EditLineItem(BaseModel):
    rect: NormRect
    newText: str
    newHtml: Optional[str] = None
    fontSize: float = 10.0
    color: str = "#111111"
    fontFamily: str = "serif"
    bold: bool = False
    italic: bool = False


class EditLinesReq(BaseModel):
    pdfPath: str
    page: int  # 1-based
    lines: List[EditLineItem]
    vaultRoot: Optional[str] = None


class EditTextReq(BaseModel):
    pdfPath: str
    page: int  # 1-based
    rect: NormRect
    newText: str
    newHtml: Optional[str] = None
    fontSize: float = 10.0
    lineHeightPt: Optional[float] = None
    textIndentPt: float = 0.0
    color: str = "#111111"
    fontFamily: str = "serif"
    textAlign: str = "left"
    bold: bool = False
    italic: bool = False
    vaultRoot: Optional[str] = None


class AnnotationWriteItem(BaseModel):
    page: int
    type: str  # highlight | underline | note
    color: str
    rects: List[NormRect]
    comment: Optional[str] = None


class WriteAnnotationsReq(BaseModel):
    pdfPath: str
    annotations: List[AnnotationWriteItem]
    vaultRoot: Optional[str] = None


class TranslateStartReq(BaseModel):
    pdfPath: str
    vaultRoot: str
    mode: str = "page"  # page | full
    page: Optional[int] = None
    engine: str = "pdf2zh"  # pdf2zh | llm-overlay
    service: str = "bing"
    hfMirror: bool = True
    apiConfig: Optional[dict] = None


class TranslateCacheReq(BaseModel):
    pdfPath: str
    vaultRoot: str


def _hex_to_rgb01(hex_color: str) -> tuple[float, float, float]:
    s = hex_color.lstrip("#")
    if len(s) != 6:
        return (0.1, 0.1, 0.1)
    return (
        int(s[0:2], 16) / 255.0,
        int(s[2:4], 16) / 255.0,
        int(s[4:6], 16) / 255.0,
    )


COLOR_MAP = {
    "yellow": (1.0, 0.92, 0.23),
    "green": (0.4, 0.88, 0.48),
    "blue": (0.38, 0.72, 1.0),
    "pink": (1.0, 0.52, 0.72),
    "purple": (0.72, 0.54, 1.0),
}


@app.get("/health")
def health():
    pdf2zh_bin = find_pdf2zh_executable()
    return {
        "ok": True,
        "pymupdf": pymupdf.__doc__[:40] if pymupdf.__doc__ else "installed",
        "pdf2zh_available": pdf2zh_bin is not None,
        "pdf2zh_bin": pdf2zh_bin,
        "translation_jobs_available": True,
    }


@app.post("/pdf/meta")
def pdf_meta(req: PdfPathReq):
    if not os.path.exists(req.pdfPath):
        raise HTTPException(status_code=404, detail="PDF file not found")
    doc = pymupdf.open(req.pdfPath)
    meta = doc.metadata or {}
    toc = doc.get_toc() or []
    outline = [{"level": item[0], "title": item[1], "page": item[2]} for item in toc]
    page_count = len(doc)
    doc.close()
    return {
        "page_count": page_count,
        "title": meta.get("title") or Path(req.pdfPath).stem,
        "author": meta.get("author") or "",
        "subject": meta.get("subject") or "",
        "outline": outline,
        "sha256": compute_sha256(req.pdfPath),
    }


@app.post("/pdf/crop")
def pdf_crop(req: CropReq):
    if not os.path.exists(req.pdfPath):
        raise HTTPException(status_code=404, detail="PDF file not found")
    doc = pymupdf.open(req.pdfPath)
    pidx = max(0, min(len(doc) - 1, req.page - 1))
    page = doc[pidx]
    pw, ph = page.rect.width, page.rect.height

    x0 = max(0.0, req.rect.x * pw)
    y0 = max(0.0, req.rect.y * ph)
    x1 = min(pw, (req.rect.x + req.rect.w) * pw)
    y1 = min(ph, (req.rect.y + req.rect.h) * ph)
    clip = pymupdf.Rect(x0, y0, x1, y1)

    if clip.is_empty or clip.width < 2 or clip.height < 2:
        doc.close()
        raise HTTPException(status_code=400, detail="Crop region too small")

    pix = page.get_pixmap(clip=clip, dpi=req.dpi)
    png_bytes = pix.tobytes("png")
    b64 = "data:image/png;base64," + base64.b64encode(png_bytes).decode("ascii")

    extracted_text = page.get_text("text", clip=clip).strip()
    full_page_text = page.get_text("text").strip()
    context_text = full_page_text[:1800]

    saved_rel: Optional[str] = None
    if req.saveDir:
        save_path = Path(req.saveDir)
        save_path.mkdir(parents=True, exist_ok=True)
        fname = f"crop_p{req.page}_{int(time.time() * 1000)}.png"
        full_out = save_path / fname
        full_out.write_bytes(png_bytes)
        if req.vaultRoot:
            try:
                saved_rel = full_out.relative_to(Path(req.vaultRoot)).as_posix()
            except ValueError:
                saved_rel = str(full_out)
        else:
            saved_rel = str(full_out)

    doc.close()
    return {
        "imageBase64": b64,
        "extractedText": extracted_text,
        "contextText": context_text,
        "page": req.page,
        "savedRelativePath": saved_rel,
    }


def _detect_font_family(font_names: list[str]) -> str:
    joined = " ".join(font_names).lower()
    if any(k in joined for k in ("cour", "mono", "consola", "cmtt", "inconsolata")):
        return "mono"
    if any(k in joined for k in ("helv", "arial", "sans", "calibri", "sfss", "roboto", "inter")):
        return "sans"
    return "serif"


def _build_rich_pdf_css(font_family: str) -> str:
    """Build @font-face CSS using real Windows Times New Roman / Arial + CJK fallback for crisp MuPDF rendering."""
    rules: list[str] = []

    def add_face(name: str, win_path: str, weight: str = "normal", style: str = "normal") -> bool:
        if os.path.exists(win_path):
            uri = Path(win_path).as_posix()
            rules.append(
                f"@font-face {{ font-family: '{name}'; src: url('{uri}'); font-weight: {weight}; font-style: {style}; }}"
            )
            return True
        return False

    add_face("PaperSerif", r"C:\Windows\Fonts\times.ttf", "normal", "normal")
    add_face("PaperSerif", r"C:\Windows\Fonts\timesbd.ttf", "bold", "normal")
    add_face("PaperSerif", r"C:\Windows\Fonts\timesi.ttf", "normal", "italic")
    add_face("PaperSerif", r"C:\Windows\Fonts\timesbi.ttf", "bold", "italic")

    add_face("PaperSans", r"C:\Windows\Fonts\arial.ttf", "normal", "normal")
    add_face("PaperSans", r"C:\Windows\Fonts\arialbd.ttf", "bold", "normal")
    add_face("PaperSans", r"C:\Windows\Fonts\ariali.ttf", "normal", "italic")
    add_face("PaperSans", r"C:\Windows\Fonts\arialbi.ttf", "bold", "italic")

    add_face("PaperMono", r"C:\Windows\Fonts\consola.ttf", "normal", "normal")
    add_face("PaperMono", r"C:\Windows\Fonts\consolab.ttf", "bold", "normal")

    cjk_added = add_face("PaperCJK", r"C:\Windows\Fonts\simsun.ttc", "normal", "normal")
    if not cjk_added:
        add_face("PaperCJK", r"C:\Windows\Fonts\msyh.ttc", "normal", "normal")

    if font_family == "sans":
        stack = "'PaperSans', 'PaperCJK', sans-serif"
    elif font_family == "mono":
        stack = "'PaperMono', 'PaperCJK', monospace"
    else:
        stack = "'PaperSerif', 'PaperCJK', serif"

    rules.append(f"body, div, p, span {{ font-family: {stack}; margin: 0; padding: 0; }}")
    return "\n".join(rules)


@app.post("/pdf/text-blocks")
def pdf_text_blocks(req: TextBlocksReq):
    """Extract clean, paragraph-aware rich-text blocks (splitting headings from body and preserving inline styles)."""
    if not os.path.exists(req.pdfPath):
        raise HTTPException(status_code=404, detail="PDF file not found")
    doc = pymupdf.open(req.pdfPath)
    pidx = max(0, min(len(doc) - 1, req.page - 1))
    page = doc[pidx]
    pw, ph = page.rect.width, page.rect.height
    data = page.get_text("dict")
    blocks_out = []

    def emit_subblock(sub_lines: list[dict], block_idx: int, sub_idx: int) -> None:
        if not sub_lines:
            return
        x0 = min(ln["bbox"][0] for ln in sub_lines)
        y0 = min(ln["bbox"][1] for ln in sub_lines)
        x1 = max(ln["bbox"][2] for ln in sub_lines)
        y1 = max(ln["bbox"][3] for ln in sub_lines)

        sizes: list[float] = []
        fonts: list[str] = []
        color_counts: dict[int, int] = {}

        # Collect dominant style (mask signed 32-bit ARGB color to 24-bit RGB!)
        for ln in sub_lines:
            for sp in ln.get("spans", []):
                t = sp.get("text", "")
                if not t.strip():
                    continue
                sz = float(sp.get("size", 9.5))
                if len(t.strip()) == 1 and sz > 16.0 and len(sub_lines) > 1:
                    continue
                sizes.append(sz)
                fonts.append(sp.get("font", ""))
                c = int(sp.get("color", 0)) & 0xFFFFFF
                color_counts[c] = color_counts.get(c, 0) + len(t)

        if not sizes:
            for ln in sub_lines:
                for sp in ln.get("spans", []):
                    if sp.get("text", "").strip():
                        sizes.append(float(sp.get("size", 9.5)))
                        fonts.append(sp.get("font", ""))
        if not sizes:
            return

        sizes.sort()
        dom_size = round(sizes[len(sizes) // 2], 1)
        dom_color_int = max(color_counts, key=color_counts.get) if color_counts else 0
        dom_color = f"#{dom_color_int:06x}"
        font_family = _detect_font_family(fonts)

        # Build exact per-line structured items preserving EVERY line's original bbox, font size, & exact #RRGGBB span colors
        plain_parts: list[str] = []
        html_parts: list[str] = []
        lines_out: list[dict] = []

        for idx_l, ln in enumerate(sub_lines):
            lx0, ly0, lx1, ly1 = ln["bbox"]
            line_plain = ""
            line_html = ""
            line_sizes: list[float] = []
            line_colors: dict[int, int] = {}

            for sp in ln.get("spans", []):
                t = sp.get("text", "")
                if not t:
                    continue
                line_plain += t
                sp_sz = round(float(sp.get("size", dom_size)), 1)
                if t.strip():
                    line_sizes.append(sp_sz)
                sp_c_int = int(sp.get("color", 0)) & 0xFFFFFF
                if t.strip():
                    line_colors[sp_c_int] = line_colors.get(sp_c_int, 0) + len(t)
                sp_color = f"#{sp_c_int:06x}"

                esc = html_lib.escape(t)
                flags = int(sp.get("flags", 0))
                sp_font_l = sp.get("font", "").lower()
                is_bold = bool(flags & 16) or ("bold" in sp_font_l) or (".bx" in sp_font_l) or ("-bd" in sp_font_l)
                is_italic = bool(flags & 2) or ("italic" in sp_font_l) or ("oblique" in sp_font_l) or ("-it" in sp_font_l) or ("cmti" in sp_font_l)

                inner = esc
                if is_bold:
                    inner = f"<b>{inner}</b>"
                if is_italic:
                    inner = f"<i>{inner}</i>"

                styles = []
                if sp_color != dom_color:
                    styles.append(f"color:{sp_color}")
                if abs(sp_sz - dom_size) >= 1.2:
                    styles.append(f"font-size:{sp_sz}pt")
                if styles:
                    inner = f"<span style='{';'.join(styles)}'>{inner}</span>"
                line_html += inner

            cleaned_plain = line_plain.strip()
            if not cleaned_plain:
                continue

            line_dom_size = round(sorted(line_sizes)[len(line_sizes) // 2], 1) if line_sizes else dom_size
            line_dom_color_int = max(line_colors, key=line_colors.get) if line_colors else dom_color_int
            lines_out.append(
                {
                    "id": f"p{req.page}-b{block_idx}-{sub_idx}-l{idx_l}",
                    "rect": {
                        "x": max(0.0, lx0 / pw),
                        "y": max(0.0, ly0 / ph),
                        "w": min(1.0, (lx1 - lx0) / pw),
                        "h": min(1.0, (ly1 - ly0) / ph),
                    },
                    "text": cleaned_plain,
                    "html": line_html.strip(),
                    "fontSize": line_dom_size,
                    "color": f"#{line_dom_color_int:06x}",
                }
            )
            plain_parts.append(cleaned_plain)
            html_parts.append(line_html.strip())

        full_text = "\n".join(plain_parts).strip()
        full_html = "<br/>".join(html_parts).strip()
        if not full_text or not lines_out:
            return

        # Measure real line-to-line vertical pitch & first-line indent directly from PDF coordinates!
        line_pitches = []
        for idx_p in range(len(sub_lines) - 1):
            dy = sub_lines[idx_p + 1]["bbox"][1] - sub_lines[idx_p]["bbox"][1]
            if dy > dom_size * 0.7 and dy < dom_size * 2.2:
                line_pitches.append(dy)
        if line_pitches:
            line_pitches.sort()
            line_height_pt = round(line_pitches[len(line_pitches) // 2], 2)
        else:
            line_height_pt = round(dom_size * 1.12, 2)

        text_indent_pt = 0.0
        if len(sub_lines) >= 2:
            first_x0 = sub_lines[0]["bbox"][0]
            if first_x0 - x0 > 3.0 and first_x0 - x0 < (x1 - x0) * 0.25:
                text_indent_pt = round(first_x0 - x0, 1)

        text_align = "justify" if len(sub_lines) >= 3 else "left"

        blocks_out.append(
            {
                "id": f"p{req.page}-b{block_idx}-{sub_idx}",
                "page": req.page,
                "rect": {
                    "x": max(0.0, x0 / pw),
                    "y": max(0.0, y0 / ph),
                    "w": min(1.0, (x1 - x0) / pw),
                    "h": min(1.0, (y1 - y0) / ph),
                },
                "text": full_text,
                "html": full_html,
                "lines": lines_out,
                "fontSize": dom_size,
                "lineHeightPt": line_height_pt,
                "textIndentPt": text_indent_pt,
                "color": dom_color,
                "fontFamily": font_family,
                "textAlign": text_align,
            }
        )

    def line_text(ln: dict) -> str:
        return "".join(sp.get("text", "") for sp in ln.get("spans", [])).strip()

    def is_heading_line(ln: dict) -> bool:
        txt = line_text(ln)
        if len(txt) < 2 or len(txt) > 65:
            return False
        # Roman numeral or numbered ALL-CAPS IEEE heading (e.g., "I. INTRODUCTION", "II. PROPOSED METHOD")
        if re.match(r"^[IVX]+\.\s+[A-Z0-9\s\-]{3,}$", txt):
            return True
        return False

    def group_dom_size(grp: list[dict]) -> float:
        szs = [
            float(sp.get("size", 9.5))
            for ln in grp
            for sp in ln.get("spans", [])
            if sp.get("text", "").strip() and not (len(sp.get("text", "").strip()) == 1 and float(sp.get("size", 9.5)) > 16.0 and len(grp) > 1)
        ]
        if not szs:
            szs = [float(sp.get("size", 9.5)) for ln in grp for sp in ln.get("spans", []) if sp.get("text", "").strip()]
        if not szs:
            return 9.5
        szs.sort()
        return szs[len(szs) // 2]

    raw_groups: list[list[dict]] = []

    for block in data.get("blocks", []):
        if block.get("type") != 0:
            continue
        lines = [ln for ln in block.get("lines", []) if any(sp.get("text", "").strip() for sp in ln.get("spans", []))]
        if not lines:
            continue

        # Split section headings (e.g. "I. INTRODUCTION") from body lines inside the same PyMuPDF block
        current_group: list[dict] = []
        for ln in lines:
            if is_heading_line(ln):
                if current_group:
                    raw_groups.append(current_group)
                    current_group = []
                raw_groups.append([ln])
                continue

            if current_group:
                prev_ln = current_group[-1]
                prev_h = max(6.0, prev_ln["bbox"][3] - prev_ln["bbox"][1])
                v_gap = ln["bbox"][1] - prev_ln["bbox"][3]
                # Start new paragraph sub-block if there is a clear vertical gap (not drop-cap overlap)
                if v_gap > prev_h * 0.75:
                    raw_groups.append(current_group)
                    current_group = [ln]
                    continue

            current_group.append(ln)

        if current_group:
            raw_groups.append(current_group)

    # Geometric paragraph re-merge pass:
    # When a single line is rewritten via /pdf/edit-lines, PyMuPDF appends it to the end of the page stream,
    # causing page.get_text("dict") to emit it in a separate block. Re-merge vertically adjacent groups in the
    # same column that share font size & normal line spacing back into one cohesive paragraph block.
    def group_bounds(grp: list[dict]) -> tuple[float, float, float, float]:
        return (
            min(ln["bbox"][0] for ln in grp),
            min(ln["bbox"][1] for ln in grp),
            max(ln["bbox"][2] for ln in grp),
            max(ln["bbox"][3] for ln in grp),
        )

    def can_merge_groups(top_grp: list[dict], bot_grp: list[dict]) -> bool:
        if any(is_heading_line(ln) for ln in top_grp) or any(is_heading_line(ln) for ln in bot_grp):
            return False
        sz_top = group_dom_size(top_grp)
        sz_bot = group_dom_size(bot_grp)
        if abs(sz_top - sz_bot) > 1.8:
            return False

        ax0, ay0, ax1, ay1 = group_bounds(top_grp)
        bx0, by0, bx1, by1 = group_bounds(bot_grp)
        top_last = top_grp[-1]
        bot_first = bot_grp[0]

        prev_h = max(6.0, top_last["bbox"][3] - top_last["bbox"][1], sz_top)
        v_gap = bot_first["bbox"][1] - top_last["bbox"][3]
        if v_gap < -prev_h * 0.35 or v_gap > prev_h * 0.58:
            return False

        aw = max(1.0, ax1 - ax0)
        bw = max(1.0, bx1 - bx0)
        overlap = min(ax1, bx1) - max(ax0, bx0)
        if overlap < min(aw, bw) * 0.5:
            return False

        # Never merge if bottom group starts with a brand-new first-line paragraph indent
        if bot_first["bbox"][0] - ax0 > 4.0:
            return False

        # Never merge across a clearly short paragraph-ending line above (unless hyphenated)
        col_w = max(aw, bw)
        col_right = max(ax1, bx1)
        last_txt = line_text(top_last)
        if top_last["bbox"][2] < col_right - col_w * 0.22 and not last_txt.endswith("-"):
            return False

        return True

    # Sort all groups top-to-bottom, left-to-right, and iteratively merge matching adjacent column groups
    for grp in raw_groups:
        grp.sort(key=lambda ln: (ln["bbox"][1], ln["bbox"][0]))
    raw_groups.sort(key=lambda g: (min(ln["bbox"][1] for ln in g), min(ln["bbox"][0] for ln in g)))

    merged_groups: list[list[dict]] = []
    for grp in raw_groups:
        # Try attaching to the closest preceding compatible group in the same column
        attached = False
        best_idx = -1
        best_gap = 1e9
        for idx_m in range(len(merged_groups) - 1, -1, -1):
            cand = merged_groups[idx_m]
            if can_merge_groups(cand, grp):
                gap = abs(grp[0]["bbox"][1] - cand[-1]["bbox"][3])
                if gap < best_gap:
                    best_gap = gap
                    best_idx = idx_m
        if best_idx >= 0:
            merged_groups[best_idx].extend(grp)
            merged_groups[best_idx].sort(key=lambda ln: (ln["bbox"][1], ln["bbox"][0]))
            attached = True
        if not attached:
            merged_groups.append(grp)

    for g_idx, grp in enumerate(merged_groups):
        emit_subblock(grp, g_idx, 0)

    doc.close()
    return {"blocks": blocks_out}


@app.post("/pdf/edit-lines")
def pdf_edit_lines(req: EditLinesReq):
    """Lossless line-level PDF editing: redacts and rewrites ONLY modified lines while leaving untouched lines 100% original."""
    if not os.path.exists(req.pdfPath):
        raise HTTPException(status_code=404, detail="PDF file not found")
    if not req.lines:
        return {"ok": True}

    _push_undo_snapshot(req.pdfPath)
    doc = pymupdf.open(req.pdfPath)
    pidx = max(0, min(len(doc) - 1, req.page - 1))
    page = doc[pidx]
    pw, ph = page.rect.width, page.rect.height

    line_rects: list[tuple[EditLineItem, pymupdf.Rect]] = []
    for item in req.lines:
        r = pymupdf.Rect(
            item.rect.x * pw,
            item.rect.y * ph,
            (item.rect.x + item.rect.w) * pw,
            (item.rect.y + item.rect.h) * ph,
        )
        # Slightly tighten vertical redaction by 0.4pt so adjacent untouched lines' ascenders/descenders are never clipped
        redact_r = pymupdf.Rect(r.x0, r.y0 + 0.3, r.x1, max(r.y0 + 2.0, r.y1 - 0.3))
        page.add_redact_annot(redact_r, fill=(1, 1, 1))
        line_rects.append((item, r))

    page.apply_redactions(images=pymupdf.PDF_REDACT_IMAGE_NONE)

    for item, r in line_rects:
        css = _build_rich_pdf_css(item.fontFamily or "serif")
        weight = "bold" if item.bold else "normal"
        style = "italic" if item.italic else "normal"
        if item.newHtml and item.newHtml.strip():
            clean_html = re.sub(r"<(script|style|iframe|object)[^>]*>[\s\S]*?</\1>", "", item.newHtml, flags=re.I)
            body_inner = clean_html
        else:
            body_inner = html_lib.escape(item.newText)

        draw_r = pymupdf.Rect(max(0.0, r.x0 - 0.5), max(0.0, r.y0 - 0.5), min(pw, r.x1 + 4.0), min(ph, r.y1 + 4.0))
        html = (
            f"<div style='font-size:{item.fontSize}pt;line-height:1.08;color:{item.color};"
            f"font-weight:{weight};font-style:{style};'>{body_inner}</div>"
        )
        page.insert_htmlbox(draw_r, html, css=css)

    try:
        out_bytes = doc.tobytes(garbage=3, deflate=True)
    finally:
        doc.close()
    _safe_write_pdf_bytes(req.pdfPath, out_bytes)

    return {"ok": True}


@app.post("/pdf/edit-text")
def pdf_edit_text(req: EditTextReq):
    """Word/Acrobat-style in-place PDF rich-text block revision via PyMuPDF redact + insert_htmlbox."""
    if not os.path.exists(req.pdfPath):
        raise HTTPException(status_code=404, detail="PDF file not found")

    _push_undo_snapshot(req.pdfPath)
    doc = pymupdf.open(req.pdfPath)
    pidx = max(0, min(len(doc) - 1, req.page - 1))
    page = doc[pidx]
    pw, ph = page.rect.width, page.rect.height

    rect = pymupdf.Rect(
        req.rect.x * pw,
        req.rect.y * ph,
        (req.rect.x + req.rect.w) * pw,
        (req.rect.y + req.rect.h) * ph,
    )
    # Slightly expand rect vertically/horizontally so reflowed lines never clip
    draw_rect = pymupdf.Rect(max(0, rect.x0 - 0.5), max(0, rect.y0 - 1.0), min(pw, rect.x1 + 2.0), min(ph, rect.y1 + 6.0))

    page.add_redact_annot(rect, fill=(1, 1, 1))
    page.apply_redactions(images=pymupdf.PDF_REDACT_IMAGE_NONE)

    css = _build_rich_pdf_css(req.fontFamily or "serif")
    weight = "bold" if req.bold else "normal"
    style = "italic" if req.italic else "normal"

    if req.newHtml and req.newHtml.strip():
        # Strip any unsafe tags while keeping rich inline formatting (span, b, strong, i, em, u, font, br, div, p)
        clean_html = re.sub(r"<(script|style|iframe|object)[^>]*>[\s\S]*?</\1>", "", req.newHtml, flags=re.I)
        body_inner = clean_html
    else:
        body_inner = html_lib.escape(req.newText).replace("\n", "<br/>")

    lh_css = f"{req.lineHeightPt}pt" if req.lineHeightPt else "1.12"
    indent_css = f"{req.textIndentPt}pt" if req.textIndentPt and req.textIndentPt > 0 else "0"
    html = (
        f"<div style='font-size:{req.fontSize}pt;line-height:{lh_css};text-indent:{indent_css};"
        f"color:{req.color};font-weight:{weight};font-style:{style};text-align:{req.textAlign};'>{body_inner}</div>"
    )
    page.insert_htmlbox(draw_rect, html, css=css)

    try:
        out_bytes = doc.tobytes(garbage=3, deflate=True)
    finally:
        doc.close()
    _safe_write_pdf_bytes(req.pdfPath, out_bytes)

    return {"ok": True}


def _rgb01_to_color_name(rgb: list[float] | tuple[float, ...] | None) -> str:
    if not rgb or len(rgb) < 3:
        return "yellow"
    r, g, b = rgb[0], rgb[1], rgb[2]
    best_name = "yellow"
    best_dist = 999.0
    for name, (cr, cg, cb) in COLOR_MAP.items():
        d = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2
        if d < best_dist:
            best_dist = d
            best_name = name
    return best_name


@app.post("/pdf/undo")
def pdf_undo(req: PdfPathReq):
    if not os.path.exists(req.pdfPath):
        raise HTTPException(status_code=404, detail="PDF file not found")
    key = os.path.abspath(req.pdfPath).lower()
    stack = PDF_UNDO_STACK.get(key) or []
    if not stack:
        return {"ok": False, "canUndo": False, "canRedo": bool(PDF_REDO_STACK.get(key))}
    current_bytes = Path(req.pdfPath).read_bytes()
    prev_bytes = stack.pop()
    redo_stack = PDF_REDO_STACK.setdefault(key, [])
    redo_stack.append(current_bytes)
    if len(redo_stack) > MAX_UNDO_STEPS:
        redo_stack.pop(0)
    _safe_write_pdf_bytes(req.pdfPath, prev_bytes)
    return {"ok": True, "canUndo": len(stack) > 0, "canRedo": len(redo_stack) > 0}


@app.post("/pdf/redo")
def pdf_redo(req: PdfPathReq):
    if not os.path.exists(req.pdfPath):
        raise HTTPException(status_code=404, detail="PDF file not found")
    key = os.path.abspath(req.pdfPath).lower()
    redo_stack = PDF_REDO_STACK.get(key) or []
    if not redo_stack:
        return {"ok": False, "canUndo": bool(PDF_UNDO_STACK.get(key)), "canRedo": False}
    current_bytes = Path(req.pdfPath).read_bytes()
    next_bytes = redo_stack.pop()
    undo_stack = PDF_UNDO_STACK.setdefault(key, [])
    undo_stack.append(current_bytes)
    if len(undo_stack) > MAX_UNDO_STEPS:
        undo_stack.pop(0)
    _safe_write_pdf_bytes(req.pdfPath, next_bytes)
    return {"ok": True, "canUndo": len(undo_stack) > 0, "canRedo": len(redo_stack) > 0}


@app.post("/pdf/read-annotations")
def pdf_read_annotations(req: PdfPathReq):
    """Read existing embedded PDF highlight/underline/text annotations (Edge/Acrobat/previous saves)."""
    if not os.path.exists(req.pdfPath):
        raise HTTPException(status_code=404, detail="PDF file not found")
    doc = pymupdf.open(req.pdfPath)
    out = []
    for p_idx in range(len(doc)):
        page = doc[p_idx]
        pw, ph = page.rect.width, page.rect.height
        if pw <= 0 or ph <= 0:
            continue
        annots = list(page.annots() or [])
        for a_idx, annot in enumerate(annots):
            atype_num = annot.type[0]
            # 8 = Highlight, 9 = Underline, 0 = Text(Note)
            if atype_num not in (8, 9, 0):
                continue
            kind = "highlight" if atype_num == 8 else ("underline" if atype_num == 9 else "note")
            rects = []
            verts = annot.vertices
            if verts and len(verts) >= 4:
                for i in range(0, len(verts) - 3, 4):
                    quad = verts[i : i + 4]
                    xs = [pt[0] for pt in quad]
                    ys = [pt[1] for pt in quad]
                    x0, x1 = max(0.0, min(xs)), min(pw, max(xs))
                    y0, y1 = max(0.0, min(ys)), min(ph, max(ys))
                    if x1 > x0 and y1 > y0:
                        rects.append({"x": x0 / pw, "y": y0 / ph, "w": (x1 - x0) / pw, "h": (y1 - y0) / ph})
            if not rects:
                r = annot.rect
                rects.append(
                    {
                        "x": max(0.0, r.x0 / pw),
                        "y": max(0.0, r.y0 / ph),
                        "w": min(1.0, r.width / pw),
                        "h": min(1.0, r.height / ph),
                    }
                )
            extracted = page.get_text("text", clip=annot.rect).strip()
            colors = annot.colors or {}
            stroke_or_fill = colors.get("stroke") or colors.get("fill")
            color_name = _rgb01_to_color_name(stroke_or_fill)
            info = annot.info or {}
            comment = (info.get("content") or "").strip() or None
            out.append(
                {
                    "id": f"pdf_ann_{p_idx + 1}_{a_idx}",
                    "pdfPath": req.pdfPath,
                    "page": p_idx + 1,
                    "type": kind,
                    "color": color_name,
                    "rects": rects,
                    "selectedText": extracted,
                    "comment": comment,
                    "createdAt": "",
                    "updatedAt": "",
                }
            )
    doc.close()
    return {"annotations": out}


@app.post("/pdf/write-annotations")
@app.post("/pdf/sync-annotations")
def pdf_write_annotations(req: WriteAnnotationsReq):
    """Sync highlight/underline/note annotations directly into standard PDF annotations (removes deleted ones too)."""
    if not os.path.exists(req.pdfPath):
        raise HTTPException(status_code=404, detail="PDF file not found")

    _push_undo_snapshot(req.pdfPath)
    doc = pymupdf.open(req.pdfPath)

    # Clear existing highlight (8), underline (9), and text note (0) annotations so deletions take effect cleanly
    for page in doc:
        to_delete = [a for a in (page.annots() or []) if a.type[0] in (8, 9, 0)]
        for a in to_delete:
            page.delete_annot(a)

    for ann in req.annotations:
        pidx = max(0, min(len(doc) - 1, ann.page - 1))
        page = doc[pidx]
        pw, ph = page.rect.width, page.rect.height
        rgb = COLOR_MAP.get(ann.color, COLOR_MAP["yellow"])

        quads = [
            pymupdf.Rect(r.x * pw, r.y * ph, (r.x + r.w) * pw, (r.y + r.h) * ph)
            for r in ann.rects
            if r.w > 0 and r.h > 0
        ]
        if not quads:
            continue

        if ann.type == "underline":
            a = page.add_underline_annot(quads)
            a.set_colors(stroke=rgb)
            if ann.comment:
                a.set_info(content=ann.comment)
            a.update()
        elif ann.type == "note":
            pt = pymupdf.Point(quads[0].x0, quads[0].y0)
            a = page.add_text_annot(pt, ann.comment or "Note")
            a.set_colors(stroke=rgb)
            a.update()
        else:
            a = page.add_highlight_annot(quads)
            a.set_colors(stroke=rgb)
            if ann.comment:
                a.set_info(content=ann.comment)
            a.update()

    try:
        out_bytes = doc.tobytes(garbage=3, deflate=True)
    finally:
        doc.close()
    _safe_write_pdf_bytes(req.pdfPath, out_bytes)

    return {"ok": True}


@app.post("/translate/start")
def translate_start(req: TranslateStartReq):
    if not os.path.exists(req.pdfPath):
        raise HTTPException(status_code=404, detail="PDF file not found")
    job = translator_mgr.start_job(
        pdf_path=req.pdfPath,
        vault_root=req.vaultRoot,
        mode=req.mode,
        page=req.page,
        engine=req.engine,
        service=req.service,
        hf_mirror=req.hfMirror,
        api_config=req.apiConfig,
    )
    return job.to_dict()


@app.get("/translate/status/{job_id}")
def translate_status(job_id: str):
    job = translator_mgr.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Translation job not found")
    return job.to_dict()


@app.post("/translate/cache")
def translate_cache(req: TranslateCacheReq):
    if not os.path.exists(req.pdfPath):
        raise HTTPException(status_code=404, detail="PDF file not found")
    return translator_mgr.get_cache_info(req.pdfPath, req.vaultRoot)


@app.post("/translate/jobs")
def translation_jobs(req: TranslateCacheReq):
    return translator_mgr.jobs_for_paper(req.pdfPath, req.vaultRoot)


class TranslateMdStartReq(BaseModel):
    pdfPath: str
    vaultRoot: str = ""
    apiConfig: Optional[dict] = None


@app.post("/translate/md/start")
def translate_md_start(req: TranslateMdStartReq):
    if not os.path.exists(req.pdfPath):
        raise HTTPException(status_code=404, detail="PDF file not found")
    job = translator_mgr.start_md_job(
        pdf_path=req.pdfPath,
        vault_root=req.vaultRoot,
        api_config=req.apiConfig,
    )
    return job.to_dict()


@app.post("/translate/md/load")
def translate_md_load(req: TranslateCacheReq):
    if not os.path.exists(req.pdfPath):
        raise HTTPException(status_code=404, detail="PDF file not found")
    return translator_mgr.read_md_translation(req.pdfPath, req.vaultRoot)


@app.post("/translate/summary/start")
def translate_summary_start(req: TranslateMdStartReq):
    if not os.path.exists(req.pdfPath):
        raise HTTPException(status_code=404, detail="PDF file not found")
    job = translator_mgr.start_summary_job(
        pdf_path=req.pdfPath,
        vault_root=req.vaultRoot,
        api_config=req.apiConfig,
    )
    return job.to_dict()


@app.post("/translate/summary/load")
def translate_summary_load(req: TranslateCacheReq):
    if not os.path.exists(req.pdfPath):
        raise HTTPException(status_code=404, detail="PDF file not found")
    return translator_mgr.read_summary(req.pdfPath, req.vaultRoot)


class AddTextBoxReq(BaseModel):
    pdfPath: str
    page: int
    rect: NormRect
    text: str
    fontSize: float = 11.0
    color: str = "#111111"
    fontFamily: str = "sans"
    bold: bool = False
    italic: bool = False


@app.post("/pdf/add-textbox")
def pdf_add_textbox(req: AddTextBoxReq):
    """Insert a new floating text box cleanly at any clicked (x, y) position on the PDF page (Ctrl+Z undoable)."""
    if not os.path.exists(req.pdfPath):
        raise HTTPException(status_code=404, detail="PDF file not found")
    cleaned = req.text.strip()
    if not cleaned:
        return {"ok": True}

    _push_undo_snapshot(req.pdfPath)
    doc = pymupdf.open(req.pdfPath)
    pidx = max(0, min(len(doc) - 1, req.page - 1))
    page = doc[pidx]
    pw, ph = page.rect.width, page.rect.height

    x0 = max(4.0, min(pw - 24.0, req.rect.x * pw))
    y0 = max(4.0, min(ph - 16.0, req.rect.y * ph))
    box_w = max(60.0, min(pw - x0 - 4.0, req.rect.w * pw))
    box_h = max(req.fontSize * 2.2, min(ph - y0 - 4.0, max(req.rect.h * ph, req.fontSize * 3.0)))

    target_rect = pymupdf.Rect(x0, y0, x0 + box_w, min(ph - 4.0, y0 + box_h + 120.0))
    css = _build_rich_pdf_css(req.fontFamily or "sans")
    weight = "bold" if req.bold else "normal"
    fstyle = "italic" if req.italic else "normal"
    escaped = html_lib.escape(req.text).replace("\r\n", "\n").replace("\n", "<br/>")
    html_snippet = (
        f"<div style='font-size:{req.fontSize}pt; line-height:1.3; color:{req.color}; "
        f"font-weight:{weight}; font-style:{fstyle}; white-space:pre-wrap;'>{escaped}</div>"
    )
    page.insert_htmlbox(target_rect, html_snippet, css=css)

    try:
        out_bytes = doc.tobytes(garbage=3, deflate=True)
    finally:
        doc.close()
    _safe_write_pdf_bytes(req.pdfPath, out_bytes)
    return {"ok": True}


@app.post("/pdf/extract-text")
def pdf_extract_text(req: PdfPathReq):
    if not os.path.exists(req.pdfPath):
        raise HTTPException(status_code=404, detail="PDF file not found")
    doc = pymupdf.open(req.pdfPath)
    page_count = len(doc)
    doc.close()
    chunks = translator_mgr._extract_reading_order_chunks(req.pdfPath, max_chars=24000)
    full_text = "\n\n".join(chunks)
    return {
        "fileName": Path(req.pdfPath).name,
        "pageCount": page_count,
        "text": full_text[:120000],
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=18421)
    args = parser.parse_args()
    uvicorn.run(app, host=args.host, port=args.port, log_level="warning")


if __name__ == "__main__":
    main()

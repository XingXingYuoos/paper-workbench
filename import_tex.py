#!/usr/bin/env python3
"""Import any LaTeX .tex manuscript (TexLite, Overleaf MCP, or local .tex) into manuscript.json.

Usage examples:
  python3 import_tex.py path/to/main.tex --brand "MyPaper" --venue "NeurIPS 2026"
  python3 import_tex.py --from-texlite --project "MyPaper" --tex-file main.tex --brand "MyPaper"
  python3 import_tex.py --from-overleaf --tex-file main.tex --brand "MyPaper" --venue "IEEE TPAMI"

Zero third-party dependencies (Python 3.10+ stdlib only).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
from pathlib import Path
from typing import Any

from backends.overleaf import OverleafBackend
from backends.texlite import TexLiteBackend

ROOT = Path(__file__).resolve().parent
DEFAULT_OUT = ROOT / "data" / "manuscript.json"

ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"]


def sha12(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:12]


def slugify(text: str, fallback: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9]+", "-", text.strip().lower()).strip("-")
    return s[:28] or fallback


def strip_tex_braces(text: str) -> str:
    s = re.sub(r"\\[a-zA-Z]+\*?\{([^}]*)\}", r"\1", text)
    s = s.replace("{", "").replace("}", "")
    return re.sub(r"\s+", " ", s).strip()


def extract_title(tex: str) -> str:
    m = re.search(r"\\title(?:\[[^\]]*\])?\{((?:[^{}]|\{[^{}]*\})+)\}", tex, re.S)
    return strip_tex_braces(m.group(1)) if m else "Untitled LaTeX Manuscript"


def is_meaningful_block(block: str, min_chars: int) -> bool:
    lines = [ln for ln in block.splitlines() if not ln.lstrip().startswith("%")]
    clean = "\n".join(lines).strip()
    if len(clean) < min_chars:
        return False
    if re.fullmatch(
        r"(?:\\(?:label|bibliography|bibliographystyle|newpage|clearpage|vspace|hspace|noindent|centering|maketitle|IEEEpeerreviewmaketitle)\b[^\n]*\s*)+",
        clean,
    ):
        return False
    return True


def split_blocks_with_lines(text: str, start_line: int) -> list[tuple[str, int, int]]:
    """Split LaTeX chunk into paragraph/environment blocks preserving exact verbatim text and line numbers."""
    lines = text.splitlines()
    blocks: list[tuple[str, int, int]] = []
    cur: list[str] = []
    cur_start = start_line
    env_depth = 0
    keep_envs = ("itemize", "enumerate", "equation", "align", "figure", "table", "algorithm")

    def flush(end_line: int) -> None:
        nonlocal cur
        while cur and not cur[0].strip():
            cur.pop(0)
        while cur and not cur[-1].strip():
            cur.pop()
        if cur:
            blocks.append(("\n".join(cur), cur_start, end_line))
        cur = []

    for offset, ln in enumerate(lines):
        lineno = start_line + offset
        stripped = ln.strip()

        if any(re.search(rf"\\begin\{{{e}\*?\}}", stripped) for e in keep_envs):
            if env_depth == 0 and cur:
                flush(lineno - 1)
                cur_start = lineno
            env_depth += 1

        if env_depth == 0 and not stripped:
            if cur:
                flush(lineno - 1)
            cur_start = lineno + 1
            continue

        if not cur:
            cur_start = lineno
        cur.append(ln)

        if any(re.search(rf"\\end\{{{e}\*?\}}", stripped) for e in keep_envs):
            env_depth = max(0, env_depth - 1)
            if env_depth == 0:
                flush(lineno)
                cur_start = lineno + 1

    if cur:
        flush(start_line + len(lines) - 1)
    return blocks


def parse_manuscript(
    tex_raw: str,
    *,
    brand_name: str,
    target_venue: str,
    tex_file: str,
    backend_hint: str = "local",
    project_ref: str = "",
    project_url: str = "",
    min_chars: int = 60,
) -> dict[str, Any]:
    tex = tex_raw.replace("\r\n", "\n")
    paper_title = extract_title(tex)

    sections: list[dict[str, Any]] = []
    items: list[dict[str, Any]] = []
    used_ids: set[str] = set()

    def unique_id(base: str) -> str:
        cid = base
        k = 2
        while cid in used_ids:
            cid = f"{base}-{k}"
            k += 1
        used_ids.add(cid)
        return cid

    def line_of(char_idx: int) -> int:
        return tex.count("\n", 0, char_idx) + 1

    # 1. Abstract
    m_abs = re.search(r"\\begin\{abstract\}(.*?)\\end\{abstract\}", tex, re.S)
    if m_abs:
        abs_body = m_abs.group(1).strip()
        if abs_body:
            sections.append({
                "id": "abstract",
                "code": "ABS",
                "title": "Abstract",
                "title_zh": "摘要",
                "order": 0,
            })
            l1 = line_of(m_abs.start(1))
            l2 = line_of(m_abs.end(1))
            placeholder = "（尚未填写中文译文，可点击「校对原稿译文」补充，或通过 MCP 交由 AI 同步中文译文）"
            items.append({
                "id": unique_id("abs-main"),
                "section": "abstract",
                "code": "Abstract",
                "title": "全文摘要",
                "orig_zh": placeholder,
                "rev_zh": placeholder,
                "orig_en": abs_body,
                "rev_en": abs_body,
                "hasProposal": False,
                "changes": [],
                "evidenceNote": "",
                "lineRange": f"L{l1}–L{l2}",
                "origSha": sha12(abs_body),
            })

    # 2. Top-level \section{...}
    body_end_m = re.search(r"\\end\{document\}", tex)
    body_end = body_end_m.start() if body_end_m else len(tex)
    sec_matches = list(re.finditer(r"\\section\*?\{([^}]+)\}", tex[:body_end]))

    for idx, sm in enumerate(sec_matches):
        sec_title = strip_tex_braces(sm.group(1))
        sec_id = slugify(sec_title, f"sec-{idx + 1}")
        sec_code = ROMAN[idx] if idx < len(ROMAN) else str(idx + 1)
        sections.append({
            "id": sec_id,
            "code": sec_code,
            "title": sec_title,
            "title_zh": sec_title,
            "order": len(sections),
        })

        chunk_start = sm.end()
        chunk_end = sec_matches[idx + 1].start() if idx + 1 < len(sec_matches) else body_end
        chunk = tex[chunk_start:chunk_end]
        bib_m = re.search(r"\\bibliography(?:style)?\{", chunk)
        if bib_m:
            chunk = chunk[: bib_m.start()]

        blocks = split_blocks_with_lines(chunk, line_of(chunk_start))
        p_num = 0
        for raw_block, l1, l2 in blocks:
            if not is_meaningful_block(raw_block, min_chars=min_chars):
                continue
            if tex.count(raw_block) != 1:
                continue
            p_num += 1
            short_title = f"第 {p_num} 段"
            sub_m = re.match(r"\\subsection\*?\{([^}]+)\}", raw_block.strip())
            if sub_m:
                short_title = strip_tex_braces(sub_m.group(1))
            elif "\\begin{figure" in raw_block:
                short_title = f"图环境 · 块 {p_num}"
            elif "\\begin{table" in raw_block:
                short_title = f"表环境 · 块 {p_num}"

            placeholder = "（尚未填写中文译文，可点击「校对原稿译文」补充，或直接编辑英文 LaTeX）"
            items.append({
                "id": unique_id(f"{sec_id}-p{p_num}"),
                "section": sec_id,
                "code": f"{sec_code} · P{p_num}",
                "title": f"{sec_title} · {short_title}",
                "orig_zh": placeholder,
                "rev_zh": placeholder,
                "orig_en": raw_block,
                "rev_en": raw_block,
                "hasProposal": False,
                "changes": [],
                "evidenceNote": "",
                "lineRange": f"L{l1}–L{l2}",
                "origSha": sha12(raw_block),
            })

    brand_mark = re.sub(r"[^A-Za-z0-9]", "", brand_name)[:2].upper() or "PW"
    return {
        "schema": "paper-revision-manuscript-v1",
        "brandName": brand_name,
        "brandMark": brand_mark,
        "projectTitle": f"{brand_name} · Paper Workbench",
        "paperTitle": paper_title,
        "targetVenue": target_venue,
        "backend": backend_hint,
        "projectRef": project_ref,
        "projectUrl": project_url,
        "texFile": tex_file,
        "texSha256": hashlib.sha256(tex.encode("utf-8")).hexdigest(),
        "sections": sections,
        "items": items,
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Import a LaTeX .tex file (TexLite, Overleaf MCP, or local file) into Paper Workbench manuscript.json"
    )
    parser.add_argument("tex_path", nargs="?", type=Path, help="Local path to main.tex")
    parser.add_argument("--from-texlite", action="store_true", help="Import directly from configured TexLite server")
    parser.add_argument("--from-overleaf", action="store_true", help="Import directly from configured Overleaf MCP")
    parser.add_argument("--project", default="", help="TexLite project name or ID (used with --from-texlite)")
    parser.add_argument("--env-file", type=Path, default=None, help="Optional .env / .texlite.env / .overleaf.env file")
    parser.add_argument("--tex-file", default="main.tex", help="Target .tex filename in project (default: main.tex)")
    parser.add_argument("--brand", default="MyPaper", help="Short project/paper name shown in topbar")
    parser.add_argument("--venue", default="LaTeX Manuscript", help="Target journal/conference label")
    parser.add_argument("--min-chars", type=int, default=60, help="Minimum characters per extracted block")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="Output manuscript.json path")
    args = parser.parse_args()

    backend_hint = "local"
    project_ref = ""
    project_url = ""
    tex_file = args.tex_file

    if args.from_texlite:
        backend = TexLiteBackend(env_file=args.env_file, project_ref=args.project or None)
        proj = backend.select_project(args.project) if args.project else backend._resolve_project()
        tex_raw = backend.read_file(tex_file, project_ref=proj["id"])
        backend_hint = "texlite"
        project_ref = proj["id"]
        project_url = proj.get("url", "")
    elif args.from_overleaf:
        backend = OverleafBackend(env_file=args.env_file)
        tex_raw = backend.read_file(tex_file)
        backend_hint = "overleaf"
        project_ref = backend.project_id
        project_url = backend.project_url
    elif args.tex_path and args.tex_path.is_file():
        tex_raw = args.tex_path.read_text(encoding="utf-8")
        tex_file = args.tex_path.name
    else:
        parser.error("Provide a valid local tex_path, --from-texlite, or --from-overleaf.")
        return

    data = parse_manuscript(
        tex_raw,
        brand_name=args.brand,
        target_venue=args.venue,
        tex_file=tex_file,
        backend_hint=backend_hint,
        project_ref=project_ref,
        project_url=project_url,
        min_chars=args.min_chars,
    )
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(
        f"[import_tex] Wrote {args.out} "
        f"(backend={backend_hint}, sections={len(data['sections'])}, items={len(data['items'])}, title={data['paperTitle']!r})"
    )


if __name__ == "__main__":
    main()

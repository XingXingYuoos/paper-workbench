"""Local Offline .tex Folder Backend Adapter.

Works 100% offline against any local LaTeX directory or .tex file:
  - Safe unique-anchor patching with automatic timestamped backup snapshots
  - Optional local compilation via `latexmk` or `pdflatex` / `xelatex` / `lualatex`
  - Local JSON-backed inline comments so comment review works offline too
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import threading
import time
import uuid
from pathlib import Path
from typing import Any

from .base import (
    LatexBackend,
    LatexBackendError,
    atomic_write_bytes,
    load_env_file,
    parse_compile_log,
    save_local_snapshot,
    utc_now,
)


class LocalTexBackend(LatexBackend):
    backend_type = "local"
    display_name = "Local TeX"

    def __init__(
        self,
        *,
        data_dir: Path,
        tex_dir: Path | None = None,
        main_file: str | None = None,
        env_file: Path | None = None,
    ) -> None:
        self._lock = threading.RLock()
        self.data_dir = data_dir
        self.snapshot_dir = data_dir / "snapshots"
        self.comments_path = data_dir / "local_comments.json"

        file_env: dict[str, str] = {}
        repo_root = Path(__file__).resolve().parent.parent
        for cand in [env_file, data_dir / ".env", repo_root / ".env"]:
            if cand and cand.is_file():
                file_env.update(load_env_file(cand))
                break

        raw_dir = (
            str(tex_dir)
            if tex_dir
            else os.environ.get("LOCAL_TEX_DIR") or file_env.get("LOCAL_TEX_DIR") or ""
        ).strip()
        raw_file = (
            main_file
            or os.environ.get("LOCAL_TEX_FILE")
            or file_env.get("LOCAL_TEX_FILE")
            or "main.tex"
        ).strip()

        if raw_dir:
            p = Path(raw_dir).expanduser().resolve()
            if p.is_file():
                self.tex_dir = p.parent
                self.main_file = p.name
            else:
                self.tex_dir = p
                self.main_file = raw_file
        else:
            self.tex_dir = data_dir
            self.main_file = raw_file

    @property
    def configured(self) -> bool:
        return (self.tex_dir / self.main_file).is_file() or self.tex_dir.is_dir()

    def _safe_resolve(self, rel_path: str) -> Path:
        clean = rel_path.replace("\\", "/").lstrip("/")
        if ".." in Path(clean).parts:
            raise LatexBackendError(f"非法相对路径: {rel_path}")
        target = (self.tex_dir / clean).resolve()
        root = self.tex_dir.resolve()
        if target != root and root not in target.parents:
            raise LatexBackendError(f"路径越界: {rel_path}")
        return target

    def get_status(self) -> dict[str, Any]:
        compiler = shutil.which("latexmk") or shutil.which("pdflatex") or shutil.which("xelatex") or ""
        return {
            "type": self.backend_type,
            "name": self.display_name,
            "configured": self.configured,
            "activeProjectId": "local",
            "activeProjectName": self.tex_dir.name,
            "projectUrl": "",
            "mainFile": self.main_file,
            "localCompiler": Path(compiler).name if compiler else "",
            "supportsProjects": True,
            "supportsComments": True,
            "supportsTrackChanges": False,
            "supportsLiveRefresh": False,
        }

    def list_projects(self) -> list[dict[str, Any]]:
        return [{
            "id": "local",
            "name": f"Local ({self.tex_dir.name})",
            "mainFile": self.main_file,
            "url": "",
            "updatedAt": "",
        }]

    def select_project(self, project_ref: str) -> dict[str, Any]:
        # Allow switching local directory path or main .tex filename
        ref = project_ref.strip()
        if ref and ref != "local":
            candidate = Path(ref).expanduser()
            if candidate.is_file() and candidate.suffix.lower() == ".tex":
                self.tex_dir = candidate.parent.resolve()
                self.main_file = candidate.name
            elif candidate.is_dir():
                self.tex_dir = candidate.resolve()
            elif (self.tex_dir / ref).is_file():
                self.main_file = ref
            else:
                raise LatexBackendError(f"本地目录或 .tex 文件不存在: {ref}")
        return self.list_projects()[0]

    def list_files(self, project_ref: str | None = None) -> list[str]:
        if not self.tex_dir.is_dir():
            return []
        ignore = {".git", "__pycache__", "snapshots", "jobs", "custom_skills"}
        out: list[str] = []
        for root, dirs, files in os.walk(self.tex_dir):
            dirs[:] = [d for d in dirs if d not in ignore and not d.startswith(".")]
            for fn in sorted(files):
                if Path(fn).suffix.lower() in {".tex", ".bib", ".cls", ".sty", ".bst"}:
                    fp = Path(root) / fn
                    out.append(fp.relative_to(self.tex_dir).as_posix())
        return sorted(out)

    def read_file(self, path: str = "main.tex", project_ref: str | None = None) -> str:
        target = self._safe_resolve(path or self.main_file)
        if not target.is_file():
            raise LatexBackendError(f"本地 LaTeX 文件不存在: {target.name}")
        return target.read_text(encoding="utf-8")

    def write_file(
        self,
        path: str,
        content: str,
        *,
        track_changes: bool = False,
        project_ref: str | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            target = self._safe_resolve(path or self.main_file)
            target.parent.mkdir(parents=True, exist_ok=True)
            tmp = target.with_suffix(target.suffix + ".tmp")
            tmp.write_text(content, encoding="utf-8")
            os.replace(tmp, target)
            return {
                "ok": True,
                "backend": self.backend_type,
                "path": path,
                "chars": len(content),
            }

    def create_snapshot(
        self,
        comment: str,
        *,
        tex_file: str = "main.tex",
        content: str | None = None,
        project_ref: str | None = None,
    ) -> dict[str, Any]:
        snap_content = content if content is not None else self.read_file(tex_file)
        snap_path = save_local_snapshot(self.snapshot_dir, tex_file, snap_content, comment)
        return {"ok": True, "message": f"已保存本地快照: {snap_path.name}", "path": str(snap_path)}

    def compile_project(
        self,
        *,
        engine: str | None = None,
        main_file: str | None = None,
        pdf_dest: Path | None = None,
        project_ref: str | None = None,
    ) -> dict[str, Any]:
        target_name = main_file or self.main_file
        target = self._safe_resolve(target_name)
        if not target.is_file():
            raise LatexBackendError(f"本地源文件不存在: {target_name}")

        latexmk = shutil.which("latexmk")
        eng = engine if engine in ("pdflatex", "xelatex", "lualatex") else "pdflatex"
        eng_bin = shutil.which(eng) or shutil.which("pdflatex")
        if not latexmk and not eng_bin:
            raise LatexBackendError(
                "未在本机 PATH 中检测到 latexmk 或 pdflatex。如需云端编译，请切换至 TexLite 或 Overleaf 后端。"
            )

        t0 = time.time()
        build_dir = self.data_dir / "_local_build"
        build_dir.mkdir(parents=True, exist_ok=True)
        if latexmk:
            eng_flag = {"pdflatex": "-pdf", "xelatex": "-xelatex", "lualatex": "-lualatex"}.get(eng, "-pdf")
            cmd = [latexmk, eng_flag, "-interaction=nonstopmode", f"-outdir={build_dir}", target.name]
        else:
            cmd = [str(eng_bin), "-interaction=nonstopmode", f"-output-directory={build_dir}", target.name]

        proc = subprocess.run(
            cmd,
            cwd=str(target.parent),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=180,
        )
        log_file = build_dir / (target.stem + ".log")
        log_text = log_file.read_text(encoding="utf-8", errors="replace") if log_file.is_file() else (proc.stdout + "\n" + proc.stderr)
        log_summary = parse_compile_log(log_text)
        built_pdf = build_dir / (target.stem + ".pdf")
        ok = proc.returncode == 0 and built_pdf.is_file()
        pdf_bytes = 0
        if ok and pdf_dest is not None:
            pdf_bytes = atomic_write_bytes(pdf_dest, built_pdf.read_bytes())

        return {
            "ok": ok,
            "status": "success" if ok else "failed",
            "backend": self.backend_type,
            "projectId": "local",
            "projectUrl": "",
            "buildId": f"local-{int(t0)}",
            "elapsedSec": round(time.time() - t0, 1),
            "pdfBytes": pdf_bytes,
            "hasCachedPdf": bool(pdf_dest and pdf_dest.is_file()),
            "compiledAt": utc_now(),
            **log_summary,
        }

    def _load_local_comments(self) -> list[dict[str, Any]]:
        if self.comments_path.is_file():
            try:
                data = json.loads(self.comments_path.read_text(encoding="utf-8"))
                if isinstance(data, list):
                    return data
            except Exception:
                pass
        return []

    def _save_local_comments(self, comments: list[dict[str, Any]]) -> None:
        self.comments_path.parent.mkdir(parents=True, exist_ok=True)
        self.comments_path.write_text(json.dumps(comments, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    def list_comments(
        self,
        file_path: str | None = None,
        *,
        project_ref: str | None = None,
    ) -> list[dict[str, Any]]:
        with self._lock:
            items = self._load_local_comments()
            if file_path:
                return [c for c in items if c.get("filePath") == file_path]
            return items

    def reply_comment(
        self,
        comment_id: str,
        content: str,
        *,
        project_ref: str | None = None,
    ) -> dict[str, Any]:
        if not comment_id or not content.strip():
            raise LatexBackendError("comment_id 和回复内容不能为空。")
        with self._lock:
            items = self._load_local_comments()
            for c in items:
                if str(c.get("id")) == str(comment_id):
                    reply = {
                        "id": uuid.uuid4().hex[:10],
                        "author": "Author",
                        "content": content.strip(),
                        "createdAt": utc_now(),
                    }
                    c.setdefault("replies", []).append(reply)
                    self._save_local_comments(items)
                    return {"ok": True, "reply": reply}
            raise LatexBackendError(f"未找到本地评论: {comment_id}")

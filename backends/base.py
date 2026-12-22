"""Pluggable LaTeX backend base interface and shared utilities.

Zero third-party dependencies (Python 3.10+ stdlib only).
"""
from __future__ import annotations

import abc
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


class LatexBackendError(RuntimeError):
    """Actionable error raised by any LaTeX backend adapter."""


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def load_env_file(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    if not path or not path.is_file():
        return out
    for raw in path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        out[k.strip()] = v.strip().strip('"').strip("'")
    return out


def parse_compile_log(log_text: str) -> dict[str, Any]:
    pages = None
    m_pages = re.search(r"Output written on [^\(]+\((\d+)\s+page", log_text)
    if m_pages:
        pages = int(m_pages.group(1))
    errors: list[str] = []
    warnings: list[str] = []
    lines = log_text.splitlines()
    for i, line in enumerate(lines):
        if line.startswith("! "):
            ctx = line
            if i + 1 < len(lines) and lines[i + 1].strip():
                ctx += " | " + lines[i + 1].strip()
            errors.append(ctx[:240])
        elif (
            "LaTeX Warning:" in line
            or "Undefined control sequence" in line
            or "Package natbib Warning:" in line
        ):
            warnings.append(line.strip()[:220])
    return {
        "pages": pages,
        "errorCount": len(errors),
        "warningCount": len(warnings),
        "errors": errors[:20],
        "warnings": warnings[:25],
        "logTail": "\n".join(lines[-120:]),
    }


def apply_unique_anchor_patches(
    live_text: str,
    patches: list[dict[str, Any]],
) -> dict[str, Any]:
    """Validate and apply multi-paragraph unique-anchor patches atomically in memory.

    Each patch dict supports either:
      - {"old": "...", "new": "...", "label": "..."}
      - {"orig": "...", "pushed": "...", "target": "...", "label": "..."}

    Raises LatexBackendError if ANY patch cannot uniquely match, ensuring zero
    partial writes or accidental overwrites.
    """
    use_crlf = "\r\n" in live_text
    working = live_text.replace("\r\n", "\n")

    applied: list[dict[str, Any]] = []
    skipped: list[str] = []
    drifted: list[str] = []

    for idx, entry in enumerate(patches):
        label = str(entry.get("label") or entry.get("code") or entry.get("id") or f"patch-{idx + 1}")
        if "old" in entry and "new" in entry:
            orig = str(entry["old"]).replace("\r\n", "\n")
            pushed = ""
            target = str(entry["new"]).replace("\r\n", "\n")
        else:
            orig = str(entry.get("orig", "")).replace("\r\n", "\n")
            pushed = str(entry.get("pushed", "")).replace("\r\n", "\n")
            target = str(entry.get("target", "")).replace("\r\n", "\n")

        if not orig and not pushed:
            drifted.append(f"{label}（空锚点）")
            continue

        if target != orig and working.count(target) == 1:
            skipped.append(label)
            continue

        anchor = ""
        if pushed and working.count(pushed) == 1:
            anchor = pushed
        elif orig and working.count(orig) == 1:
            anchor = orig
        else:
            count_orig = working.count(orig) if orig else 0
            reason = "未找到锚点" if count_orig == 0 else f"匹配到 {count_orig} 处不唯一"
            drifted.append(f"{label}（{reason}）")
            continue

        if anchor == target:
            skipped.append(label)
            continue

        working = working.replace(anchor, target, 1)
        applied.append({
            "label": label,
            "id": entry.get("id", ""),
            "old": anchor,
            "new": target,
        })

    if drifted:
        raise LatexBackendError(
            "以下段落在最新 LaTeX 源码中未找到唯一匹配锚点（可能已被手动修改），已中止写入以防覆写："
            + "、".join(drifted)
        )

    final_text = working.replace("\n", "\r\n") if use_crlf else working
    return {
        "content": final_text,
        "contentNorm": working,
        "useCrlf": use_crlf,
        "applied": applied,
        "skipped": skipped,
    }


def save_local_snapshot(snapshot_dir: Path, tex_file: str, content: str, comment: str = "") -> Path:
    snapshot_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    safe_name = re.sub(r"[^A-Za-z0-9._-]+", "_", Path(tex_file).name)
    snap_path = snapshot_dir / f"{stamp}_{safe_name}.bak"
    header = f"% Snapshot: {comment or 'Pre-push backup'} @ {utc_now()}\n"
    snap_path.write_text(header + content, encoding="utf-8")
    return snap_path


def atomic_write_bytes(dest: Path, data: bytes) -> int:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".tmp")
    tmp.write_bytes(data)
    os.replace(tmp, dest)
    return len(data)


class LatexBackend(abc.ABC):
    """Unified interface implemented by TexLite, Overleaf MCP, and Local TeX adapters."""

    backend_type: str = "base"
    display_name: str = "Base LaTeX"

    @property
    @abc.abstractmethod
    def configured(self) -> bool:
        raise NotImplementedError

    @abc.abstractmethod
    def get_status(self) -> dict[str, Any]:
        """Return safe, credential-free backend status for UI & MCP."""
        raise NotImplementedError

    @abc.abstractmethod
    def list_projects(self) -> list[dict[str, Any]]:
        raise NotImplementedError

    @abc.abstractmethod
    def select_project(self, project_ref: str) -> dict[str, Any]:
        raise NotImplementedError

    @abc.abstractmethod
    def list_files(self, project_ref: str | None = None) -> list[str]:
        raise NotImplementedError

    @abc.abstractmethod
    def read_file(self, path: str = "main.tex", project_ref: str | None = None) -> str:
        raise NotImplementedError

    @abc.abstractmethod
    def write_file(
        self,
        path: str,
        content: str,
        *,
        track_changes: bool = False,
        project_ref: str | None = None,
    ) -> dict[str, Any]:
        raise NotImplementedError

    @abc.abstractmethod
    def create_snapshot(
        self,
        comment: str,
        *,
        tex_file: str = "main.tex",
        content: str | None = None,
        project_ref: str | None = None,
    ) -> dict[str, Any]:
        raise NotImplementedError

    @abc.abstractmethod
    def compile_project(
        self,
        *,
        engine: str | None = None,
        main_file: str | None = None,
        pdf_dest: Path | None = None,
        project_ref: str | None = None,
    ) -> dict[str, Any]:
        raise NotImplementedError

    def list_comments(
        self,
        file_path: str | None = None,
        *,
        project_ref: str | None = None,
    ) -> list[dict[str, Any]]:
        return []

    def reply_comment(
        self,
        comment_id: str,
        content: str,
        *,
        project_ref: str | None = None,
    ) -> dict[str, Any]:
        raise LatexBackendError(f"{self.display_name} 暂不支持行内评论回复。")

    def patch_file(
        self,
        path: str,
        patches: list[dict[str, Any]],
        *,
        track_changes: bool = False,
        version_comment: str = "",
        project_ref: str | None = None,
        allow_skip_snapshot: bool = False,
    ) -> dict[str, Any]:
        live_text = self.read_file(path, project_ref=project_ref)
        patched = apply_unique_anchor_patches(live_text, patches)
        snap = {"ok": True, "message": "无改动跳过快照"}
        if patched["applied"]:
            try:
                snap = self.create_snapshot(
                    version_comment or "Before Paper Workbench Push",
                    tex_file=path,
                    content=live_text,
                    project_ref=project_ref,
                )
            except Exception as exc:
                snap = {"ok": False, "message": f"快照创建跳过: {exc}"}
            self.write_file(
                path,
                patched["content"],
                track_changes=track_changes,
                project_ref=project_ref,
            )
        return {
            "ok": True,
            "path": path,
            "applied": patched["applied"],
            "skipped": patched["skipped"],
            "content": patched["content"],
            "contentNorm": patched["contentNorm"],
            "snapshot": snap,
        }

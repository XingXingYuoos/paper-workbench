"""Pluggable LaTeX Backend Manager (TexLite first-class, Overleaf MCP, Local TeX)."""
from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from .base import LatexBackend, LatexBackendError
from .local_tex import LocalTexBackend
from .overleaf import OverleafBackend
from .texlite import TexLiteBackend

__all__ = [
    "LatexBackend",
    "LatexBackendError",
    "TexLiteBackend",
    "OverleafBackend",
    "LocalTexBackend",
    "BackendManager",
]


class BackendManager:
    """Manages TexLite, Overleaf MCP, and Local TeX backends with runtime switching."""

    def __init__(
        self,
        *,
        data_dir: Path,
        env_file: Path | None = None,
        preferred_backend: str | None = None,
        saved_config: dict[str, Any] | None = None,
        global_env_dir: Path | None = None,
    ) -> None:
        self.data_dir = data_dir
        self.env_file = env_file
        self.global_env_dir = global_env_dir
        saved = saved_config or {}
        saved_tl_proj = str(saved.get("texliteProject") or "").strip() or None
        saved_local_dir = str(saved.get("localTexDir") or "").strip() or None
        saved_local_file = str(saved.get("localTexFile") or "").strip() or None

        self.backends: dict[str, LatexBackend] = {
            "texlite": TexLiteBackend(
                data_dir=data_dir,
                env_file=env_file,
                project_ref=saved_tl_proj,
                global_env_dir=global_env_dir,
            ),
            "overleaf": OverleafBackend(
                data_dir=data_dir,
                env_file=env_file,
                global_env_dir=global_env_dir,
            ),
            "local": LocalTexBackend(
                data_dir=data_dir,
                env_file=env_file,
                tex_dir=Path(saved_local_dir) if saved_local_dir else None,
                main_file=saved_local_file,
            ),
        }

        pref = (
            preferred_backend
            or os.environ.get("WORKBENCH_BACKEND")
            or str(saved.get("activeBackend") or "auto")
        ).strip().lower()

        if pref in self.backends and (pref == "local" or self.backends[pref].configured):
            self.active_name = pref
        elif self.backends["texlite"].configured:
            self.active_name = "texlite"
        elif self.backends["overleaf"].configured:
            self.active_name = "overleaf"
        else:
            self.active_name = "local"

    @property
    def active(self) -> LatexBackend:
        return self.backends[self.active_name]

    def get(self, name: str | None = None) -> LatexBackend:
        if not name:
            return self.active
        key = name.strip().lower()
        if key not in self.backends:
            raise LatexBackendError(f"未知的 LaTeX 后端: {name}（可选: texlite, overleaf, local）")
        return self.backends[key]

    def reload_backend(self, name: str, *, saved_config: dict[str, Any] | None = None) -> LatexBackend:
        key = name.strip().lower()
        saved = saved_config or {}
        if key == "texlite":
            proj_ref = str(saved.get("texliteProject") or "").strip() or None
            self.backends["texlite"] = TexLiteBackend(
                data_dir=self.data_dir,
                env_file=self.env_file,
                project_ref=proj_ref,
                global_env_dir=self.global_env_dir,
            )
            return self.backends["texlite"]
        if key == "overleaf":
            self.backends["overleaf"] = OverleafBackend(
                data_dir=self.data_dir,
                env_file=self.env_file,
                global_env_dir=self.global_env_dir,
            )
            return self.backends["overleaf"]
        return self.get(key)

    def switch(self, name: str, project_ref: str | None = None) -> dict[str, Any]:
        backend = self.get(name)
        self.active_name = backend.backend_type
        selected_project = None
        if project_ref and backend.configured:
            selected_project = backend.select_project(project_ref)
        return {
            "activeBackend": self.active_name,
            "selectedProject": selected_project,
            "status": self.get_summary(),
        }

    def get_summary(self, latest_pdf_path: Path | None = None) -> dict[str, Any]:
        active = self.active
        st = active.get_status()
        has_pdf = bool(latest_pdf_path and latest_pdf_path.is_file())
        return {
            "activeBackend": self.active_name,
            "configured": active.configured,
            "current": st,
            "backends": {k: b.get_status() for k, b in self.backends.items()},
            "hasCachedPdf": has_pdf,
        }

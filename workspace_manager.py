"""Multi-Paper Workspace Manager for Paper Workbench Desktop.

Manages isolated paper workspaces under `<workspaces_root>/workspaces/<id>/`,
tracking the active workspace in `workspaces.json` so the desktop client can
create, import, rename, switch, and remove paper projects without restarting.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import threading
import uuid
from pathlib import Path
from typing import Any

from workbench_store import WorkbenchStore, atomic_write_json, utc_now


def _slugify(name: str, fallback: str = "paper") -> str:
    s = re.sub(r"[^A-Za-z0-9_-]+", "-", (name or "").strip()).strip("-").lower()
    return (s[:32] or fallback)


class WorkspaceManager:
    """Thread-safe coordinator of multiple WorkbenchStore paper workspaces."""

    def __init__(
        self,
        *,
        repo_root: Path,
        workspaces_root: Path | None = None,
        single_data_dir: Path | None = None,
        env_file: Path | None = None,
        preferred_backend: str | None = None,
        include_user_home_skills: bool = True,
        extra_skill_dirs: list[Path] | None = None,
    ) -> None:
        self._lock = threading.RLock()
        self.repo_root = repo_root.resolve()
        self.env_file = env_file
        self.preferred_backend = preferred_backend
        self.include_user_home_skills = include_user_home_skills
        self.extra_skill_dirs = extra_skill_dirs

        self._stores: dict[str, WorkbenchStore] = {}
        self.single_mode = workspaces_root is None and single_data_dir is not None

        if self.single_mode:
            assert single_data_dir is not None
            self.root = single_data_dir.resolve()
            self.workspaces_dir = self.root
            self.index_path = self.root / "_workspaces_unused.json"
            store = self._build_store(self.root)
            ws_id = "default"
            self._stores[ws_id] = store
            self._index = {
                "schema": "paper-workbench-workspaces-v1",
                "activeId": ws_id,
                "items": [self._make_meta(ws_id, store)],
            }
        else:
            assert workspaces_root is not None
            self.root = workspaces_root.resolve()
            self.root.mkdir(parents=True, exist_ok=True)
            self.workspaces_dir = self.root / "workspaces"
            self.workspaces_dir.mkdir(parents=True, exist_ok=True)
            self.index_path = self.root / "workspaces.json"
            self._index = self._load_or_init_index()
            self.active_store  # eagerly validate active workspace

    def _build_store(self, data_dir: Path) -> WorkbenchStore:
        return WorkbenchStore(
            data_dir=data_dir,
            repo_root=self.repo_root,
            env_file=self.env_file,
            preferred_backend=self.preferred_backend,
            include_user_home_skills=self.include_user_home_skills,
            extra_skill_dirs=self.extra_skill_dirs,
            global_env_dir=self.root,
        )

    def _make_meta(self, ws_id: str, store: WorkbenchStore, *, name: str | None = None, venue: str | None = None) -> dict[str, Any]:
        ms = store.manuscript or {}
        now = utc_now()
        return {
            "id": ws_id,
            "name": (name or ms.get("brandName") or ms.get("paperTitle") or "Demo Paper").strip(),
            "venue": (venue or ms.get("targetVenue") or "LaTeX Manuscript").strip(),
            "dataDir": str(store.data_dir),
            "createdAt": now,
            "updatedAt": now,
            "lastOpenedAt": now,
        }

    def _load_or_init_index(self) -> dict[str, Any]:
        if self.index_path.is_file():
            try:
                data = json.loads(self.index_path.read_text(encoding="utf-8"))
                if isinstance(data, dict) and isinstance(data.get("items"), list) and data["items"]:
                    return data
            except Exception:
                pass
        # Seed default demo workspace
        ws_id = "demo-workspace"
        data_dir = self.workspaces_dir / ws_id
        store = self._build_store(data_dir)
        idx = {
            "schema": "paper-workbench-workspaces-v1",
            "activeId": ws_id,
            "items": [self._make_meta(ws_id, store, name="Demo Paper · 示例论文", venue="IEEE / NeurIPS Demo")],
        }
        atomic_write_json(self.index_path, idx)
        self._stores[ws_id] = store
        return idx

    def _save_index_locked(self) -> None:
        if not self.single_mode:
            atomic_write_json(self.index_path, self._index)

    def _get_or_load_store_locked(self, ws_id: str) -> WorkbenchStore:
        if ws_id in self._stores:
            return self._stores[ws_id]
        entry = next((x for x in self._index["items"] if x["id"] == ws_id), None)
        if not entry:
            raise ValueError(f"未找到论文工作区: {ws_id}")
        store = self._build_store(Path(entry["dataDir"]))
        self._stores[ws_id] = store
        return store

    @property
    def active_id(self) -> str:
        with self._lock:
            return str(self._index.get("activeId") or self._index["items"][0]["id"])

    @property
    def active_store(self) -> WorkbenchStore:
        with self._lock:
            aid = self.active_id
            if not any(x["id"] == aid for x in self._index["items"]):
                aid = self._index["items"][0]["id"]
                self._index["activeId"] = aid
                self._save_index_locked()
            return self._get_or_load_store_locked(aid)

    def list_workspaces(self) -> dict[str, Any]:
        with self._lock:
            enriched: list[dict[str, Any]] = []
            for entry in self._index["items"]:
                ws_id = entry["id"]
                st = self._get_or_load_store_locked(ws_id)
                items = st.manuscript.get("items", [])
                rev_items = st.rev_state.get("items", {})
                approved = sum(
                    1
                    for it in items
                    if (rev_items.get(it["id"], {}).get("status") in ("approved", "pushed"))
                )
                b_status = st.backends.active.get_status()
                enriched.append({
                    **entry,
                    "active": ws_id == self.active_id,
                    "backend": st.backends.active_name,
                    "backendProject": b_status.get("activeProjectName", ""),
                    "backendProjectId": b_status.get("activeProjectId", ""),
                    "paperTitle": st.manuscript.get("paperTitle", ""),
                    "texFile": st.manuscript.get("texFile", "main.tex"),
                    "texFiles": st.manuscript.get("texFiles") or [st.manuscript.get("texFile", "main.tex")],
                    "itemCount": len(items),
                    "approvedCount": approved,
                    "reviewerCount": len(st.reb_source.get("reviewers", [])),
                })
            return {
                "activeId": self.active_id,
                "singleMode": self.single_mode,
                "workspacesRoot": str(self.root),
                "items": enriched,
            }

    def switch_workspace(self, ws_id: str) -> dict[str, Any]:
        with self._lock:
            entry = next((x for x in self._index["items"] if x["id"] == ws_id), None)
            if not entry:
                raise ValueError(f"未找到工作区 ID: {ws_id}")
            self._index["activeId"] = ws_id
            entry["lastOpenedAt"] = utc_now()
            self._save_index_locked()
            store = self._get_or_load_store_locked(ws_id)
            boot = store.get_bootstrap()
            boot["workspaces"] = self.list_workspaces()
            return boot

    def create_workspace(
        self,
        *,
        name: str,
        venue: str = "LaTeX Manuscript",
        tex_path: str | None = None,
        tex_content: str | None = None,
        tex_filename: str = "main.tex",
        backend: str | None = None,
        project_ref: str | None = None,
        tex_file: str = "main.tex",
        granularity: str = "section",
        recursive: bool = True,
        from_demo: bool = False,
    ) -> dict[str, Any]:
        if self.single_mode:
            raise ValueError("单目录模式（--data-dir）不支持新建多工作区。")
        clean_name = (name or "").strip()
        if not clean_name:
            raise ValueError("请输入论文名称。")
        clean_venue = (venue or "LaTeX Manuscript").strip()
        with self._lock:
            ws_id = f"{_slugify(clean_name)}-{uuid.uuid4().hex[:6]}"
            data_dir = self.workspaces_dir / ws_id
            data_dir.mkdir(parents=True, exist_ok=True)
            store = self._build_store(data_dir)
            try:
                if backend in ("texlite", "overleaf", "local") and (project_ref or backend == "overleaf"):
                    store.import_from_backend(
                        backend,
                        project_ref=project_ref,
                        tex_file=tex_file or "main.tex",
                        brand=clean_name,
                        venue=clean_venue,
                        recursive=recursive,
                    )
                elif tex_path and tex_path.strip():
                    store.import_from_tex_file(
                        Path(tex_path.strip()),
                        brand=clean_name,
                        venue=clean_venue,
                        granularity=granularity,
                        bind_local=True,
                        recursive=recursive,
                    )
                elif tex_content and tex_content.strip():
                    store.import_from_tex_content(
                        tex_content,
                        filename=tex_filename or "main.tex",
                        brand=clean_name,
                        venue=clean_venue,
                    )
                elif from_demo or True:
                    store.manuscript["brandName"] = clean_name
                    store.manuscript["projectTitle"] = clean_name
                    store.manuscript["paperTitle"] = clean_name
                    store.manuscript["targetVenue"] = clean_venue
                    atomic_write_json(store.manuscript_path, store.manuscript)
            except Exception:
                shutil.rmtree(data_dir, ignore_errors=True)
                raise
            meta = self._make_meta(ws_id, store, name=clean_name, venue=clean_venue)
            self._index["items"].insert(0, meta)
            self._index["activeId"] = ws_id
            self._stores[ws_id] = store
            self._save_index_locked()
            boot = store.get_bootstrap()
            boot["workspaces"] = self.list_workspaces()
            return boot

    def configure_backend(self, backend_name: str, settings: dict[str, Any]) -> dict[str, Any]:
        """Persist TexLite or Overleaf connection settings into global_env_dir and reload backends."""
        key = (backend_name or "").strip().lower()
        if key not in ("texlite", "overleaf"):
            raise ValueError(f"不支持配置的后端: {backend_name}")
        with self._lock:
            self.root.mkdir(parents=True, exist_ok=True)
            if key == "texlite":
                url = str(settings.get("url") or "").strip().rstrip("/")
                user = str(settings.get("username") or "").strip()
                pw = str(settings.get("password") or "")
                if not url or not user or not pw:
                    raise ValueError("请填写完整的 TexLite 服务地址、用户名和密码。")
                env_path = self.root / ".texlite.env"
                env_path.write_text(
                    f"TEXLITE_URL={url}\nTEXLITE_USERNAME={user}\nTEXLITE_PASSWORD={pw}\n",
                    encoding="utf-8",
                )
            else:
                mcp_url = str(settings.get("mcpUrl") or "").strip()
                token = str(settings.get("token") or "").strip()
                proj_url = str(settings.get("projectUrl") or "").strip()
                if not mcp_url or not token:
                    raise ValueError("请填写完整的 Overleaf MCP URL 与 Bearer Token。")
                lines = [f"OVERLEAF_MCP_URL={mcp_url}", f"OVERLEAF_TOKEN={token}"]
                if proj_url:
                    lines.append(f"OVERLEAF_PROJECT_URL={proj_url}")
                env_path = self.root / ".overleaf.env"
                env_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

            if os.name != "nt":
                try:
                    os.chmod(env_path, 0o600)
                except Exception:
                    pass

            for st in self._stores.values():
                st.backends.reload_backend(key, saved_config=st.config)
            active = self.active_store
            backend = active.backends.get(key)
            if key == "texlite":
                projects = backend.list_projects()
                return {
                    "ok": True,
                    "backend": key,
                    "status": active.backends.get_summary(active.latest_pdf_path),
                    "projects": projects,
                }
            # Overleaf connection verification via list_files
            files = backend.list_files()
            return {
                "ok": True,
                "backend": key,
                "status": active.backends.get_summary(active.latest_pdf_path),
                "files": files,
            }

    def rename_workspace(self, ws_id: str, *, name: str | None = None, venue: str | None = None) -> dict[str, Any]:
        with self._lock:
            entry = next((x for x in self._index["items"] if x["id"] == ws_id), None)
            if not entry:
                raise ValueError(f"未找到工作区 ID: {ws_id}")
            store = self._get_or_load_store_locked(ws_id)
            if name is not None and name.strip():
                entry["name"] = name.strip()
                store.manuscript["brandName"] = entry["name"]
                store.manuscript["projectTitle"] = entry["name"]
            if venue is not None and venue.strip():
                entry["venue"] = venue.strip()
                store.manuscript["targetVenue"] = entry["venue"]
            atomic_write_json(store.manuscript_path, store.manuscript)
            entry["updatedAt"] = utc_now()
            self._save_index_locked()
            return self.list_workspaces()

    def delete_workspace(self, ws_id: str, *, remove_files: bool = False) -> dict[str, Any]:
        if self.single_mode:
            raise ValueError("单目录模式不支持删除工作区。")
        with self._lock:
            if len(self._index["items"]) <= 1:
                raise ValueError("至少需要保留一个论文工作区。")
            idx = next((i for i, x in enumerate(self._index["items"]) if x["id"] == ws_id), -1)
            if idx < 0:
                raise ValueError(f"未找到工作区 ID: {ws_id}")
            removed = self._index["items"].pop(idx)
            self._stores.pop(ws_id, None)
            if self._index["activeId"] == ws_id:
                self._index["activeId"] = self._index["items"][0]["id"]
            self._save_index_locked()
            if remove_files:
                shutil.rmtree(Path(removed["dataDir"]), ignore_errors=True)
            boot = self.active_store.get_bootstrap()
            boot["workspaces"] = self.list_workspaces()
            return boot

"""Native TexLite Backend Adapter (First-Class Support).

Pure Python 3.10+ stdlib client communicating directly with TexLite's REST API:
  - CookieJar login persistence + automatic 401 re-authentication
  - Config resolution: env vars -> .texlite.env/.env -> ~/.config/texlite-bridge/config.json
  - Project listing & live switching
  - Atomic PUT /api/projects/:id/file (live Yjs browser refresh)
  - Remote latexmk/pdflatex/xelatex compilation & PDF download for in-app preview
  - Inline browser review comments listing & replying

Credentials remain strictly server-side and are NEVER returned to the browser.
"""
from __future__ import annotations

import http.cookiejar
import json
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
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

TEXT_EXTENSIONS = {
    ".tex", ".bib", ".bst", ".cls", ".sty", ".dtx", ".ins", ".ltx",
    ".md", ".txt", ".json", ".yaml", ".yml", ".csv", ".tsv", ".cfg",
    ".def", ".fd", ".clo", ".tikz", ".pgf", ".latexmkrc",
}
TEXT_FILENAMES = {"latexmkrc", ".latexmkrc", "Makefile", "README"}


def _is_text_path(rel_path: str) -> bool:
    p = Path(rel_path)
    return p.name in TEXT_FILENAMES or p.suffix.lower() in TEXT_EXTENSIONS


def _iter_files_flat(entries: list[dict[str, Any]]) -> list[str]:
    out: list[str] = []
    for item in entries:
        if item.get("type") == "directory" or "children" in item:
            if item.get("children"):
                out.extend(_iter_files_flat(item["children"]))
        else:
            p = item.get("path")
            if p:
                out.append(str(p))
    return sorted(set(out))


class TexLiteBackend(LatexBackend):
    backend_type = "texlite"
    display_name = "TexLite"

    def __init__(
        self,
        *,
        data_dir: Path | None = None,
        env_file: Path | None = None,
        base_url: str | None = None,
        username: str | None = None,
        password: str | None = None,
        project_ref: str | None = None,
        cookie_path: Path | None = None,
        opener: urllib.request.OpenerDirector | None = None,
        config_path: Path | None = None,
        global_env_dir: Path | None = None,
    ) -> None:
        self._lock = threading.RLock()
        self.data_dir = data_dir
        self.global_env_dir = global_env_dir
        self.snapshot_dir = (data_dir / "snapshots") if data_dir else (Path.cwd() / "data" / "snapshots")

        file_env: dict[str, str] = {}
        repo_root = Path(__file__).resolve().parent.parent
        candidates: list[Path] = []
        if env_file:
            candidates.append(env_file)
        if os.environ.get("TEXLITE_ENV_FILE"):
            candidates.append(Path(os.environ["TEXLITE_ENV_FILE"]))
        if data_dir:
            candidates.extend([data_dir / ".texlite.env", data_dir / ".env"])
        if global_env_dir:
            candidates.extend([global_env_dir / ".texlite.env", global_env_dir / ".env"])
        candidates.extend([repo_root / ".texlite.env", repo_root / ".env"])
        for cand in candidates:
            if cand.is_file():
                file_env.update(load_env_file(cand))
                break

        bridge_cfg: dict[str, Any] = {}
        cfg_file = config_path or (Path.home() / ".config" / "texlite-bridge" / "config.json")
        if cfg_file.is_file():
            try:
                loaded = json.loads(cfg_file.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    bridge_cfg = loaded
            except Exception:
                bridge_cfg = {}

        self._base_url = (
            base_url
            or os.environ.get("TEXLITE_URL")
            or file_env.get("TEXLITE_URL")
            or str(bridge_cfg.get("url") or "")
        ).strip().rstrip("/")

        self._username = (
            username
            or os.environ.get("TEXLITE_USERNAME")
            or file_env.get("TEXLITE_USERNAME")
            or str(bridge_cfg.get("username") or "")
        ).strip()

        self._password = (
            password
            or os.environ.get("TEXLITE_PASSWORD")
            or file_env.get("TEXLITE_PASSWORD")
            or str(bridge_cfg.get("password") or "")
        )

        self.active_project_ref = (
            project_ref
            or os.environ.get("TEXLITE_PROJECT")
            or file_env.get("TEXLITE_PROJECT")
            or ""
        ).strip()
        self.active_project_id = ""
        self.active_project_name = ""
        self.active_main_file = "main.tex"

        if cookie_path:
            self._cookie_path = cookie_path
        elif data_dir:
            self._cookie_path = data_dir / ".texlite_cookies.txt"
        else:
            self._cookie_path = Path.home() / ".config" / "texlite-bridge" / "cookies.txt"

        self._jar = http.cookiejar.MozillaCookieJar(str(self._cookie_path))
        if self._cookie_path.is_file():
            try:
                self._jar.load(ignore_discard=True, ignore_expires=True)
            except Exception:
                pass
        self._opener = opener or urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(self._jar)
        )

    @property
    def configured(self) -> bool:
        return bool(self._base_url and self._username and self._password)

    def _save_cookies(self) -> None:
        try:
            self._cookie_path.parent.mkdir(parents=True, exist_ok=True)
            self._jar.save(ignore_discard=True, ignore_expires=True)
            if os.name != "nt":
                os.chmod(self._cookie_path, 0o600)
        except Exception:
            pass

    def _ensure_configured(self) -> None:
        if not self.configured:
            raise LatexBackendError(
                "未配置 TexLite 连接凭据（可通过 TEXLITE_URL/TEXLITE_USERNAME/TEXLITE_PASSWORD、"
                ".texlite.env 或 ~/.config/texlite-bridge/config.json 配置）。"
            )

    def _raw_request(
        self,
        method: str,
        path: str,
        *,
        json_body: Any = None,
        headers: dict[str, str] | None = None,
        timeout: int = 120,
    ) -> tuple[int, bytes, dict[str, str]]:
        self._ensure_configured()
        url = self._base_url + path
        req_headers = {"Accept": "application/json", "Origin": self._base_url}
        if headers:
            req_headers.update(headers)
        data = None
        if json_body is not None:
            data = json.dumps(json_body, ensure_ascii=False).encode("utf-8")
            req_headers["Content-Type"] = "application/json"
        req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
        try:
            with self._opener.open(req, timeout=timeout) as resp:
                self._save_cookies()
                return resp.status, resp.read(), dict(resp.headers.items())
        except urllib.error.HTTPError as exc:
            body = b""
            try:
                body = exc.read()
            except Exception:
                pass
            hdrs = dict(exc.headers.items())
            code = exc.code
            exc.close()
            return code, body, hdrs
        except Exception as exc:
            raise LatexBackendError(f"连接 TexLite 失败: {exc}") from exc

    def login(self) -> dict[str, Any]:
        status, body, _ = self._raw_request(
            "POST",
            "/api/auth/login",
            json_body={"username": self._username, "password": self._password},
            timeout=30,
        )
        if status != 200:
            raise LatexBackendError(f"TexLite 登录失败 (HTTP {status}): {body.decode('utf-8', 'replace')[:300]}")
        text = body.decode("utf-8", "replace").strip()
        return json.loads(text) if text else {"ok": True}

    def _request_json(
        self,
        method: str,
        path: str,
        *,
        json_body: Any = None,
        timeout: int = 180,
        retry_auth: bool = True,
    ) -> Any:
        with self._lock:
            status, body, _ = self._raw_request(method, path, json_body=json_body, timeout=timeout)
            if status == 401 and retry_auth:
                self.login()
                status, body, _ = self._raw_request(method, path, json_body=json_body, timeout=timeout)
            text = body.decode("utf-8", "replace")
            if status >= 400:
                raise LatexBackendError(f"TexLite HTTP {status} {method} {path}: {text[:400]}")
            return json.loads(text) if text.strip() else {}

    def _request_bytes(self, method: str, path: str, *, timeout: int = 120) -> bytes:
        with self._lock:
            status, body, _ = self._raw_request(method, path, timeout=timeout)
            if status == 401:
                self.login()
                status, body, _ = self._raw_request(method, path, timeout=timeout)
            if status >= 400:
                raise LatexBackendError(
                    f"TexLite HTTP {status} {method} {path}: {body.decode('utf-8', 'replace')[:400]}"
                )
            return body

    def _project_url(self, project_id: str) -> str:
        if not self._base_url or not project_id:
            return ""
        return f"{self._base_url}/project/{project_id}"

    def get_status(self) -> dict[str, Any]:
        # Intentionally NEVER returns password, cookies, or auth tokens
        return {
            "type": self.backend_type,
            "name": self.display_name,
            "configured": self.configured,
            "baseUrl": self._base_url,
            "username": self._username,
            "activeProjectId": self.active_project_id,
            "activeProjectName": self.active_project_name or self.active_project_ref,
            "projectUrl": self._project_url(self.active_project_id),
            "mainFile": self.active_main_file,
            "supportsProjects": True,
            "supportsComments": True,
            "supportsTrackChanges": False,
            "supportsLiveRefresh": True,
        }

    def list_projects(self) -> list[dict[str, Any]]:
        data = self._request_json("GET", "/api/projects?pageSize=200", timeout=30)
        raw = data.get("projects", data if isinstance(data, list) else [])
        out: list[dict[str, Any]] = []
        for p in raw:
            if not isinstance(p, dict):
                continue
            pid = str(p.get("id") or "")
            name = str(p.get("name") or pid)
            main_file = str(p.get("mainFile") or p.get("main_file") or "main.tex")
            out.append({
                "id": pid,
                "name": name,
                "mainFile": main_file,
                "url": self._project_url(pid),
                "updatedAt": str(p.get("updatedAt") or p.get("updated_at") or ""),
            })
        return out

    def _resolve_project(self, project_ref: str | None = None) -> dict[str, Any]:
        ref = (project_ref or self.active_project_id or self.active_project_ref or "").strip()
        projects = self.list_projects()
        if not projects:
            raise LatexBackendError("TexLite 账号下当前没有可用项目。")
        if not ref:
            chosen = projects[0]
        else:
            chosen = None
            for p in projects:
                if p["id"] == ref:
                    chosen = p
                    break
            if chosen is None:
                exact = [p for p in projects if p["name"].lower() == ref.lower()]
                if len(exact) == 1:
                    chosen = exact[0]
            if chosen is None:
                partial = [p for p in projects if ref.lower() in p["name"].lower()]
                if len(partial) == 1:
                    chosen = partial[0]
                elif len(partial) > 1:
                    names = ", ".join(f"{p['name']} ({p['id']})" for p in partial)
                    raise LatexBackendError(f"匹配到多个 TexLite 项目 '{ref}'：{names}")
            if chosen is None:
                raise LatexBackendError(f"未在 TexLite 找到项目 '{ref}'。")

        if project_ref is None or project_ref == self.active_project_ref or not self.active_project_id:
            self.active_project_id = chosen["id"]
            self.active_project_name = chosen["name"]
            self.active_project_ref = chosen["id"]
            self.active_main_file = chosen.get("mainFile") or "main.tex"
        return chosen

    def select_project(self, project_ref: str) -> dict[str, Any]:
        proj = self._resolve_project(project_ref)
        self.active_project_id = proj["id"]
        self.active_project_name = proj["name"]
        self.active_project_ref = proj["id"]
        self.active_main_file = proj.get("mainFile") or "main.tex"
        return proj

    def list_files(self, project_ref: str | None = None) -> list[str]:
        proj = self._resolve_project(project_ref)
        data = self._request_json("GET", f"/api/projects/{proj['id']}/files", timeout=30)
        entries = data.get("files", data.get("entries", data if isinstance(data, list) else []))
        return _iter_files_flat(entries)

    def read_file(self, path: str = "main.tex", project_ref: str | None = None) -> str:
        proj = self._resolve_project(project_ref)
        q = urllib.parse.urlencode({"path": path})
        data = self._request_json("GET", f"/api/projects/{proj['id']}/file?{q}", timeout=60)
        if "content" not in data:
            raise LatexBackendError(f"TexLite 返回的文件 {path} 缺少 content 字段。")
        return str(data["content"])

    def write_file(
        self,
        path: str,
        content: str,
        *,
        track_changes: bool = False,
        project_ref: str | None = None,
    ) -> dict[str, Any]:
        proj = self._resolve_project(project_ref)
        res = self._request_json(
            "PUT",
            f"/api/projects/{proj['id']}/file",
            json_body={"path": path, "content": content},
            timeout=90,
        )
        return {
            "ok": True,
            "backend": self.backend_type,
            "projectId": proj["id"],
            "projectName": proj["name"],
            "projectUrl": proj["url"],
            "path": path,
            "chars": len(content),
            "liveBrowserRefresh": True,
            "raw": res,
        }

    def create_snapshot(
        self,
        comment: str,
        *,
        tex_file: str = "main.tex",
        content: str | None = None,
        project_ref: str | None = None,
    ) -> dict[str, Any]:
        snap_content = content if content is not None else self.read_file(tex_file, project_ref=project_ref)
        snap_path = save_local_snapshot(self.snapshot_dir, tex_file, snap_content, comment)
        return {"ok": True, "message": f"已留存本地回滚快照: {snap_path.name}", "path": str(snap_path)}

    def compile_project(
        self,
        *,
        engine: str | None = None,
        main_file: str | None = None,
        pdf_dest: Path | None = None,
        project_ref: str | None = None,
    ) -> dict[str, Any]:
        proj = self._resolve_project(project_ref)
        t0 = time.time()
        body: dict[str, Any] = {}
        if engine:
            body["engine"] = engine
        if main_file:
            body["mainFile"] = main_file
        comp = self._request_json(
            "POST",
            f"/api/projects/{proj['id']}/compile",
            json_body=body,
            timeout=600,
        )
        ok = bool(comp.get("ok"))
        log_text = str(comp.get("log") or "")
        log_summary = parse_compile_log(log_text) if log_text else {
            "pages": comp.get("pages"),
            "errorCount": 0,
            "warningCount": 0,
            "errors": [],
            "warnings": [],
            "logTail": "",
        }
        diag = comp.get("diagnostics")
        if isinstance(diag, dict):
            if diag.get("errors") and not log_summary["errors"]:
                log_summary["errors"] = [str(e) for e in diag["errors"][:20]]
                log_summary["errorCount"] = len(log_summary["errors"])
            if diag.get("warnings") and not log_summary["warnings"]:
                log_summary["warnings"] = [str(w) for w in diag["warnings"][:25]]
                log_summary["warningCount"] = len(log_summary["warnings"])

        pdf_bytes = 0
        if ok and pdf_dest is not None:
            try:
                raw_pdf = self._request_bytes("GET", f"/api/projects/{proj['id']}/pdf", timeout=120)
                pdf_bytes = atomic_write_bytes(pdf_dest, raw_pdf)
            except Exception as exc:
                log_summary["warnings"].append(f"缓存最新 PDF 失败（仍可在 TexLite 查看）: {exc}")

        return {
            "ok": ok,
            "status": "success" if ok else str(comp.get("status") or "failed"),
            "backend": self.backend_type,
            "projectId": proj["id"],
            "projectName": proj["name"],
            "projectUrl": proj["url"],
            "buildId": str(comp.get("runId") or comp.get("buildId") or ""),
            "elapsedSec": round(time.time() - t0, 1),
            "pdfBytes": pdf_bytes,
            "hasCachedPdf": bool(pdf_dest and pdf_dest.is_file()),
            "compiledAt": utc_now(),
            **log_summary,
        }

    def list_comments(
        self,
        file_path: str | None = None,
        *,
        project_ref: str | None = None,
    ) -> list[dict[str, Any]]:
        proj = self._resolve_project(project_ref)
        if file_path:
            q = urllib.parse.urlencode({"path": file_path})
            data = self._request_json("GET", f"/api/projects/{proj['id']}/comments?{q}", timeout=30)
            comments = data.get("comments", data if isinstance(data, list) else [])
            for c in comments:
                if isinstance(c, dict):
                    c.setdefault("filePath", file_path)
            return comments

        all_comments: list[dict[str, Any]] = []
        for rel in self.list_files(proj["id"]):
            if not _is_text_path(rel):
                continue
            try:
                q = urllib.parse.urlencode({"path": rel})
                data = self._request_json("GET", f"/api/projects/{proj['id']}/comments?{q}", timeout=20)
                for c in data.get("comments", []):
                    if isinstance(c, dict):
                        c.setdefault("filePath", rel)
                        all_comments.append(c)
            except Exception:
                continue
        return all_comments

    def reply_comment(
        self,
        comment_id: str,
        content: str,
        *,
        project_ref: str | None = None,
    ) -> dict[str, Any]:
        if not comment_id or not content.strip():
            raise LatexBackendError("comment_id 和回复内容不能为空。")
        proj = self._resolve_project(project_ref)
        return self._request_json(
            "POST",
            f"/api/projects/{proj['id']}/comments/{comment_id}/replies",
            json_body={"content": content.strip()},
            timeout=30,
        )

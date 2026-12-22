#!/usr/bin/env python3
"""Paper Workbench Desktop — Unified Apple Liquid Glass Revision & Rebuttal Server.

Zero third-party dependencies (Python 3.10+ stdlib only).
Provides:
  - Unified Apple Liquid Glass Dual-Mode App (Three-Pane Revision Studio + Rebuttal Studio)
  - Multi-Paper Workspace Manager (create, import .tex, switch, rename, remove)
  - Pluggable LaTeX Backends (TexLite first-class, Overleaf MCP w/ strict snapshot guard, Local .tex)
  - Built-in Skills Registry & Prompt Composer
  - Strict Host header allowlist (DNS rebinding guard) + CSRF checks
  - Standard MCP Streamable HTTP JSON-RPC 2.0 endpoint at `/mcp`
"""
from __future__ import annotations

import argparse
import json
import mimetypes
import os
import re
import sys
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

from backends import LatexBackendError
from mcp_server import SUPPORTED_PROTOCOL_VERSIONS, WorkbenchMCPServer
from workbench_store import check_latex_translation_integrity, local_stamp, utc_now
from workspace_manager import WorkspaceManager

ROOT = Path(__file__).resolve().parent
STATIC_DIR = ROOT / "static"
FONTS_DIR = ROOT / "fonts"
MAX_BODY_BYTES = 12 * 1024 * 1024
JOB_ID_RE = re.compile(r"^[a-f0-9]{32}$")
DEFAULT_LOOPBACK_HOSTS = ("127.0.0.1", "localhost", "[::1]")
APP_VERSION = "2.1.0"


def default_desktop_workspaces_root() -> Path:
    if sys.platform == "win32":
        base = os.environ.get("APPDATA") or str(Path.home() / "AppData" / "Roaming")
        return Path(base) / "PaperWorkbench"
    xdg = os.environ.get("XDG_DATA_HOME") or str(Path.home() / ".local" / "share")
    return Path(xdg) / "PaperWorkbench"


def parse_host_header(raw_host: str) -> tuple[str, int | None] | None:
    """Parse and validate an HTTP Host header into (normalized_hostname, optional_port)."""
    s = (raw_host or "").strip()
    if not s or any(ch in s for ch in (" ", "\t", "\r", "\n", "/", "\\", "@", "?", "#")):
        return None
    if s.startswith("["):
        m = re.fullmatch(r"(\[[0-9a-fA-F:]+\])(?::(\d{1,5}))?", s)
        if not m:
            return None
        hostname = m.group(1).lower()
        port_s = m.group(2)
    else:
        m = re.fullmatch(r"([A-Za-z0-9.-]+)(?::(\d{1,5}))?", s)
        if not m:
            return None
        hostname = m.group(1).lower().rstrip(".")
        if not hostname or ".." in hostname:
            return None
        port_s = m.group(2)
    port: int | None = None
    if port_s is not None:
        port = int(port_s)
        if port < 1 or port > 65535:
            return None
    return hostname, port


def build_allowed_hosts(bind_host: str, explicit_hosts: str = "") -> tuple[set[str], set[tuple[str, int]]]:
    """Build strict Host allowlists: (any_port_hostnames, exact_host_port_pairs)."""
    any_port: set[str] = set(DEFAULT_LOOPBACK_HOSTS)
    exact_pairs: set[tuple[str, int]] = set()

    bh = (bind_host or "").strip().lower()
    if bh and bh not in ("0.0.0.0", "::", "[::]", ""):
        norm_bh = f"[{bh}]" if (":" in bh and not bh.startswith("[")) else bh
        parsed = parse_host_header(norm_bh)
        if parsed:
            any_port.add(parsed[0])

    for raw_item in (explicit_hosts or "").split(","):
        item = raw_item.strip()
        if not item:
            continue
        if "*" in item:
            continue
        parsed = parse_host_header(item)
        if not parsed:
            continue
        hname, hport = parsed
        if hport is None:
            any_port.add(hname)
        else:
            exact_pairs.add((hname, hport))
    return any_port, exact_pairs


def is_host_allowed(raw_host: str, any_port: set[str], exact_pairs: set[tuple[str, int]]) -> bool:
    parsed = parse_host_header(raw_host)
    if parsed is None:
        return False
    hname, hport = parsed
    if hname in any_port:
        return True
    if hport is not None and (hname, hport) in exact_pairs:
        return True
    return False


def _origin_matches_host(origin_or_ref: str, host_header: str) -> bool:
    parsed_o = urlparse(origin_or_ref)
    o_host = parsed_o.hostname
    if not o_host:
        return False
    o_port = parsed_o.port or (443 if parsed_o.scheme == "https" else 80 if parsed_o.scheme == "http" else None)
    parsed_h = parse_host_header(host_header)
    if parsed_h is None:
        return False
    h_name, h_port = parsed_h
    h_name_clean = h_name.strip("[]")
    if o_host.lower().strip("[]") != h_name_clean:
        return False
    if h_port is not None and o_port is not None and o_port != h_port:
        return False
    return True


def make_handler(
    manager: WorkspaceManager,
    mcp: WorkbenchMCPServer,
    allowed_any_port: set[str],
    allowed_exact_pairs: set[tuple[str, int]],
):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt: str, *args: Any) -> None:
            if self.command == "GET" and (self.path.startswith("/api/rebuttal/jobs/") or self.path.startswith("/fonts/")):
                return
            print(f"[{local_stamp()}] {self.address_string()} {fmt % args}", flush=True)

        def _validate_host(self) -> bool:
            raw_host = self.headers.get("Host") or ""
            if is_host_allowed(raw_host, allowed_any_port, allowed_exact_pairs):
                return True
            raw = json.dumps({"ok": False, "error": "forbidden_host"}, ensure_ascii=False).encode("utf-8")
            self.send_response(HTTPStatus.FORBIDDEN)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            if self.command != "HEAD":
                try:
                    self.wfile.write(raw)
                except (BrokenPipeError, ConnectionResetError):
                    pass
            return False

        def _validate_csrf_for_browser_write(self) -> tuple[bool, int, str]:
            ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
            if ctype != "application/json":
                return False, HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "写接口仅接受 application/json 请求。"
            sfs = (self.headers.get("Sec-Fetch-Site") or "").strip().lower()
            if sfs in ("cross-site",):
                return False, HTTPStatus.FORBIDDEN, "禁止跨站写请求（Sec-Fetch-Site）。"
            raw_host = self.headers.get("Host") or ""
            origin = (self.headers.get("Origin") or "").strip()
            if origin:
                if origin == "null" or not _origin_matches_host(origin, raw_host):
                    return False, HTTPStatus.FORBIDDEN, "禁止跨源或跨端口写请求（Origin）。"
            referer = (self.headers.get("Referer") or "").strip()
            if not origin and referer:
                if not _origin_matches_host(referer, raw_host):
                    return False, HTTPStatus.FORBIDDEN, "禁止跨源写请求（Referer）。"
            return True, HTTPStatus.OK, ""

        def _send_json(
            self,
            payload: Any,
            status: int = HTTPStatus.OK,
            extra_headers: dict[str, str] | None = None,
            *,
            cors_mcp: bool = False,
        ) -> None:
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            if cors_mcp:
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Access-Control-Expose-Headers", "Mcp-Session-Id")
            if extra_headers:
                for k, v in extra_headers.items():
                    self.send_header(k, v)
            self.end_headers()
            if self.command != "HEAD":
                try:
                    self.wfile.write(raw)
                except (BrokenPipeError, ConnectionResetError):
                    pass

        def _send_empty(
            self,
            status: int = HTTPStatus.NO_CONTENT,
            extra_headers: dict[str, str] | None = None,
            *,
            cors_mcp: bool = False,
        ) -> None:
            self.send_response(status)
            self.send_header("Content-Length", "0")
            if cors_mcp:
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Access-Control-Expose-Headers", "Mcp-Session-Id")
            if extra_headers:
                for k, v in extra_headers.items():
                    self.send_header(k, v)
            self.end_headers()

        def _send_bytes(
            self,
            data: bytes,
            ctype: str,
            cache: str = "no-cache",
            extra_headers: dict[str, str] | None = None,
        ) -> None:
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", cache)
            self.send_header("X-Content-Type-Options", "nosniff")
            if extra_headers:
                for k, v in extra_headers.items():
                    self.send_header(k, v)
            self.end_headers()
            if self.command != "HEAD":
                try:
                    self.wfile.write(data)
                except (BrokenPipeError, ConnectionResetError):
                    pass

        def _read_json_any(self) -> Any:
            cl = int(self.headers.get("Content-Length", "0"))
            if cl <= 0:
                return {}
            if cl > MAX_BODY_BYTES:
                raise ValueError("请求体过大。")
            raw = self.rfile.read(cl)
            return json.loads(raw.decode("utf-8"))

        def _read_json_dict(self) -> dict[str, Any]:
            obj = self._read_json_any()
            if not isinstance(obj, dict):
                raise ValueError("JSON 请求体必须为对象。")
            return obj

        def do_OPTIONS(self) -> None:
            if not self._validate_host():
                return
            path = urlparse(self.path).path
            if path == "/mcp":
                self.send_response(HTTPStatus.NO_CONTENT)
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
                self.send_header("Access-Control-Allow-Headers", "Content-Type, Accept, Mcp-Session-Id")
                self.send_header("Access-Control-Expose-Headers", "Mcp-Session-Id")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            self._send_empty(HTTPStatus.NO_CONTENT)

        def do_HEAD(self) -> None:
            self.do_GET()

        def do_DELETE(self) -> None:
            if not self._validate_host():
                return
            path = urlparse(self.path).path
            if path == "/mcp":
                sid = self.headers.get("Mcp-Session-Id") or self.headers.get("mcp-session-id") or ""
                if sid:
                    mcp.close_session(sid)
                self._send_empty(HTTPStatus.NO_CONTENT, cors_mcp=True)
                return
            self._send_json({"ok": False, "error": "not_found"}, HTTPStatus.NOT_FOUND)

        def do_PUT(self) -> None:
            self._handle_write()

        def do_POST(self) -> None:
            self._handle_write()

        def do_GET(self) -> None:
            if not self._validate_host():
                return
            parsed = urlparse(self.path)
            path = parsed.path
            qs = parse_qs(parsed.query)
            store = manager.active_store

            try:
                if path == "/api/health":
                    self._send_json({
                        "ok": True,
                        "service": "paper-workbench",
                        "version": APP_VERSION,
                        "activeWorkspaceId": manager.active_id,
                        "activeBackend": store.backends.active_name,
                        "mcpEndpoint": "/mcp",
                        "toolCount": len(mcp.get_tools_metadata()),
                    })
                    return

                if path == "/api/bootstrap":
                    boot = store.get_bootstrap()
                    boot["workspaces"] = manager.list_workspaces()
                    boot["appVersion"] = APP_VERSION
                    self._send_json(boot)
                    return

                if path == "/api/workspaces":
                    self._send_json({"ok": True, **manager.list_workspaces()})
                    return

                if path == "/api/revision/stage":
                    self._send_json({"ok": True, **store.get_workflow_summary()})
                    return

                if path == "/api/revision/local-requests":
                    st_filter = (qs.get("status") or ["all"])[0]
                    iid_filter = (qs.get("itemId") or [None])[0]
                    self._send_json({
                        "ok": True,
                        "localRequests": store.list_local_requests(status=st_filter, item_id=iid_filter),
                    })
                    return

                if path == "/api/mcp/info":
                    host = self.headers.get("Host") or "127.0.0.1:18092"
                    self._send_json({
                        "ok": True,
                        "endpoint": f"http://{host}/mcp",
                        "protocolVersions": list(SUPPORTED_PROTOCOL_VERSIONS),
                        "tools": mcp.get_tools_metadata(),
                        "stdioCommand": ["python", "mcp_stdio.py", "--url", f"http://{host}/mcp"],
                    })
                    return

                if path == "/mcp":
                    self._send_json({
                        "name": "paper-workbench",
                        "transport": "streamable-http",
                        "protocolVersions": list(SUPPORTED_PROTOCOL_VERSIONS),
                        "hint": "Send JSON-RPC 2.0 POST requests to /mcp.",
                    }, cors_mcp=True)
                    return

                # ---- Revision exports ----
                if path in ("/api/revision/export/backup", "/api/export/backup"):
                    boot = store.get_bootstrap()
                    raw = json.dumps({
                        "exportedAt": utc_now(),
                        "schema": "paper-revision-backup-v1",
                        "revisionState": boot["revisionState"],
                        "state": boot["revisionState"],
                        "pushHistory": boot["pushHistory"],
                    }, ensure_ascii=False, indent=2).encode("utf-8")
                    self._send_bytes(raw, "application/json; charset=utf-8", "no-store", {
                        "Content-Disposition": 'attachment; filename="paper-revision-backup.json"'
                    })
                    return

                # ---- LaTeX / TexLite / Overleaf ----
                if path == "/api/latex/status":
                    self._send_json({"ok": True, **store.backends.get_summary(store.latest_pdf_path)})
                    return

                if path == "/api/latex/projects":
                    bname = (qs.get("backend") or [None])[0]
                    backend = store.backends.get(bname)
                    projects = backend.list_projects() if backend.configured else []
                    self._send_json({"ok": True, "backend": backend.backend_type, "projects": projects})
                    return

                if path == "/api/latex/files":
                    bname = (qs.get("backend") or [None])[0]
                    pref = (qs.get("projectRef") or [None])[0]
                    backend = store.backends.get(bname)
                    files = backend.list_files(project_ref=pref) if backend.configured else []
                    tex_files = [f for f in files if f.lower().endswith(".tex")]
                    self._send_json({
                        "ok": True,
                        "backend": backend.backend_type,
                        "files": files,
                        "texFiles": tex_files,
                    })
                    return

                if path in ("/api/latex/pdf", "/api/overleaf/pdf"):
                    if not store.latest_pdf_path.is_file():
                        self._send_json({"ok": False, "error": "尚未缓存编译后的 PDF，请先点击编译或推送。"}, HTTPStatus.NOT_FOUND)
                        return
                    self._send_bytes(
                        store.latest_pdf_path.read_bytes(),
                        "application/pdf",
                        "no-store",
                        {"Content-Disposition": 'inline; filename="manuscript_latest.pdf"'},
                    )
                    return

                if path in ("/api/latex/tex", "/api/overleaf/tex"):
                    if not store.live_tex_path.is_file():
                        self._send_json({"ok": False, "error": "请先点击「同步 LaTeX」拉取最新源码。"}, HTTPStatus.NOT_FOUND)
                        return
                    self._send_bytes(store.live_tex_path.read_bytes(), "text/plain; charset=utf-8", "no-store")
                    return

                if path == "/api/latex/asset":
                    rel_asset = (qs.get("path") or [""])[0]
                    resolved = store.resolve_latex_asset(rel_asset)
                    if not resolved:
                        self._send_json({"ok": False, "error": "未找到对应插图文件"}, HTTPStatus.NOT_FOUND)
                        return
                    asset_path, mime = resolved
                    self._send_bytes(asset_path.read_bytes(), mime, "private, max-age=300")
                    return

                if path == "/api/latex/comments":
                    file_path = (qs.get("file") or [None])[0]
                    bname = (qs.get("backend") or [None])[0]
                    backend = store.backends.get(bname)
                    comments = backend.list_comments(file_path=file_path) if backend.configured else []
                    self._send_json({"ok": True, "backend": backend.backend_type, "comments": comments})
                    return

                # ---- Rebuttal ----
                if path == "/api/rebuttal/project":
                    self._send_json(store.reb_source)
                    return

                if path == "/api/rebuttal/state":
                    self._send_json(store.reb_state)
                    return

                if path == "/api/rebuttal/export/html":
                    html_bytes = store.export_offline_rebuttal_html().encode("utf-8")
                    self._send_bytes(html_bytes, "text/html; charset=utf-8", "no-store", {
                        "Content-Disposition": 'attachment; filename="paper-workbench-rebuttal-offline.html"'
                    })
                    return

                if path.startswith("/api/rebuttal/jobs/"):
                    jid = path.removeprefix("/api/rebuttal/jobs/")
                    if not JOB_ID_RE.fullmatch(jid):
                        self._send_json({"error": "invalid_job_id"}, HTTPStatus.BAD_REQUEST)
                        return
                    job = store.get_codex_job(jid)
                    if not job:
                        self._send_json({"error": "not_found"}, HTTPStatus.NOT_FOUND)
                        return
                    self._send_json(job)
                    return

                # ---- Skills ----
                if path == "/api/skills":
                    skill_name = (qs.get("name") or [None])[0]
                    if skill_name:
                        sk = store.skills.get_skill(skill_name, include_body=True)
                        if not sk:
                            self._send_json({"ok": False, "error": "skill_not_found"}, HTTPStatus.NOT_FOUND)
                            return
                        self._send_json({"ok": True, "skill": sk})
                        return
                    self._send_json({
                        "ok": True,
                        "active": store.skills.get_active_names(),
                        "items": store.skills.list_skills(include_body=False),
                    })
                    return

                # ---- Usage Issues ----
                if path == "/api/issues":
                    st = (qs.get("status") or ["all"])[0]
                    self._send_json({"ok": True, "issues": store.list_issues(status=st)})
                    return

                if path == "/api/issues/export":
                    if not store.issues_md_path.is_file():
                        md = "# Paper Workbench — Usage Issues Log\n\n_(No issues logged yet)_\n"
                    else:
                        md = store.issues_md_path.read_text(encoding="utf-8")
                    self._send_bytes(md.encode("utf-8"), "text/markdown; charset=utf-8", "no-store", {
                        "Content-Disposition": 'attachment; filename="usage_issues.md"'
                    })
                    return

                # ---- Self-hosted SIL OFL fonts ----
                if path.startswith("/fonts/"):
                    rel = Path(path[len("/fonts/"):]).name
                    fp = FONTS_DIR / rel
                    if fp.is_file():
                        ctype = "font/woff2" if fp.suffix == ".woff2" else (mimetypes.guess_type(str(fp))[0] or "application/octet-stream")
                        self._send_bytes(fp.read_bytes(), ctype, "public, max-age=604800")
                        return
                    self._send_json({"error": "font_not_found"}, HTTPStatus.NOT_FOUND)
                    return

                # ---- Static frontend files ----
                rel = "index.html" if path in ("", "/") else path.lstrip("/")
                if ".." in rel or "/" in rel:
                    self._send_json({"error": "not_found"}, HTTPStatus.NOT_FOUND)
                    return
                fp = STATIC_DIR / rel
                if fp.is_file():
                    if fp.suffix == ".svg":
                        ctype = "image/svg+xml; charset=utf-8"
                    else:
                        ctype = mimetypes.guess_type(str(fp))[0] or "application/octet-stream"
                        if fp.suffix in (".html", ".css", ".js"):
                            ctype += "; charset=utf-8"
                    self._send_bytes(fp.read_bytes(), ctype, "no-cache")
                    return
                self._send_json({"error": "not_found"}, HTTPStatus.NOT_FOUND)
            except (ValueError, LatexBackendError) as exc:
                self._send_json({"ok": False, "error": str(exc)}, HTTPStatus.BAD_REQUEST)
            except Exception as exc:
                self._send_json({"ok": False, "error": f"服务器内部错误: {exc}"}, HTTPStatus.INTERNAL_SERVER_ERROR)

        def _handle_write(self) -> None:
            if not self._validate_host():
                return
            path = urlparse(self.path).path
            store = manager.active_store
            try:
                # ---- Streamable HTTP MCP Endpoint ----
                if path == "/mcp":
                    payload = self._read_json_any()
                    sid = self.headers.get("Mcp-Session-Id") or self.headers.get("mcp-session-id") or ""
                    if not sid:
                        sid = mcp.create_session()
                    extra = {"Mcp-Session-Id": sid}
                    if isinstance(payload, list):
                        responses = []
                        for item in payload:
                            r = mcp.handle_message(item)
                            if r is not None:
                                responses.append(r)
                        if not responses:
                            self._send_empty(HTTPStatus.ACCEPTED, extra, cors_mcp=True)
                        else:
                            self._send_json(responses, HTTPStatus.OK, extra, cors_mcp=True)
                        return
                    resp = mcp.handle_message(payload)
                    if resp is None:
                        self._send_empty(HTTPStatus.ACCEPTED, extra, cors_mcp=True)
                    else:
                        self._send_json(resp, HTTPStatus.OK, extra, cors_mcp=True)
                    return

                ok_csrf, csrf_code, csrf_msg = self._validate_csrf_for_browser_write()
                if not ok_csrf:
                    self._send_json({"ok": False, "error": csrf_msg}, csrf_code)
                    return

                body = self._read_json_dict()

                # ---- Workspaces ----
                if path == "/api/workspaces/switch":
                    boot = manager.switch_workspace(str(body.get("id") or ""))
                    boot["appVersion"] = APP_VERSION
                    self._send_json({"ok": True, **boot})
                    return
                if path == "/api/workspaces/create":
                    boot = manager.create_workspace(
                        name=str(body.get("name") or ""),
                        venue=str(body.get("venue") or "LaTeX Manuscript"),
                        tex_path=body.get("texPath"),
                        tex_content=body.get("texContent"),
                        tex_filename=str(body.get("texFilename") or "main.tex"),
                        backend=body.get("backend"),
                        project_ref=body.get("projectRef"),
                        tex_file=str(body.get("texFile") or "main.tex"),
                        granularity=str(body.get("granularity") or "section"),
                        recursive=bool(body.get("recursive", True)),
                        from_demo=bool(body.get("fromDemo", False)),
                    )
                    boot["appVersion"] = APP_VERSION
                    self._send_json({"ok": True, **boot})
                    return
                if path == "/api/workspaces/rename":
                    ws = manager.rename_workspace(
                        str(body.get("id") or manager.active_id),
                        name=body.get("name"),
                        venue=body.get("venue"),
                    )
                    self._send_json({"ok": True, "workspaces": ws})
                    return
                if path == "/api/workspaces/delete":
                    boot = manager.delete_workspace(
                        str(body.get("id") or ""),
                        remove_files=bool(body.get("removeFiles", False)),
                    )
                    boot["appVersion"] = APP_VERSION
                    self._send_json({"ok": True, **boot})
                    return
                if path == "/api/workspaces/import-tex":
                    backend_name = body.get("backend")
                    if backend_name in ("texlite", "overleaf", "local") and not body.get("texPath"):
                        boot = store.import_from_backend(
                            str(backend_name),
                            project_ref=body.get("projectRef"),
                            tex_file=str(body.get("texFile") or "main.tex"),
                            brand=str(body.get("name") or store.manuscript.get("brandName") or ""),
                            venue=str(body.get("venue") or store.manuscript.get("targetVenue") or ""),
                            recursive=bool(body.get("recursive", True)),
                            preserve_edits=bool(body.get("preserveEdits", False)),
                        )
                    else:
                        boot = store.import_from_tex_file(
                            Path(str(body.get("texPath") or "")),
                            brand=str(body.get("name") or ""),
                            venue=str(body.get("venue") or ""),
                            granularity=str(body.get("granularity") or "section"),
                            bind_local=True,
                            recursive=bool(body.get("recursive", True)),
                        )
                    boot["workspaces"] = manager.list_workspaces()
                    boot["appVersion"] = APP_VERSION
                    self._send_json({"ok": True, **boot})
                    return

                # ---- Revision Studio ----
                if path in ("/api/revision/state", "/api/state"):
                    res = store.update_revision_state(body)
                    res["bridge"] = store.get_bridge_map()
                    self._send_json(res)
                    return
                if path == "/api/revision/lock":
                    target_ids = body.get("itemIds") if isinstance(body.get("itemIds"), list) else str(body.get("itemId") or "")
                    res = store.revision_set_zh_lock(target_ids, bool(body.get("locked", True)))
                    self._send_json(res)
                    return
                if path == "/api/revision/propose":
                    item = store.revision_propose_edit(
                        str(body["itemId"]),
                        rev_en=body.get("rev_en"),
                        rev_zh=body.get("rev_zh"),
                        changes=body.get("changes"),
                        evidence_note=body.get("evidenceNote"),
                        mark_en_synced=bool(body.get("markEnSynced", True)),
                        status=body.get("status", "pending"),
                    )
                    self._send_json({"ok": True, "item": item, "bridge": store.get_bridge_map()})
                    return
                if path == "/api/revision/stage":
                    res = store.set_workflow_stage(
                        str(body.get("stage") or "macro"),
                        lock_baseline=bool(body.get("lockBaseline", False)),
                        baseline_label=str(body.get("baselineLabel") or ""),
                    )
                    self._send_json(res)
                    return
                if path == "/api/revision/snapshot-a":
                    res = store.save_version_a_snapshot(
                        label=str(body.get("label") or ""),
                        item_id=(str(body["itemId"]) if body.get("itemId") else None),
                    )
                    self._send_json(res)
                    return
                if path == "/api/revision/select-a":
                    res = store.select_version_a(str(body.get("versionId") or "orig"))
                    self._send_json(res)
                    return
                if path == "/api/revision/local-requests":
                    res = store.add_local_request(
                        item_id=str(body["itemId"]),
                        instruction=str(body.get("instruction") or ""),
                        selected_text=str(body.get("selectedText") or ""),
                        lang=str(body.get("lang") or "zh"),
                    )
                    self._send_json(res)
                    return
                if path == "/api/revision/local-requests/status":
                    res = store.update_local_request_status(
                        str(body["id"]),
                        str(body.get("status") or "resolved"),
                        resolution_note=body.get("resolutionNote"),
                    )
                    self._send_json(res)
                    return
                if path == "/api/revision/local-requests/delete":
                    res = store.delete_local_request(str(body["id"]))
                    self._send_json(res)
                    return
                if path == "/api/revision/submission-checklist":
                    res = store.update_submission_checklist(body)
                    self._send_json(res)
                    return
                if path in ("/api/revision/import/backup", "/api/import/backup"):
                    self._send_json(store.import_revision_backup(body))
                    return
                if path in ("/api/revision/reload", "/api/manuscript/reload"):
                    store.reload_manuscript()
                    boot = store.get_bootstrap()
                    boot["workspaces"] = manager.list_workspaces()
                    self._send_json(boot)
                    return

                # ---- LaTeX / TexLite / Overleaf ----
                if path == "/api/latex/configure":
                    res = manager.configure_backend(str(body.get("backend") or ""), body)
                    self._send_json(res)
                    return
                if path == "/api/latex/select":
                    res = store.switch_backend(
                        str(body.get("backend") or store.backends.active_name),
                        project_ref=body.get("projectRef"),
                    )
                    res["workspaces"] = manager.list_workspaces()
                    self._send_json({"ok": True, **res})
                    return
                if path in ("/api/latex/sync", "/api/overleaf/sync"):
                    self._send_json(store.sync_from_latex(tex_file=body.get("texFile"), project_ref=body.get("projectRef")))
                    return
                if path in ("/api/latex/compile", "/api/overleaf/compile"):
                    self._send_json(store.compile_latex(engine=body.get("engine"), main_file=body.get("mainFile")))
                    return
                if path in ("/api/latex/push", "/api/overleaf/push"):
                    item_ids = body.get("itemIds")
                    if not isinstance(item_ids, list) or not all(isinstance(x, str) for x in item_ids):
                        raise ValueError("itemIds 必须为字符串列表。")
                    res = store.push_to_latex(
                        item_ids=item_ids,
                        track_changes=bool(body.get("trackChanges", False)),
                        version_comment=str(body.get("versionComment", "")),
                        do_compile=bool(body.get("compile", True)),
                        engine=body.get("engine"),
                        allow_skip_snapshot=bool(body.get("allowSkipSnapshot", False)),
                    )
                    self._send_json(res)
                    return
                if path == "/api/latex/comments/reply":
                    b = store.backends.get(body.get("backend"))
                    res = b.reply_comment(str(body["commentId"]), str(body["content"]))
                    self._send_json({"ok": True, "result": res})
                    return

                # ---- Rebuttal Studio ----
                if path == "/api/rebuttal/state":
                    self._send_json(store.save_rebuttal_state(body))
                    return
                if path == "/api/rebuttal/project":
                    proj = body.get("project") if "project" in body else body
                    self._send_json(store.save_rebuttal_project(proj, body.get("state")))
                    return
                if path == "/api/rebuttal/link-revision":
                    rev_ids = body.get("revisionIds") or []
                    if not isinstance(rev_ids, list):
                        raise ValueError("revisionIds 必须为字符串数组。")
                    self._send_json(store.rebuttal_link_revision(
                        str(body["pointId"]),
                        [str(x) for x in rev_ids],
                        mode=str(body.get("mode") or "set"),
                    ))
                    return
                if path == "/api/rebuttal/generate":
                    status_code, payload_out = store.start_codex_job(body)
                    self._send_json(payload_out, status_code)
                    return

                # ---- Skills ----
                if path == "/api/skills/active":
                    names = body.get("skills")
                    if not isinstance(names, list) or not all(isinstance(x, str) for x in names):
                        raise ValueError("skills 必须为名称数组。")
                    active = store.skills.set_active_skills(names)
                    self._send_json({
                        "ok": True,
                        "active": active,
                        "items": store.skills.list_skills(include_body=False),
                    })
                    return
                if path == "/api/skills/custom":
                    sk = store.skills.save_custom_skill(
                        name=str(body.get("name") or ""),
                        description=str(body.get("description") or ""),
                        content=str(body.get("content") or ""),
                        scope=str(body.get("scope") or "both"),
                        tags=body.get("tags") if isinstance(body.get("tags"), list) else None,
                        activate=bool(body.get("activate", True)),
                    )
                    self._send_json({
                        "ok": True,
                        "skill": sk,
                        "active": store.skills.get_active_names(),
                        "items": store.skills.list_skills(include_body=False),
                    })
                    return
                if path == "/api/skills/custom/delete":
                    store.skills.delete_custom_skill(str(body.get("name") or ""))
                    self._send_json({
                        "ok": True,
                        "active": store.skills.get_active_names(),
                        "items": store.skills.list_skills(include_body=False),
                    })
                    return
                if path == "/api/skills/refresh":
                    items = store.skills.refresh()
                    self._send_json({"ok": True, "active": store.skills.get_active_names(), "items": items})
                    return
                if path == "/api/skills/compose":
                    task_type = str(body.get("taskType") or "revision")
                    ctx: dict[str, Any] = {}
                    if task_type in ("revision", "local_finetune", "translation") and body.get("itemId"):
                        it = store.revision_get_item(str(body["itemId"]))
                        local_reqs = store.list_local_requests(status="all", item_id=it["id"])
                        if body.get("requestId"):
                            local_reqs = [r for r in local_reqs if r.get("id") == body["requestId"]]
                        else:
                            local_reqs = [r for r in local_reqs if r.get("status") != "resolved"]
                        ctx = {
                            "paperTitle": store.manuscript.get("paperTitle", ""),
                            "targetVenue": store.manuscript.get("targetVenue", ""),
                            "id": it["id"],
                            "code": it.get("code", ""),
                            "title": it.get("title", ""),
                            "zhLocked": bool(it.get("state", {}).get("zhLocked")),
                            "orig_zh": it.get("effectiveOrigZh", ""),
                            "rev_zh": it.get("effectiveRevZh", ""),
                            "orig_en": it.get("orig_en", ""),
                            "rev_en": it.get("effectiveRevEn", ""),
                            "ownerNote": it.get("state", {}).get("ownerNote", ""),
                            "localRequests": local_reqs,
                            "integrity": check_latex_translation_integrity(it.get("orig_en", ""), it.get("effectiveRevEn", "")),
                        }
                    elif task_type == "rebuttal" and body.get("reviewerId"):
                        rv = store.rebuttal_get_reviewer(str(body["reviewerId"]))
                        ctx = {
                            "reviewer": f"{rv['reviewer']['label']} ({rv['reviewer']['id']})",
                            "characterLimit": rv["characterLimit"],
                            "comments": rv["points"],
                            "final_zh": rv["draft"].get("zh", ""),
                            "workspace": rv["draft"].get("workspace", ""),
                        }
                    res = store.skills.compose_prompt(
                        task_type=task_type,
                        context=ctx,
                        skill_names=body.get("skillNames"),
                        extra_instruction=str(body.get("extraInstruction") or ""),
                    )
                    self._send_json({"ok": True, **res})
                    return

                # ---- Usage Issues ----
                if path == "/api/issues":
                    iss = store.log_issue(
                        title=str(body.get("title") or ""),
                        mode=str(body.get("mode") or "revision"),
                        severity=str(body.get("severity") or "medium"),
                        notes=str(body.get("notes") or ""),
                        context=str(body.get("context") or ""),
                    )
                    self._send_json({"ok": True, "issue": iss, "issues": store.list_issues()})
                    return
                if path == "/api/issues/status":
                    iss = store.update_issue_status(str(body.get("id") or ""), str(body.get("status") or "resolved"))
                    self._send_json({"ok": True, "issue": iss, "issues": store.list_issues()})
                    return

                self._send_json({"ok": False, "error": "unknown_endpoint"}, HTTPStatus.NOT_FOUND)
            except (ValueError, LatexBackendError, KeyError, json.JSONDecodeError) as exc:
                self._send_json({"ok": False, "error": str(exc)}, HTTPStatus.BAD_REQUEST)
            except Exception as exc:
                self._send_json({"ok": False, "error": f"服务器内部错误: {exc}"}, HTTPStatus.INTERNAL_SERVER_ERROR)

    return Handler


def create_server(
    *,
    host: str = "127.0.0.1",
    port: int = 18092,
    data_dir: Path | None = None,
    workspaces_root: Path | None = None,
    env_file: Path | None = None,
    preferred_backend: str | None = None,
    include_user_home_skills: bool = True,
    extra_skill_dirs: list[Path] | None = None,
    allowed_hosts: str = "",
) -> tuple[ThreadingHTTPServer, Any, WorkbenchMCPServer]:
    resolved_data = data_dir
    if resolved_data is None and workspaces_root is None:
        env_data = os.environ.get("WORKBENCH_DATA_DIR")
        if env_data:
            resolved_data = Path(env_data)
        else:
            resolved_data = ROOT / "data"

    manager = WorkspaceManager(
        repo_root=ROOT,
        workspaces_root=workspaces_root,
        single_data_dir=resolved_data if workspaces_root is None else None,
        env_file=env_file,
        preferred_backend=preferred_backend,
        include_user_home_skills=include_user_home_skills,
        extra_skill_dirs=extra_skill_dirs,
    )
    mcp = WorkbenchMCPServer(lambda: manager.active_store)
    any_port, exact_pairs = build_allowed_hosts(host, allowed_hosts or os.environ.get("ALLOWED_HOSTS", ""))
    server = ThreadingHTTPServer((host, port), make_handler(manager, mcp, any_port, exact_pairs))
    if manager.single_mode:
        return server, manager.active_store, mcp
    return server, manager, mcp


def main() -> None:
    parser = argparse.ArgumentParser(description="Paper Workbench Desktop — Revision & Rebuttal Studio")
    parser.add_argument("--host", default=os.environ.get("HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "18092")))
    parser.add_argument("--data-dir", type=Path, default=None)
    parser.add_argument("--workspaces-root", type=Path, default=None)
    parser.add_argument("--desktop-mode", action="store_true", help="Use per-user AppData workspaces root and emit READY URL.")
    parser.add_argument("--env-file", type=Path, default=None)
    parser.add_argument("--backend", default=None, help="Preferred LaTeX backend: auto|texlite|overleaf|local")
    parser.add_argument("--allowed-hosts", default=os.environ.get("ALLOWED_HOSTS", ""))
    args = parser.parse_args()

    ws_root = args.workspaces_root
    if args.desktop_mode and ws_root is None and args.data_dir is None:
        ws_root = default_desktop_workspaces_root()

    server, obj, mcp = create_server(
        host=args.host,
        port=args.port,
        data_dir=args.data_dir,
        workspaces_root=ws_root,
        env_file=args.env_file,
        preferred_backend=args.backend,
        allowed_hosts=args.allowed_hosts,
    )
    actual_port = server.server_address[1]
    store = obj.active_store if hasattr(obj, "active_store") else obj
    print(f"READY http://{args.host}:{actual_port}", flush=True)
    print(
        f"[Paper Workbench Desktop] Serving http://{args.host}:{actual_port} "
        f"| backend={store.backends.active_name} "
        f"| skills={len(store.skills.get_active_names())}/{len(store.skills.list_skills())} "
        f"| mcp=/mcp ({len(mcp.get_tools_metadata())} tools) "
        f"| data={store.data_dir}",
        flush=True,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()

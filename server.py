#!/usr/bin/env python3
"""Paper Workbench — Unified Academic Revision & Rebuttal Studio HTTP + MCP Server.

Zero third-party dependencies (Python 3.10+ stdlib only).
Serves:
  - Unified Apple x Linear Optical Lacquer Dual-Mode Web App (Revision + Rebuttal)
  - Pluggable LaTeX Backends (TexLite first-class, Overleaf MCP, Local .tex)
  - Built-in Skills Registry & Prompt Composer
  - Standard MCP Streamable HTTP JSON-RPC 2.0 endpoint at `/mcp`
  - Built-in Usage Issues Log for continuous workflow refinement
"""
from __future__ import annotations

import argparse
import json
import mimetypes
import os
import re
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

from backends import LatexBackendError
from mcp_server import SUPPORTED_PROTOCOL_VERSIONS, WorkbenchMCPServer
from workbench_store import WorkbenchStore, local_stamp, utc_now

ROOT = Path(__file__).resolve().parent
STATIC_DIR = ROOT / "static"
FONTS_DIR = ROOT / "fonts"
MAX_BODY_BYTES = 12 * 1024 * 1024
JOB_ID_RE = re.compile(r"^[a-f0-9]{32}$")


def make_handler(store: WorkbenchStore, mcp: WorkbenchMCPServer):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt: str, *args: Any) -> None:
            if self.command == "GET" and (self.path.startswith("/api/rebuttal/jobs/") or self.path.startswith("/fonts/")):
                return
            print(f"[{local_stamp()}] {self.address_string()} {fmt % args}", flush=True)

        def _send_json(
            self,
            payload: Any,
            status: int = HTTPStatus.OK,
            extra_headers: dict[str, str] | None = None,
        ) -> None:
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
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

        def _send_empty(self, status: int = HTTPStatus.NO_CONTENT, extra_headers: dict[str, str] | None = None) -> None:
            self.send_response(status)
            self.send_header("Content-Length", "0")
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
            self.send_response(HTTPStatus.NO_CONTENT)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Accept, Mcp-Session-Id")
            self.send_header("Access-Control-Expose-Headers", "Mcp-Session-Id")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_HEAD(self) -> None:
            self.do_GET()

        def do_DELETE(self) -> None:
            path = urlparse(self.path).path
            if path == "/mcp":
                sid = self.headers.get("Mcp-Session-Id") or self.headers.get("mcp-session-id") or ""
                if sid:
                    mcp.close_session(sid)
                self._send_empty(HTTPStatus.NO_CONTENT)
                return
            self._send_json({"ok": False, "error": "not_found"}, HTTPStatus.NOT_FOUND)

        def do_PUT(self) -> None:
            self._handle_write()

        def do_POST(self) -> None:
            self._handle_write()

        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            qs = parse_qs(parsed.query)

            try:
                if path == "/api/health":
                    self._send_json({
                        "ok": True,
                        "service": "paper-workbench",
                        "version": "1.0.0",
                        "activeBackend": store.backends.active_name,
                        "mcpEndpoint": "/mcp",
                        "toolCount": len(mcp.get_tools_metadata()),
                    })
                    return

                if path == "/api/bootstrap":
                    self._send_json(store.get_bootstrap())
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
                    })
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
                    ctype = mimetypes.guess_type(str(fp))[0] or "application/octet-stream"
                    if fp.suffix in (".html", ".css", ".js", ".svg"):
                        ctype += "; charset=utf-8"
                    self._send_bytes(fp.read_bytes(), ctype, "no-cache")
                    return
                self._send_json({"error": "not_found"}, HTTPStatus.NOT_FOUND)
            except (ValueError, LatexBackendError) as exc:
                self._send_json({"ok": False, "error": str(exc)}, HTTPStatus.BAD_REQUEST)
            except Exception as exc:
                self._send_json({"ok": False, "error": f"服务器内部错误: {exc}"}, HTTPStatus.INTERNAL_SERVER_ERROR)

        def _handle_write(self) -> None:
            path = urlparse(self.path).path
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
                            self._send_empty(HTTPStatus.ACCEPTED, extra)
                        else:
                            self._send_json(responses, HTTPStatus.OK, extra)
                        return
                    resp = mcp.handle_message(payload)
                    if resp is None:
                        self._send_empty(HTTPStatus.ACCEPTED, extra)
                    else:
                        self._send_json(resp, HTTPStatus.OK, extra)
                    return

                body = self._read_json_dict()

                # ---- Revision Studio ----
                if path in ("/api/revision/state", "/api/state"):
                    res = store.update_revision_state(body)
                    res["bridge"] = store.get_bridge_map()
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
                if path in ("/api/revision/import/backup", "/api/import/backup"):
                    self._send_json(store.import_revision_backup(body))
                    return
                if path in ("/api/revision/reload", "/api/manuscript/reload"):
                    store.reload_manuscript()
                    self._send_json(store.get_bootstrap())
                    return

                # ---- LaTeX / TexLite / Overleaf ----
                if path == "/api/latex/select":
                    res = store.switch_backend(
                        str(body.get("backend") or store.backends.active_name),
                        project_ref=body.get("projectRef"),
                    )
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
                    if task_type == "revision" and body.get("itemId"):
                        it = store.revision_get_item(str(body["itemId"]))
                        ctx = {
                            "paperTitle": store.manuscript.get("paperTitle", ""),
                            "targetVenue": store.manuscript.get("targetVenue", ""),
                            "id": it["id"],
                            "code": it.get("code", ""),
                            "title": it.get("title", ""),
                            "orig_zh": it.get("effectiveOrigZh", ""),
                            "rev_zh": it.get("effectiveRevZh", ""),
                            "orig_en": it.get("orig_en", ""),
                            "rev_en": it.get("effectiveRevEn", ""),
                            "ownerNote": it.get("state", {}).get("ownerNote", ""),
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
    env_file: Path | None = None,
    preferred_backend: str | None = None,
    include_user_home_skills: bool = True,
    extra_skill_dirs: list[Path] | None = None,
) -> tuple[ThreadingHTTPServer, WorkbenchStore, WorkbenchMCPServer]:
    resolved_data = data_dir or Path(os.environ.get("WORKBENCH_DATA_DIR", str(ROOT / "data")))
    store = WorkbenchStore(
        data_dir=resolved_data,
        repo_root=ROOT,
        env_file=env_file,
        preferred_backend=preferred_backend,
        include_user_home_skills=include_user_home_skills,
        extra_skill_dirs=extra_skill_dirs,
    )
    mcp = WorkbenchMCPServer(store)
    server = ThreadingHTTPServer((host, port), make_handler(store, mcp))
    return server, store, mcp


def main() -> None:
    parser = argparse.ArgumentParser(description="Paper Workbench — Unified Academic Revision & Rebuttal Studio")
    parser.add_argument("--host", default=os.environ.get("HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "18092")))
    parser.add_argument("--data-dir", type=Path, default=None)
    parser.add_argument("--env-file", type=Path, default=None)
    parser.add_argument("--backend", default=None, help="Preferred LaTeX backend: auto|texlite|overleaf|local")
    args = parser.parse_args()

    server, store, mcp = create_server(
        host=args.host,
        port=args.port,
        data_dir=args.data_dir,
        env_file=args.env_file,
        preferred_backend=args.backend,
    )
    print(
        f"[Paper Workbench] Serving http://{args.host}:{args.port} "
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

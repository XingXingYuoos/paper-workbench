"""Overleaf MCP Backend Adapter.

Pure Python 3.10+ stdlib client communicating with an Overleaf MCP Streamable HTTP
endpoint over HTTPS with CookieJar + Mcp-Session-Id persistence.
Credentials remain strictly server-side (never exposed to the browser).
"""
from __future__ import annotations

import http.cookiejar
import json
import os
import re
import ssl
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from .base import (
    LatexBackend,
    LatexBackendError,
    apply_unique_anchor_patches,
    atomic_write_bytes,
    load_env_file,
    parse_compile_log,
    utc_now,
)

_SNAPSHOT_ERROR_RE = re.compile(
    r"(?:\b(?:error|failed|failure|denied|forbidden|unauthorized|exception|invalid|unable\s+to|cannot|not\s+found|timed?\s*out)\b|"
    r"失败|错误|拒绝|未找到|无法|异常|超时)",
    re.I,
)
_SNAPSHOT_CONFIRM_RE = re.compile(
    r"(?:\b(?:created|saved|labeled|labelled|ok|success|succeeded|snapshot)\b|"
    r"\b(?:version|id|label)\s*(?:#|:|=|\s)\s*[A-Za-z0-9_-]+|"
    r"已创建|已保存|已标记|创建成功|保存成功|快照成功)",
    re.I,
)


def validate_snapshot_response(raw: Any) -> str:
    """Strictly validate Overleaf `create_version` response semantics."""
    if not isinstance(raw, str):
        raise LatexBackendError(
            f"Overleaf create_version 返回非文本响应（type={type(raw).__name__}），无法确认快照已创建。"
        )
    text = raw.strip()
    if not text:
        raise LatexBackendError("Overleaf create_version 返回空响应，无法确认历史快照已创建。")
    if text[0] in ("{", "[", '"') or text.lower() in ("null", "true", "false") or re.fullmatch(r"-?\d+(?:\.\d+)?", text):
        try:
            parsed = json.loads(text)
        except json.JSONDecodeError:
            parsed = None
        else:
            if parsed is None or parsed is False or parsed == "" or parsed == [] or parsed == {}:
                raise LatexBackendError(f"Overleaf create_version 返回无效/空 JSON 结果：{text[:120]}")
            if isinstance(parsed, dict):
                if parsed.get("error") or parsed.get("isError") is True:
                    raise LatexBackendError(f"Overleaf create_version 返回错误：{text[:200]}")
                if parsed.get("ok") is False or parsed.get("success") is False:
                    raise LatexBackendError(f"Overleaf create_version 返回未成功状态：{text[:200]}")
                status_val = str(parsed.get("status", "")).strip().lower()
                if status_val in ("error", "failed", "failure", "denied", "rejected", "skipped"):
                    raise LatexBackendError(f"Overleaf create_version 返回失败状态 ({status_val})：{text[:200]}")
                has_confirm_field = (
                    parsed.get("ok") is True
                    or parsed.get("success") is True
                    or status_val in ("ok", "success", "created", "saved", "labeled", "labelled")
                    or any(
                        parsed.get(k) not in (None, "", False) and bool(str(parsed.get(k)).strip())
                        for k in ("id", "version", "versionId", "labelId", "v")
                    )
                )
                if not has_confirm_field:
                    raise LatexBackendError(
                        f"Overleaf create_version 响应缺少可验证的成功/版本标识字段：{text[:200]}"
                    )
                return text
            if isinstance(parsed, str):
                text = parsed.strip()
                if not text:
                    raise LatexBackendError("Overleaf create_version 返回空字符串结果，无法确认历史快照已创建。")
            else:
                raise LatexBackendError(
                    f"Overleaf create_version 返回无法识别的 JSON 类型：{text[:120]}"
                )
    if _SNAPSHOT_ERROR_RE.search(text):
        raise LatexBackendError(f"Overleaf create_version 返回失败或错误消息：{text[:200]}")
    if not _SNAPSHOT_CONFIRM_RE.search(text):
        raise LatexBackendError(
            f"Overleaf create_version 返回内容无法从协议明确确认快照已创建：{text[:200]}"
        )
    return text


class OverleafBackend(LatexBackend):
    backend_type = "overleaf"
    display_name = "Overleaf MCP"

    def __init__(
        self,
        *,
        data_dir: Path | None = None,
        env_file: Path | None = None,
        mcp_url: str | None = None,
        token: str | None = None,
        project_url: str | None = None,
        global_env_dir: Path | None = None,
    ) -> None:
        self._lock = threading.RLock()
        self.global_env_dir = global_env_dir
        self._req_id = 0
        self._session_id: str | None = None
        self._initialized = False
        self._cookie_jar = http.cookiejar.CookieJar()
        self._ssl_ctx = ssl.create_default_context()
        self._opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(self._cookie_jar),
            urllib.request.HTTPSHandler(context=self._ssl_ctx),
        )

        file_env: dict[str, str] = {}
        repo_root = Path(__file__).resolve().parent.parent
        candidates: list[Path] = []
        if env_file:
            candidates.append(env_file)
        if os.environ.get("OVERLEAF_ENV_FILE"):
            candidates.append(Path(os.environ["OVERLEAF_ENV_FILE"]))
        if data_dir:
            candidates.extend([data_dir / ".overleaf.env", data_dir / ".env"])
        if global_env_dir:
            candidates.extend([global_env_dir / ".overleaf.env", global_env_dir / ".env"])
        candidates.extend([
            repo_root / ".overleaf.env",
            repo_root / ".env",
            Path.home() / ".config" / "paper-workbench" / "overleaf.env",
            Path.home() / ".config" / "paper-revision-workbench" / "overleaf.env",
        ])
        for cand in candidates:
            if cand.is_file():
                file_env.update(load_env_file(cand))
                break

        self._mcp_url = (
            mcp_url
            or os.environ.get("OVERLEAF_MCP_URL")
            or file_env.get("OVERLEAF_MCP_URL", "")
        ).strip()
        self._token = (
            token
            or os.environ.get("OVERLEAF_TOKEN")
            or os.environ.get("OVERLEAF_MCP_TOKEN")
            or file_env.get("OVERLEAF_TOKEN")
            or file_env.get("OVERLEAF_MCP_TOKEN", "")
        ).strip()

        m = re.search(r"/project/([A-Za-z0-9_-]+)/mcp/?$", self._mcp_url)
        self.project_id = m.group(1) if m else ""
        explicit_url = (
            project_url
            or os.environ.get("OVERLEAF_PROJECT_URL")
            or file_env.get("OVERLEAF_PROJECT_URL", "")
        ).strip()
        if explicit_url:
            self.project_url = explicit_url
        elif self._mcp_url.rstrip("/").endswith("/mcp"):
            self.project_url = self._mcp_url.rstrip("/")[: -len("/mcp")]
        else:
            self.project_url = ""

    @property
    def configured(self) -> bool:
        return bool(self._mcp_url and self._token)

    def get_status(self) -> dict[str, Any]:
        return {
            "type": self.backend_type,
            "name": self.display_name,
            "configured": self.configured,
            "mcpUrl": self._mcp_url,
            "activeProjectId": self.project_id,
            "activeProjectName": f"Overleaf {self.project_id[:8]}" if self.project_id else "",
            "projectUrl": self.project_url,
            "mainFile": "main.tex",
            "supportsProjects": False,
            "supportsComments": True,
            "supportsTrackChanges": True,
            "supportsLiveRefresh": True,
        }

    def _next_id(self) -> int:
        self._req_id += 1
        return self._req_id

    def _reset_session(self) -> None:
        self._session_id = None
        self._initialized = False
        self._cookie_jar.clear()

    def _post_raw(self, payload: dict[str, Any], timeout: int = 120) -> list[dict[str, Any]]:
        if not self.configured:
            raise LatexBackendError(
                "未配置 Overleaf MCP 连接凭据（请创建 .overleaf.env 或设置 OVERLEAF_MCP_URL 与 OVERLEAF_TOKEN）。"
            )
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "Authorization": f"Bearer {self._token}",
            "User-Agent": "Paper-Workbench/1.0",
        }
        if self._session_id:
            headers["Mcp-Session-Id"] = self._session_id
        req = urllib.request.Request(self._mcp_url, data=body, headers=headers, method="POST")
        try:
            with self._opener.open(req, timeout=timeout) as resp:
                sid = resp.headers.get("Mcp-Session-Id") or resp.headers.get("mcp-session-id")
                if sid:
                    self._session_id = sid
                status = resp.status
                ctype = (resp.headers.get("Content-Type") or "").lower()
                raw_text = resp.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError as exc:
            err_body = ""
            try:
                err_body = exc.read().decode("utf-8", errors="replace")[:400]
            except Exception:
                pass
            code = exc.code
            exc.close()
            raise LatexBackendError(f"Overleaf MCP HTTP {code}: {err_body}") from exc
        except Exception as exc:
            raise LatexBackendError(f"连接 Overleaf 失败: {exc}") from exc

        if status == 202 or not raw_text.strip():
            return []

        if "text/event-stream" in ctype:
            messages: list[dict[str, Any]] = []
            for event in re.split(r"\r?\n\r?\n", raw_text):
                data_lines = [ln[5:].lstrip() for ln in event.splitlines() if ln.startswith("data:")]
                if not data_lines:
                    continue
                chunk = "\n".join(data_lines).strip()
                if not chunk or chunk == "[DONE]":
                    continue
                try:
                    parsed = json.loads(chunk)
                    if isinstance(parsed, dict):
                        messages.append(parsed)
                except json.JSONDecodeError:
                    continue
            return messages

        parsed = json.loads(raw_text)
        if isinstance(parsed, list):
            return [x for x in parsed if isinstance(x, dict)]
        if isinstance(parsed, dict):
            return [parsed]
        return []

    def _ensure_initialized(self) -> None:
        if self._initialized and self._session_id:
            return
        self._reset_session()
        init_req = {
            "jsonrpc": "2.0",
            "id": self._next_id(),
            "method": "initialize",
            "params": {
                "protocolVersion": "2025-03-26",
                "capabilities": {},
                "clientInfo": {"name": "paper-workbench", "version": "1.0.0"},
            },
        }
        msgs = self._post_raw(init_req, timeout=30)
        if not msgs:
            raise LatexBackendError("Overleaf initialize 返回空响应（未收到服务端结果）。")
        for m in msgs:
            if "error" in m:
                raise LatexBackendError(f"Overleaf 初始化失败: {m['error']}")
        try:
            self._post_raw({"jsonrpc": "2.0", "method": "notifications/initialized"}, timeout=15)
        except LatexBackendError:
            pass
        self._initialized = True

    def call_tool(self, name: str, arguments: dict[str, Any] | None = None, timeout: int = 120) -> str:
        with self._lock:
            last_err: Exception | None = None
            for attempt in range(2):
                try:
                    self._ensure_initialized()
                    req = {
                        "jsonrpc": "2.0",
                        "id": self._next_id(),
                        "method": "tools/call",
                        "params": {"name": name, "arguments": arguments or {}},
                    }
                    msgs = self._post_raw(req, timeout=timeout)
                    if not msgs:
                        raise LatexBackendError(f"Overleaf MCP {name} 返回空响应（未收到 JSON-RPC result）。")
                    msg = msgs[-1]
                    if "error" in msg:
                        raise LatexBackendError(f"Overleaf MCP {name} error: {msg['error']}")
                    if "result" not in msg or not isinstance(msg.get("result"), dict):
                        raise LatexBackendError(f"Overleaf MCP {name} 响应缺少有效的 result 对象。")
                    res = msg["result"]
                    content = res.get("content") or []
                    parts = [
                        c.get("text", "")
                        for c in content
                        if isinstance(c, dict) and c.get("type") == "text"
                    ]
                    joined = "\n".join(parts)
                    if res.get("isError"):
                        raise LatexBackendError(f"Overleaf 工具 {name} 返回错误: {joined[:600]}")
                    return joined
                except LatexBackendError as exc:
                    last_err = exc
                    if attempt == 0 and any(k in str(exc) for k in ("HTTP 400", "HTTP 403", "HTTP 404", "session")):
                        self._reset_session()
                        continue
                    raise
            raise LatexBackendError(str(last_err))

    def list_projects(self) -> list[dict[str, Any]]:
        if not self.configured:
            return []
        return [{
            "id": self.project_id or "overleaf-default",
            "name": f"Overleaf ({self.project_id[:8]})" if self.project_id else "Overleaf Project",
            "mainFile": "main.tex",
            "url": self.project_url,
            "updatedAt": "",
        }]

    def select_project(self, project_ref: str) -> dict[str, Any]:
        projects = self.list_projects()
        if not projects:
            raise LatexBackendError("未配置 Overleaf 项目。")
        return projects[0]

    def list_files(self, project_ref: str | None = None) -> list[str]:
        raw = self.call_tool("list_files", {}, timeout=45)
        try:
            obj = json.loads(raw)
            if isinstance(obj, list):
                return sorted(str(x.get("path", x) if isinstance(x, dict) else x) for x in obj)
        except Exception:
            pass
        return [ln.strip() for ln in raw.splitlines() if ln.strip()]

    def read_file(self, path: str = "main.tex", project_ref: str | None = None) -> str:
        return self.call_tool("read_file", {"path": path}, timeout=60)

    def write_file(
        self,
        path: str,
        content: str,
        *,
        track_changes: bool = False,
        project_ref: str | None = None,
    ) -> dict[str, Any]:
        args: dict[str, Any] = {"path": path, "content": content}
        if track_changes:
            args["trackChanges"] = True
        msg = self.call_tool("write_file", args, timeout=60)
        return {
            "ok": True,
            "backend": self.backend_type,
            "projectId": self.project_id,
            "projectUrl": self.project_url,
            "path": path,
            "message": msg[:200],
        }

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
        live_tex = self.read_file(path, project_ref=project_ref)
        patched = apply_unique_anchor_patches(live_tex, patches)
        snap = {"ok": True, "message": "无改动跳过快照"}
        if patched["applied"]:
            try:
                snap = self.create_snapshot(version_comment or "Before Paper Workbench Push")
            except Exception as exc:
                if not allow_skip_snapshot:
                    raise LatexBackendError(
                        f"写入前 Overleaf 快照创建失败或未获协议确认，已中止推送（零云端写入）：{exc}"
                    ) from exc
                snap = {"ok": False, "message": f"未确认历史快照（已按显式选项跳过）：{exc}"}
            if track_changes:
                use_crlf = patched["useCrlf"]
                for op in patched["applied"]:
                    old_s = op["old"].replace("\n", "\r\n") if use_crlf else op["old"]
                    new_s = op["new"].replace("\n", "\r\n") if use_crlf else op["new"]
                    self.call_tool(
                        "edit_file",
                        {"path": path, "oldString": old_s, "newString": new_s, "trackChanges": True},
                        timeout=60,
                    )
            else:
                self.write_file(path, patched["content"], track_changes=False)
        return {
            "ok": True,
            "path": path,
            "applied": patched["applied"],
            "skipped": patched["skipped"],
            "content": patched["content"],
            "contentNorm": patched["contentNorm"],
            "snapshot": snap,
        }

    def create_snapshot(
        self,
        comment: str,
        *,
        tex_file: str = "main.tex",
        content: str | None = None,
        project_ref: str | None = None,
    ) -> dict[str, Any]:
        msg = self.call_tool("create_version", {"comment": comment}, timeout=30)
        confirmed = validate_snapshot_response(msg)
        return {"ok": True, "message": confirmed[:200]}

    def compile_project(
        self,
        *,
        engine: str | None = None,
        main_file: str | None = None,
        pdf_dest: Path | None = None,
        project_ref: str | None = None,
    ) -> dict[str, Any]:
        t0 = time.time()
        raw = self.call_tool("compile", {}, timeout=180)
        comp = self._parse_kv_or_json(raw)
        build_id = str(comp.get("buildId") or "")
        clsi_id = str(comp.get("clsiServerId") or "")
        status = str(comp.get("status") or "unknown")
        log_summary: dict[str, Any] = {
            "pages": None,
            "errorCount": 0,
            "warningCount": 0,
            "errors": [],
            "warnings": [],
            "logTail": "",
        }
        pdf_bytes = 0
        if build_id:
            try:
                args = {"buildId": build_id}
                if clsi_id:
                    args["clsiServerId"] = clsi_id
                log_text = self.call_tool("get_compile_log", args, timeout=60)
                log_summary = parse_compile_log(log_text)
            except Exception as exc:
                log_summary["warnings"].append(f"读取编译日志失败: {exc}")
            if status == "success" and pdf_dest is not None:
                try:
                    args = {"buildId": build_id, "file": "output.pdf"}
                    if clsi_id:
                        args["clsiServerId"] = clsi_id
                    link_raw = self.call_tool("get_output_file_link", args, timeout=45)
                    m = re.search(r"https?://\S+", link_raw)
                    pdf_url = m.group(0).rstrip('",\' )') if m else link_raw.strip()
                    if pdf_url.startswith("http"):
                        req = urllib.request.Request(pdf_url, headers={"User-Agent": "Paper-Workbench/1.0"})
                        with urllib.request.urlopen(req, context=self._ssl_ctx, timeout=90) as resp:
                            pdf_bytes = atomic_write_bytes(pdf_dest, resp.read())
                except Exception as exc:
                    log_summary["warnings"].append(f"缓存最新 PDF 失败（仍可在 Overleaf 查看）: {exc}")

        return {
            "ok": status == "success",
            "status": status,
            "backend": self.backend_type,
            "projectId": self.project_id,
            "projectUrl": self.project_url,
            "buildId": build_id,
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
        args = {"path": file_path} if file_path else {}
        raw = self.call_tool("list_comments", args, timeout=45)
        try:
            obj = json.loads(raw)
            if isinstance(obj, list):
                return obj
            if isinstance(obj, dict) and isinstance(obj.get("comments"), list):
                return obj["comments"]
        except Exception:
            pass
        return []

    def reply_comment(
        self,
        comment_id: str,
        content: str,
        *,
        project_ref: str | None = None,
    ) -> dict[str, Any]:
        raw = self.call_tool(
            "reply_to_comment",
            {"threadId": comment_id, "commentId": comment_id, "content": content},
            timeout=30,
        )
        return {"ok": True, "raw": raw}

    @staticmethod
    def _parse_kv_or_json(text: str) -> dict[str, Any]:
        t = text.strip()
        try:
            obj = json.loads(t)
            if isinstance(obj, dict):
                return obj
        except Exception:
            pass
        out: dict[str, Any] = {}
        for key in ("status", "buildId", "clsiServerId"):
            m = re.search(rf'"{key}"\s*:\s*"([^"]+)"|{key}\s*[:=]\s*([^\s,\n]+)', t)
            if m:
                out[key] = m.group(1) or m.group(2)
        return out

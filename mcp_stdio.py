#!/usr/bin/env python3
"""Standalone MCP stdio entrypoint for Paper Workbench (zero third-party dependencies).

Drop straight into Antigravity, Codex, Claude Code, or Cursor MCP configuration!

Modes:
  1. Direct local workspace mode (default):
       python3 mcp_stdio.py --data-dir ./data
  2. Live HTTP server proxy mode (shares live memory with open browser UI):
       python3 mcp_stdio.py --url http://127.0.0.1:18092/mcp
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from mcp_server import WorkbenchMCPServer
from workbench_store import WorkbenchStore


def _configure_stdio() -> None:
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8")
            except Exception:
                pass


def _write_jsonrpc(obj: Any) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


class HttpProxyDispatcher:
    def __init__(self, url: str) -> None:
        self.url = url
        self.session_id: str | None = None

    def handle_message(self, msg: Any) -> dict[str, Any] | None:
        raw = json.dumps(msg, ensure_ascii=False).encode("utf-8")
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        if self.session_id:
            headers["Mcp-Session-Id"] = self.session_id
        req = urllib.request.Request(self.url, data=raw, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=180) as resp:
                sid = resp.headers.get("Mcp-Session-Id") or resp.headers.get("mcp-session-id")
                if sid:
                    self.session_id = sid
                if resp.status == 202:
                    return None
                body = resp.read().decode("utf-8", errors="replace").strip()
                return json.loads(body) if body else None
        except urllib.error.HTTPError as exc:
            err_text = exc.read().decode("utf-8", errors="replace")[:400]
            if isinstance(msg, dict) and "id" in msg:
                return {
                    "jsonrpc": "2.0",
                    "id": msg["id"],
                    "error": {"code": -32000, "message": f"HTTP {exc.code}: {err_text}"},
                }
            return None
        except Exception as exc:
            if isinstance(msg, dict) and "id" in msg:
                return {
                    "jsonrpc": "2.0",
                    "id": msg["id"],
                    "error": {"code": -32000, "message": f"Proxy connection error: {exc}"},
                }
            return None


def main() -> None:
    _configure_stdio()
    parser = argparse.ArgumentParser(description="Paper Workbench MCP stdio server")
    parser.add_argument(
        "--data-dir",
        type=Path,
        default=Path(os.environ.get("WORKBENCH_DATA_DIR", str(Path(__file__).resolve().parent / "data"))),
        help="Workspace data directory (direct mode)",
    )
    parser.add_argument(
        "--url",
        default=os.environ.get("WORKBENCH_MCP_URL", ""),
        help="Optional running server /mcp URL to proxy to (e.g. http://127.0.0.1:18092/mcp)",
    )
    parser.add_argument("--env-file", type=Path, default=None, help="Optional .env / .texlite.env / .overleaf.env file")
    parser.add_argument("--backend", default=None, help="Preferred LaTeX backend: auto|texlite|overleaf|local")
    args = parser.parse_args()

    if args.url.strip():
        dispatcher: Any = HttpProxyDispatcher(args.url.strip())
    else:
        store = WorkbenchStore(
            data_dir=args.data_dir,
            repo_root=Path(__file__).resolve().parent,
            env_file=args.env_file,
            preferred_backend=args.backend,
        )
        dispatcher = WorkbenchMCPServer(store)

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            payload = json.loads(line)
        except json.JSONDecodeError as exc:
            _write_jsonrpc({
                "jsonrpc": "2.0",
                "id": None,
                "error": {"code": -32700, "message": f"Parse error: {exc}"},
            })
            continue

        if isinstance(payload, list):
            responses = []
            for item in payload:
                resp = dispatcher.handle_message(item)
                if resp is not None:
                    responses.append(resp)
            if responses:
                _write_jsonrpc(responses)
        else:
            resp = dispatcher.handle_message(payload)
            if resp is not None:
                _write_jsonrpc(resp)


if __name__ == "__main__":
    main()

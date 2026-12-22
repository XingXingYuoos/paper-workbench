"""Comprehensive Automated Verification Suite for Paper Workbench.

Covers:
  1. Revision Studio REST API (list, ZH edit + auto zhNeedsEnSync, propose edit, status, backup/restore)
  2. Rebuttal Studio REST API (reviewers/comments, Final + Scratchpad, exact Unicode char limit incl.
     spaces/punctuation/newlines, Rebuttal <-> Revision Bridge, offline single-file HTML export)
  3. Skills Registry API (discovery, custom skill CRUD, active persistence, prompt composition)
  4. Local TeX backend (safe unique-anchor patch, conflict rejection, automatic snapshot, local comments)
  5. TexLite backend mocked HTTP end-to-end test (auth retry, projects, read, PUT write, compile + PDF,
     inline comments/replies, credential non-leakage) + optional read-only live smoke test
  6. MCP Streamable HTTP `/mcp` end-to-end tests (initialize, notifications, ping, tools/list,
     resources/list, resources/read, tools/call across all 5 categories)
  7. Standalone `mcp_stdio.py` subprocess JSON-RPC tests (both direct --data-dir and --url proxy)
  8. `import_tex.py` LaTeX parser test
  9. Static HTML/JS integrity checks (DOM ID cross-check, zero external CDN, optional `node --check`)
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

from backends.base import LatexBackendError
from backends.local_tex import LocalTexBackend
from backends.overleaf import OverleafBackend
from backends.texlite import TexLiteBackend
from import_tex import parse_manuscript
from mcp_server import TOOLS_SCHEMA
from rebuttal_engine import check_char_limit
from server import create_server


def http_json(
    url: str,
    *,
    method: str = "GET",
    body: Any = None,
    headers: dict[str, str] | None = None,
) -> tuple[int, Any, dict[str, str]]:
    req_headers = {"Accept": "application/json"}
    if headers:
        req_headers.update(headers)
    data = None
    if body is not None:
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        req_headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return resp.status, (json.loads(raw) if raw.strip() else None), dict(resp.headers.items())
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(raw)
        except Exception:
            parsed = raw
        return exc.code, parsed, dict(exc.headers.items())


def http_raw(url: str) -> tuple[int, bytes, dict[str, str]]:
    with urllib.request.urlopen(url, timeout=30) as resp:
        return resp.status, resp.read(), dict(resp.headers.items())


class PaperWorkbenchIntegrationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp_dir = Path(tempfile.mkdtemp(prefix="pw-test-"))
        self.data_dir = self.tmp_dir / "data"
        self.extra_skills = self.tmp_dir / "extra_skills"
        (self.extra_skills / "test-discovery-skill").mkdir(parents=True)
        (self.extra_skills / "test-discovery-skill" / "SKILL.md").write_text(
            "---\n"
            "name: test-discovery-skill\n"
            "description: Synthetic skill for automated discovery tests.\n"
            "scope: both\n"
            "tags:\n"
            "  - test\n"
            "---\n\n"
            "# Test Discovery Skill\n\n"
            "- **Rule One**: Never invent numbers.\n",
            encoding="utf-8",
        )
        self.server, self.store, self.mcp = create_server(
            host="127.0.0.1",
            port=0,
            data_dir=self.data_dir,
            preferred_backend="local",
            include_user_home_skills=False,
            extra_skill_dirs=[self.extra_skills],
        )
        self.port = self.server.server_address[1]
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)
        shutil.rmtree(self.tmp_dir, ignore_errors=True)

    # ------------------------------------------------------------------
    # 1. Core HTTP & Revision Studio API
    # ------------------------------------------------------------------
    def test_01_revision_api_workflow_and_backup(self) -> None:
        code, html_bytes, _ = http_raw(f"{self.base_url}/")
        self.assertEqual(code, 200)
        self.assertIn(b"Paper Workbench", html_bytes)

        code, boot, _ = http_json(f"{self.base_url}/api/bootstrap")
        self.assertEqual(code, 200)
        self.assertEqual(boot["latex"]["activeBackend"], "local")
        self.assertGreaterEqual(len(boot["manuscript"]["items"]), 4)

        # Direct ZH edit auto-flags zhNeedsEnSync
        code, res, _ = http_json(
            f"{self.base_url}/api/revision/state",
            method="POST",
            body={"items": {"intro-p2": {"rev_zh": "手工改写后的中文段落示例。", "ownerNote": "请同步成紧凑英文"}}},
        )
        self.assertEqual(code, 200)
        self.assertTrue(res["ok"])

        queue = self.store.revision_list_zh_sync_queue()
        self.assertTrue(any(q["id"] == "intro-p2" for q in queue))

        # Propose English sync clears zhNeedsEnSync
        code, prop, _ = http_json(
            f"{self.base_url}/api/revision/propose",
            method="POST",
            body={
                "itemId": "intro-p2",
                "rev_en": "Existing domain generalization methods align source statistics under a coarse uniform-shift assumption.",
                "status": "approved",
            },
        )
        self.assertEqual(code, 200)
        self.assertFalse(prop["item"]["state"]["zhNeedsEnSync"])
        self.assertEqual(prop["item"]["state"]["status"], "approved")

        # Export & Restore Revision Backup
        code, backup_bytes, _ = http_raw(f"{self.base_url}/api/revision/export/backup")
        self.assertEqual(code, 200)
        backup_obj = json.loads(backup_bytes.decode("utf-8"))
        self.assertIn("revisionState", backup_obj)

        # Mutate status then restore from backup
        http_json(f"{self.base_url}/api/revision/state", method="POST", body={"items": {"intro-p2": {"status": "needs_work"}}})
        code, restored, _ = http_json(f"{self.base_url}/api/revision/import/backup", method="POST", body=backup_obj)
        self.assertEqual(code, 200)
        self.assertTrue(restored["ok"])
        self.assertEqual(self.store.revision_get_item("intro-p2")["state"]["status"], "approved")

    # ------------------------------------------------------------------
    # 2. Rebuttal Studio API + Char Limit + Bridge + Offline HTML Export
    # ------------------------------------------------------------------
    def test_02_rebuttal_api_bridge_and_offline_html(self) -> None:
        # Strict char counting: spaces, punctuation, and newlines ALL count
        sample = "Hello, world!\nLine 2."
        chk = check_char_limit(sample, limit=20)
        self.assertEqual(chk["charCount"], len(sample))
        self.assertEqual(chk["charCount"], 21)
        self.assertFalse(chk["withinLimit"])
        self.assertEqual(chk["overBy"], 1)

        # Upsert new reviewer & comment via store/API
        res = self.store.rebuttal_upsert_comment(
            reviewer_id="R3",
            reviewer_label="Reviewer 3",
            score=7,
            section="W",
            title="Need ablation clarity",
            original_en="Please clarify the ablation table.",
            original_zh="请澄清消融表格。",
        )
        self.assertTrue(res["ok"])
        pid = res["pointId"]

        # Update Final + Scratchpad
        draft_res = self.store.rebuttal_update_draft("R3", zh="我们将在修订稿中补充消融说明。", workspace="核对 Table 2 数值", status="writing")
        self.assertEqual(draft_res["draft"]["status"], "writing")

        # Reject over-limit consolidated save by default
        with self.assertRaises(ValueError):
            self.store.rebuttal_save_consolidated("R3", english="A" * 1501, chinese="过长测试")

        # Accept within-limit consolidated save
        ok_save = self.store.rebuttal_save_consolidated("R3", english="We appreciate the suggestion.\nTable 2 now reports all ablations.", chinese="感谢建议，表 2 已补充消融。")
        self.assertTrue(ok_save["charCheck"]["withinLimit"])

        # Rebuttal <-> Revision Bridge via REST API
        code, link_res, _ = http_json(
            f"{self.base_url}/api/rebuttal/link-revision",
            method="POST",
            body={"pointId": pid, "revisionIds": ["intro-p1", "method-p1"], "mode": "set"},
        )
        self.assertEqual(code, 200)
        self.assertEqual(link_res["linkedRevisions"], ["intro-p1", "method-p1"])
        # Verify reverse lookup appears on Revision item!
        rev_item = self.store.revision_get_item("method-p1")
        self.assertTrue(any(x["pointId"] == pid for x in rev_item["linkedRebuttals"]))

        # Standalone Offline Single-File HTML Export
        code, html_bytes, hdrs = http_raw(f"{self.base_url}/api/rebuttal/export/html")
        self.assertEqual(code, 200)
        html_text = html_bytes.decode("utf-8")
        self.assertIn("<!doctype html>", html_text.lower())
        self.assertIn("Reviewer 3", html_text)
        self.assertIn("Need ablation clarity", html_text)
        self.assertNotIn("https://cdn.", html_text)
        self.assertIn("attachment;", hdrs.get("Content-Disposition", ""))

    # ------------------------------------------------------------------
    # 3. Built-in Skills Registry & Prompt Composer
    # ------------------------------------------------------------------
    def test_03_skills_registry_discovery_custom_and_compose(self) -> None:
        code, data, _ = http_json(f"{self.base_url}/api/skills")
        self.assertEqual(code, 200)
        names = {s["name"] for s in data["items"]}
        self.assertIn("restrained-academic-revision", names)
        self.assertIn("rebuttal-precision-discipline", names)
        self.assertIn("test-discovery-skill", names)

        # Save custom skill into data/custom_skills/
        code, created, _ = http_json(
            f"{self.base_url}/api/skills/custom",
            method="POST",
            body={
                "name": "venue-clarity-custom",
                "description": "Custom clarity check",
                "scope": "revision",
                "content": "## Rules\n1. **Keep active voice** in method descriptions.",
                "activate": True,
            },
        )
        self.assertEqual(code, 200)
        self.assertIn("venue-clarity-custom", created["active"])
        self.assertTrue((self.data_dir / "custom_skills" / "venue-clarity-custom" / "SKILL.md").is_file())

        # Set active skills & verify persistence in workbench_config.json
        code, act, _ = http_json(
            f"{self.base_url}/api/skills/active",
            method="POST",
            body={"skills": ["restrained-academic-revision", "venue-clarity-custom"]},
        )
        self.assertEqual(code, 200)
        self.assertEqual(act["active"], ["restrained-academic-revision", "venue-clarity-custom"])
        cfg = json.loads((self.data_dir / "workbench_config.json").read_text(encoding="utf-8"))
        self.assertEqual(cfg["activeSkills"], ["restrained-academic-revision", "venue-clarity-custom"])

        # Compose prompt with active skills for Revision & Rebuttal
        code, comp_rev, _ = http_json(
            f"{self.base_url}/api/skills/compose",
            method="POST",
            body={"taskType": "revision", "itemId": "intro-p1"},
        )
        self.assertEqual(code, 200)
        self.assertIn("venue-clarity-custom", comp_rev["activeSkills"])
        self.assertIn("Keep active voice", comp_rev["prompt"])
        self.assertIn("smith2023ts", comp_rev["prompt"])

        # Delete custom skill
        code, deleted, _ = http_json(
            f"{self.base_url}/api/skills/custom/delete",
            method="POST",
            body={"name": "venue-clarity-custom"},
        )
        self.assertEqual(code, 200)
        self.assertNotIn("venue-clarity-custom", deleted["active"])

    # ------------------------------------------------------------------
    # 4. Local TeX Backend Safe Patch, Conflict Rejection & Snapshots
    # ------------------------------------------------------------------
    def test_04_local_tex_backend_safe_patch_and_conflict(self) -> None:
        local = LocalTexBackend(data_dir=self.data_dir)
        orig_text = local.read_file("main.tex")
        self.assertIn("select the nearest prototype for feature alignment.", orig_text)

        # Safe unique-anchor patch succeeds & creates backup snapshot
        res = local.patch_file(
            "main.tex",
            [{
                "label": "Method P1",
                "old": "At inference time, we compute the Euclidean distance between the target sample and each source prototype, and select the nearest prototype for feature alignment.",
                "new": "During single-subject inference, we compute temperature-scaled soft weights over locked source prototypes.",
            }],
            version_comment="Unit test patch",
        )
        self.assertEqual(len(res["applied"]), 1)
        self.assertTrue(res["snapshot"]["ok"])
        snaps = list((self.data_dir / "snapshots").glob("*.bak"))
        self.assertGreaterEqual(len(snaps), 1)
        self.assertIn("temperature-scaled soft weights", local.read_file("main.tex"))

        # Conflict rejection when anchor no longer exists
        with self.assertRaises(LatexBackendError):
            local.patch_file(
                "main.tex",
                [{"label": "Drifted", "old": "nonexistent anchor string in tex", "new": "replacement"}],
            )

    # ------------------------------------------------------------------
    # 5. TexLite Backend Mocked HTTP End-to-End + Security Non-Leakage
    # ------------------------------------------------------------------
    def test_05_texlite_backend_mocked_http(self) -> None:
        state: dict[str, Any] = {
            "authed": False,
            "files": {"main.tex": "\\section{Intro}\nOriginal TexLite sentence.\n"},
            "comments": [{"id": "c-101", "filePath": "main.tex", "author": "Advisor", "content": "Tighten wording", "replies": []}],
        }

        class MockTexLiteHandler(BaseHTTPRequestHandler):
            def log_message(self, fmt: str, *args: Any) -> None:
                pass

            def _send(self, code: int, payload: Any, ctype: str = "application/json") -> None:
                raw = payload if isinstance(payload, bytes) else json.dumps(payload).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(raw)))
                if self.path == "/api/auth/login" and code == 200:
                    self.send_header("Set-Cookie", "tl_sid=mocktoken; Path=/")
                self.end_headers()
                self.wfile.write(raw)

            def _check_auth(self) -> bool:
                return "tl_sid=mocktoken" in (self.headers.get("Cookie") or "")

            def do_POST(self) -> None:
                cl = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(cl).decode("utf-8")) if cl else {}
                if self.path == "/api/auth/login":
                    if body.get("username") == "demo" and body.get("password") == "secret-pw":
                        state["authed"] = True
                        self._send(200, {"ok": True, "user": "demo"})
                    else:
                        self._send(401, {"error": "bad creds"})
                    return
                if not self._check_auth():
                    self._send(401, {"error": "unauthorized"})
                    return
                if self.path == "/api/projects/p-1/compile":
                    self._send(200, {"ok": True, "runId": "run-42", "log": "Output written on main.pdf (8 pages, 12345 bytes)."})
                    return
                if self.path == "/api/projects/p-1/comments/c-101/replies":
                    rep = {"id": "r-1", "content": body["content"]}
                    state["comments"][0]["replies"].append(rep)
                    self._send(200, {"ok": True, "reply": rep})
                    return
                self._send(404, {"error": "not found"})

            def do_GET(self) -> None:
                if not self._check_auth():
                    self._send(401, {"error": "unauthorized"})
                    return
                if self.path.startswith("/api/projects?"):
                    self._send(200, {"projects": [{"id": "p-1", "name": "DemoPaper", "mainFile": "main.tex"}]})
                elif self.path == "/api/projects/p-1/files":
                    self._send(200, {"files": [{"path": "main.tex", "type": "file"}]})
                elif self.path.startswith("/api/projects/p-1/file?"):
                    self._send(200, {"content": state["files"]["main.tex"]})
                elif self.path == "/api/projects/p-1/pdf":
                    self._send(200, b"%PDF-1.4\n%MockPDF\n", ctype="application/pdf")
                elif self.path.startswith("/api/projects/p-1/comments"):
                    self._send(200, {"comments": state["comments"]})
                else:
                    self._send(404, {"error": "not found"})

            def do_PUT(self) -> None:
                if not self._check_auth():
                    self._send(401, {"error": "unauthorized"})
                    return
                cl = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(cl).decode("utf-8"))
                state["files"][body["path"]] = body["content"]
                self._send(200, {"ok": True})

        mock_srv = ThreadingHTTPServer(("127.0.0.1", 0), MockTexLiteHandler)
        mock_port = mock_srv.server_address[1]
        mt = threading.Thread(target=mock_srv.serve_forever, daemon=True)
        mt.start()
        try:
            tl = TexLiteBackend(
                data_dir=self.data_dir,
                base_url=f"http://127.0.0.1:{mock_port}",
                username="demo",
                password="secret-pw",
                cookie_path=self.tmp_dir / "tl_cookies.txt",
            )
            self.assertTrue(tl.configured)
            # Credential non-leakage check
            status_dump = json.dumps(tl.get_status())
            self.assertNotIn("secret-pw", status_dump)
            self.assertNotIn("mocktoken", status_dump)

            # Auto-login on 401 + list & select project
            projs = tl.list_projects()
            self.assertEqual(len(projs), 1)
            self.assertEqual(projs[0]["id"], "p-1")
            tl.select_project("DemoPaper")

            # Patch live file via PUT
            patch_res = tl.patch_file(
                "main.tex",
                [{"old": "Original TexLite sentence.", "new": "Revised TexLite sentence."}],
                version_comment="Test TexLite Patch",
            )
            self.assertEqual(len(patch_res["applied"]), 1)
            self.assertIn("Revised TexLite sentence.", state["files"]["main.tex"])

            # Compile & cache PDF
            pdf_out = self.tmp_dir / "out.pdf"
            comp = tl.compile_project(pdf_dest=pdf_out)
            self.assertTrue(comp["ok"])
            self.assertEqual(comp["pages"], 8)
            self.assertTrue(pdf_out.is_file())
            self.assertTrue(pdf_out.read_bytes().startswith(b"%PDF-1.4"))

            # Inline comments & reply
            comments = tl.list_comments("main.tex")
            self.assertEqual(len(comments), 1)
            tl.reply_comment("c-101", "Done, tightened wording.")
            self.assertEqual(len(state["comments"][0]["replies"]), 1)
        finally:
            mock_srv.shutdown()
            mock_srv.server_close()
            mt.join(timeout=5)

    # ------------------------------------------------------------------
    # 6. MCP Streamable HTTP `/mcp` End-to-End Tests
    # ------------------------------------------------------------------
    def test_06_mcp_streamable_http_end_to_end(self) -> None:
        mcp_url = f"{self.base_url}/mcp"

        # 1) initialize
        code, init_resp, hdrs = http_json(
            mcp_url,
            method="POST",
            body={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "test", "version": "1.0"}},
            },
        )
        self.assertEqual(code, 200)
        sid = hdrs.get("Mcp-Session-Id") or hdrs.get("mcp-session-id")
        self.assertTrue(sid)
        self.assertEqual(init_resp["result"]["serverInfo"]["name"], "paper-workbench")

        # 2) notifications/initialized -> 202
        code, _, _ = http_json(
            mcp_url,
            method="POST",
            headers={"Mcp-Session-Id": sid},
            body={"jsonrpc": "2.0", "method": "notifications/initialized"},
        )
        self.assertEqual(code, 202)

        # 3) tools/list -> all 29 tools present
        code, tlist, _ = http_json(
            mcp_url,
            method="POST",
            headers={"Mcp-Session-Id": sid},
            body={"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
        )
        self.assertEqual(code, 200)
        tool_names = {t["name"] for t in tlist["result"]["tools"]}
        self.assertEqual(len(tool_names), len(TOOLS_SCHEMA))
        expected_tools = {
            "skills_list", "skills_get_active", "skills_set_active", "skills_read", "skills_compose_prompt",
            "revision_list_items", "revision_set_zh_lock", "revision_get_item", "revision_propose_edit", "revision_set_status",
            "revision_add_note", "revision_list_zh_sync_queue", "revision_sync_from_latex", "revision_push_to_latex",
            "revision_get_workflow_stage", "revision_set_workflow_stage", "revision_list_local_requests", "revision_resolve_local_request",
            "rebuttal_list_reviewers", "rebuttal_get_reviewer", "rebuttal_upsert_comment", "rebuttal_update_draft",
            "rebuttal_save_consolidated", "rebuttal_check_char_limit", "rebuttal_link_revision",
            "latex_status", "latex_list_projects", "latex_read_file", "latex_patch_file", "latex_compile",
            "latex_list_comments", "latex_reply_comment",
            "issues_list", "issues_log",
        }
        self.assertEqual(tool_names, expected_tools)

        def call_tool(req_id: int, name: str, arguments: dict[str, Any]) -> Any:
            st_code, resp, _ = http_json(
                mcp_url,
                method="POST",
                headers={"Mcp-Session-Id": sid},
                body={"jsonrpc": "2.0", "id": req_id, "method": "tools/call", "params": {"name": name, "arguments": arguments}},
            )
            self.assertEqual(st_code, 200)
            self.assertFalse(resp["result"]["isError"], f"Tool {name} failed: {resp}")
            return json.loads(resp["result"]["content"][0]["text"])

        # Skills tools
        sk_list = call_tool(10, "skills_list", {})
        self.assertIn("restrained-academic-revision", sk_list["active"])
        composed = call_tool(11, "skills_compose_prompt", {"task_type": "revision", "item_id": "abs-main"})
        self.assertIn("Abstract", composed["prompt"])

        # Revision tools + Local LaTeX sync & push
        sync_res = call_tool(12, "revision_sync_from_latex", {})
        self.assertTrue(sync_res["ok"])
        call_tool(13, "revision_set_status", {"item_id": "intro-p1", "status": "approved"})
        call_tool(14, "revision_add_note", {"item_id": "intro-p1", "note": "MCP test note"})
        push_res = call_tool(15, "revision_push_to_latex", {"item_ids": ["intro-p1"], "compile": False})
        self.assertEqual(push_res["appliedCount"], 1)
        self.assertIn("near-expert accuracy", (self.data_dir / "main.tex").read_text(encoding="utf-8"))

        # Rebuttal tools
        revs = call_tool(16, "rebuttal_list_reviewers", {})
        self.assertGreaterEqual(len(revs), 2)
        chk = call_tool(17, "rebuttal_check_char_limit", {"text": "abc def\nghi", "limit": 10})
        self.assertEqual(chk["charCount"], 11)
        self.assertFalse(chk["withinLimit"])
        lk = call_tool(18, "rebuttal_link_revision", {"point_id": "R2-Q01", "revision_ids": ["abs-main", "method-p1"], "mode": "set"})
        self.assertEqual(lk["linkedRevisions"], ["abs-main", "method-p1"])

        # Issues tools
        logged = call_tool(19, "issues_log", {"title": "Keyboard focus polish", "mode": "ui", "severity": "low", "notes": "Test note"})
        self.assertEqual(logged["id"], "ISS-001")
        listed = call_tool(20, "issues_list", {})
        self.assertEqual(len(listed), 1)
        self.assertTrue((self.data_dir / "usage_issues.md").is_file())
        self.assertIn("Keyboard focus polish", (self.data_dir / "usage_issues.md").read_text(encoding="utf-8"))

        # Resources
        code, rlist, _ = http_json(
            mcp_url,
            method="POST",
            headers={"Mcp-Session-Id": sid},
            body={"jsonrpc": "2.0", "id": 21, "method": "resources/list", "params": {}},
        )
        self.assertEqual(code, 200)
        self.assertGreaterEqual(len(rlist["result"]["resources"]), 5)

        code, rread, _ = http_json(
            mcp_url,
            method="POST",
            headers={"Mcp-Session-Id": sid},
            body={"jsonrpc": "2.0", "id": 22, "method": "resources/read", "params": {"uri": "workbench://skills/active"}},
        )
        self.assertEqual(code, 200)
        self.assertIn("restrained-academic-revision", rread["result"]["contents"][0]["text"])

    # ------------------------------------------------------------------
    # 7. Standalone `mcp_stdio.py` Subprocess Tests (Direct & HTTP Proxy)
    # ------------------------------------------------------------------
    def test_07_mcp_stdio_subprocess_direct_and_proxy(self) -> None:
        rpc_input = "\n".join([
            json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "stdio-test", "version": "1.0"}}}),
            json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}),
            json.dumps({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}),
            json.dumps({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "rebuttal_check_char_limit", "arguments": {"text": "Test 123\n", "limit": 100}}}),
        ]) + "\n"

        # Mode A: Direct --data-dir
        proc_direct = subprocess.run(
            [sys.executable, str(REPO_ROOT / "mcp_stdio.py"), "--data-dir", str(self.data_dir), "--backend", "local"],
            input=rpc_input,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=30,
        )
        self.assertEqual(proc_direct.returncode, 0, proc_direct.stderr)
        lines = [json.loads(ln) for ln in proc_direct.stdout.splitlines() if ln.strip()]
        self.assertEqual(len(lines), 3)
        self.assertEqual(lines[0]["id"], 1)
        self.assertEqual(len(lines[1]["result"]["tools"]), len(TOOLS_SCHEMA))
        res_direct = json.loads(lines[2]["result"]["content"][0]["text"])
        self.assertEqual(res_direct["charCount"], 9)

        # Mode B: Proxy --url http://127.0.0.1:<port>/mcp
        proc_proxy = subprocess.run(
            [sys.executable, str(REPO_ROOT / "mcp_stdio.py"), "--url", f"{self.base_url}/mcp"],
            input=rpc_input,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=30,
        )
        self.assertEqual(proc_proxy.returncode, 0, proc_proxy.stderr)
        proxy_lines = [json.loads(ln) for ln in proc_proxy.stdout.splitlines() if ln.strip()]
        self.assertEqual(len(proxy_lines), 3)
        self.assertEqual(len(proxy_lines[1]["result"]["tools"]), len(TOOLS_SCHEMA))

    # ------------------------------------------------------------------
    # 8. `import_tex.py` Parser Test
    # ------------------------------------------------------------------
    def test_08_import_tex_parser(self) -> None:
        tex_src = (REPO_ROOT / "examples" / "demo_workspace" / "main.tex").read_text(encoding="utf-8")
        ms = parse_manuscript(tex_src, brand_name="ParseTest", target_venue="ICML", tex_file="main.tex")
        self.assertEqual(ms["brandName"], "ParseTest")
        self.assertGreaterEqual(len(ms["sections"]), 3)
        self.assertGreaterEqual(len(ms["items"]), 4)
        # Verify every extracted orig_en uniquely matches in main.tex
        for item in ms["items"]:
            self.assertEqual(tex_src.count(item["orig_en"]), 1)

    # ------------------------------------------------------------------
    # 9. Frontend Static Integrity & DOM ID Cross-Check
    # ------------------------------------------------------------------
    def test_09_frontend_dom_ids_and_js_syntax(self) -> None:
        html = (REPO_ROOT / "static" / "index.html").read_text(encoding="utf-8")
        css = (REPO_ROOT / "static" / "style.css").read_text(encoding="utf-8")
        js = (REPO_ROOT / "static" / "app.js").read_text(encoding="utf-8")

        # Zero external CDN links in static assets
        for label, content in (("index.html", html), ("style.css", css)):
            self.assertNotIn("fonts.googleapis.com", content, f"External Google Fonts in {label}")
            self.assertNotIn("cdn.jsdelivr.net", content, f"External CDN in {label}")
            self.assertNotIn("unpkg.com", content, f"External CDN in {label}")

        # Every $('id') lookup in app.js MUST exist in index.html
        html_ids = set(re.findall(r'\bid="([^"]+)"', html))
        # Also allow dynamically rendered IDs created inside JS innerHTML templates
        dyn_ids = set(re.findall(r'id="([^"$]+)"', js))
        all_known_ids = html_ids | dyn_ids
        js_refs = set(re.findall(r"\$\(\s*'([^']+)'\s*\)", js))
        missing = sorted(js_refs - all_known_ids)
        self.assertEqual(missing, [], f"Broken DOM ID references in app.js: {missing}")

        # Verify JS syntax with `node --check` if node is installed
        node_bin = shutil.which("node")
        if node_bin:
            proc = subprocess.run([node_bin, "--check", str(REPO_ROOT / "static" / "app.js")], capture_output=True, text=True)
            self.assertEqual(proc.returncode, 0, f"JS syntax error: {proc.stderr}")

    # ------------------------------------------------------------------
    # 10. Optional Live Read-Only TexLite Smoke Test (when local bridge config exists)
    # ------------------------------------------------------------------
    def test_10_optional_live_texlite_readonly_smoke(self) -> None:
        cfg_path = Path.home() / ".config" / "texlite-bridge" / "config.json"
        if not cfg_path.is_file():
            self.skipTest("Local texlite-bridge config not present; skipping live read-only smoke test.")
        tl = TexLiteBackend(data_dir=self.data_dir)
        self.assertTrue(tl.configured)
        # Verify no credentials exposed by get_status()
        status_json = json.dumps(tl.get_status())
        raw_cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
        if raw_cfg.get("password"):
            self.assertNotIn(str(raw_cfg["password"]), status_json)
        # Live non-destructive read-only list_projects
        projects = tl.list_projects()
        self.assertIsInstance(projects, list)

    # ------------------------------------------------------------------
    # 11. Multi-Workspace Management & Live MCP Workspace Switching
    # ------------------------------------------------------------------
    def test_11_multi_workspace_and_live_mcp_switch(self) -> None:
        ws_root = self.tmp_dir / "ws-root"
        tex_copy_dir = self.tmp_dir / "custom-paper"
        tex_copy_dir.mkdir(parents=True)
        src_tex = (REPO_ROOT / "examples" / "demo_workspace" / "main.tex").read_text(encoding="utf-8")
        custom_tex = src_tex.replace(
            "Robust Sleep Staging across Clinical Cohorts",
            "Custom Multi-Workspace Paper Title",
        )
        tex_file = tex_copy_dir / "custom_main.tex"
        tex_file.write_text(custom_tex, encoding="utf-8")

        srv, _, _ = create_server(
            host="127.0.0.1",
            port=0,
            workspaces_root=ws_root,
            preferred_backend="local",
            include_user_home_skills=False,
        )
        port = srv.server_address[1]
        base = f"http://127.0.0.1:{port}"
        th = threading.Thread(target=srv.serve_forever, daemon=True)
        th.start()
        try:
            code, ws_list, _ = http_json(f"{base}/api/workspaces")
            self.assertEqual(code, 200)
            self.assertFalse(ws_list["singleMode"])
            self.assertEqual(len(ws_list["items"]), 1)
            demo_id = ws_list["activeId"]

            # Create a second workspace importing custom_main.tex
            code, created, _ = http_json(
                f"{base}/api/workspaces/create",
                method="POST",
                body={
                    "name": "Custom Paper",
                    "venue": "ICML 2027",
                    "texPath": str(tex_file),
                },
            )
            self.assertEqual(code, 200, created)
            self.assertEqual(created["manuscript"]["brandName"], "Custom Paper")
            self.assertEqual(created["manuscript"]["texFile"], "custom_main.tex")
            custom_id = created["workspaces"]["activeId"]
            self.assertNotEqual(custom_id, demo_id)

            # Verify MCP dynamically sees the newly switched active workspace
            code, mcp_res, _ = http_json(
                f"{base}/mcp",
                method="POST",
                body={
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "tools/call",
                    "params": {"name": "revision_get_item", "arguments": {"item_id": "abs-main"}},
                },
            )
            self.assertEqual(code, 200)
            self.assertFalse(mcp_res["result"].get("isError"), mcp_res)
            mcp_payload = json.loads(mcp_res["result"]["content"][0]["text"])
            self.assertIn("orig_en", mcp_payload)

            code, mcp_list, _ = http_json(
                f"{base}/mcp",
                method="POST",
                body={
                    "jsonrpc": "2.0",
                    "id": 2,
                    "method": "tools/call",
                    "params": {"name": "revision_list_items", "arguments": {}},
                },
            )
            self.assertEqual(code, 200)
            self.assertFalse(mcp_list["result"].get("isError"), mcp_list)
            list_payload = json.loads(mcp_list["result"]["content"][0]["text"])
            self.assertIsInstance(list_payload, list)
            self.assertEqual(len(list_payload), len(created["manuscript"]["items"]))

            # Rename second workspace
            code, renamed, _ = http_json(
                f"{base}/api/workspaces/rename",
                method="POST",
                body={"id": custom_id, "name": "Renamed Paper", "venue": "NeurIPS 2027"},
            )
            self.assertEqual(code, 200)
            matched = [x for x in renamed["workspaces"]["items"] if x["id"] == custom_id][0]
            self.assertEqual(matched["name"], "Renamed Paper")

            # Switch back to demo workspace and delete second workspace
            code, switched, _ = http_json(
                f"{base}/api/workspaces/switch",
                method="POST",
                body={"id": demo_id},
            )
            self.assertEqual(code, 200)
            self.assertEqual(switched["workspaces"]["activeId"], demo_id)

            code, deleted, _ = http_json(
                f"{base}/api/workspaces/delete",
                method="POST",
                body={"id": custom_id, "removeFiles": True},
            )
            self.assertEqual(code, 200)
            self.assertEqual(len(deleted["workspaces"]["items"]), 1)
        finally:
            srv.shutdown()
            srv.server_close()
            th.join(timeout=5)

    # ------------------------------------------------------------------
    # 12. Security: Host Allowlist (DNS Rebinding) & Browser CSRF Guards
    # ------------------------------------------------------------------
    def test_12_host_allowlist_and_csrf_guards(self) -> None:
        # Bad Host header -> 403
        code, body, _ = http_json(
            f"{self.base_url}/api/health",
            headers={"Host": "evil.attacker.com:18092"},
        )
        self.assertEqual(code, 403, body)

        # Cross-origin POST -> 403
        code, body, _ = http_json(
            f"{self.base_url}/api/issues",
            method="POST",
            body={"title": "csrf probe"},
            headers={"Origin": "https://evil.example"},
        )
        self.assertEqual(code, 403, body)

        # Non-JSON Content-Type on write -> 415
        req = urllib.request.Request(
            f"{self.base_url}/api/issues",
            data=b'{"title":"plain"}',
            headers={"Content-Type": "text/plain"},
            method="POST",
        )
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            urllib.request.urlopen(req, timeout=10)
        self.assertEqual(ctx.exception.code, 415)

    # ------------------------------------------------------------------
    # 13. Strict Overleaf Snapshot Abort Guard (Fail-Closed)
    # ------------------------------------------------------------------
    def test_13_overleaf_strict_snapshot_guard(self) -> None:
        ob = OverleafBackend(mcp_url="http://127.0.0.1:1/project/proj-1/mcp", token="tok-1")
        calls: list[str] = []
        sample_tex = "\\begin{abstract}\nOriginal abstract text here.\n\\end{abstract}\n"

        def fake_call_tool(name: str, args: dict[str, Any], timeout: int = 60) -> str:
            calls.append(name)
            if name == "read_file":
                return sample_tex
            if name == "create_version":
                return ""  # Empty/unconfirmed response MUST fail closed
            return "ok"

        ob.call_tool = fake_call_tool  # type: ignore[method-assign]
        patches = [{
            "id": "abs-main",
            "code": "Abstract",
            "title": "摘要",
            "label": "Abstract",
            "orig": "Original abstract text here.",
            "pushed": "",
            "target": "Revised abstract text here.",
        }]

        with self.assertRaises(LatexBackendError):
            ob.patch_file("main.tex", patches, allow_skip_snapshot=False)
        self.assertNotIn("write_file", calls)
        self.assertNotIn("edit_file", calls)

        res = ob.patch_file("main.tex", patches, allow_skip_snapshot=True)
        self.assertTrue(res["ok"])
        self.assertFalse(res["snapshot"]["ok"])
        self.assertIn("write_file", calls)

    # ------------------------------------------------------------------
    # 14. Multi-File LaTeX (\input) Import/Push & Backend Credential Config
    # ------------------------------------------------------------------
    def test_14_multifile_tex_and_backend_configure(self) -> None:
        ws_root = self.tmp_dir / "ws-multi"
        paper_dir = self.tmp_dir / "paper-src"
        (paper_dir / "sections").mkdir(parents=True)
        (paper_dir / "main.tex").write_text(
            "\\documentclass{article}\n"
            "\\title{Multi-File Test Paper}\n"
            "\\begin{document}\n"
            "\\begin{abstract}\n"
            "Main abstract paragraph with sufficient length to be parsed cleanly by import_tex.\n"
            "\\end{abstract}\n"
            "\\input{sections/intro}\n"
            "\\end{document}\n",
            encoding="utf-8",
        )
        (paper_dir / "sections" / "intro.tex").write_text(
            "\\section{Introduction}\n"
            "This introductory paragraph lives in sections/intro.tex and must be patched there cleanly.\n",
            encoding="utf-8",
        )

        srv, _, _ = create_server(
            host="127.0.0.1",
            port=0,
            workspaces_root=ws_root,
            preferred_backend="local",
            include_user_home_skills=False,
        )
        port = srv.server_address[1]
        base = f"http://127.0.0.1:{port}"
        th = threading.Thread(target=srv.serve_forever, daemon=True)
        th.start()
        try:
            code, created, _ = http_json(
                f"{base}/api/workspaces/create",
                method="POST",
                body={
                    "name": "MultiFilePaper",
                    "venue": "ICLR 2027",
                    "texPath": str(paper_dir / "main.tex"),
                    "recursive": True,
                },
            )
            self.assertEqual(code, 200, created)
            self.assertEqual(created["manuscript"]["texFiles"], ["main.tex", "sections/intro.tex"])
            intro_item = [x for x in created["manuscript"]["items"] if x.get("texFile") == "sections/intro.tex"][0]

            # Edit intro item & push back to sections/intro.tex
            code, _, _ = http_json(
                f"{base}/api/revision/state",
                method="POST",
                body={
                    "items": {
                        intro_item["id"]: {
                            "status": "approved",
                            "rev_en": "Revised introductory paragraph saved directly into sections/intro.tex.",
                        }
                    }
                },
            )
            self.assertEqual(code, 200)

            code, pushed, _ = http_json(
                f"{base}/api/latex/push",
                method="POST",
                body={"itemIds": [intro_item["id"]], "compile": False},
            )
            self.assertEqual(code, 200, pushed)
            self.assertEqual(pushed["appliedCount"], 1)
            intro_disk = (paper_dir / "sections" / "intro.tex").read_text(encoding="utf-8")
            self.assertIn("Revised introductory paragraph saved directly into sections/intro.tex.", intro_disk)

            # Verify /api/latex/files enumerates all .tex files
            code, files_res, _ = http_json(f"{base}/api/latex/files?backend=local")
            self.assertEqual(code, 200)
            self.assertIn("sections/intro.tex", [p.replace("\\", "/") for p in files_res["texFiles"]])

            # Verify /api/latex/configure writes Overleaf env safely without leaking token
            # Using local fake MCP server to confirm configure_backend verifies & keeps token secret
            mcp_state = {"calls": []}
            class FakeOverleafHandler(BaseHTTPRequestHandler):
                def log_message(self, fmt: str, *args: Any) -> None:
                    return
                def do_POST(self) -> None:
                    cl = int(self.headers.get("Content-Length", "0"))
                    msg = json.loads(self.rfile.read(cl).decode("utf-8"))
                    method = msg.get("method")
                    mcp_state["calls"].append(method)
                    if method == "initialize":
                        res = {"protocolVersion": "2025-03-26", "capabilities": {}, "serverInfo": {"name": "fake-ol", "version": "1.0"}}
                    elif method == "notifications/initialized":
                        self.send_response(202)
                        self.send_header("Content-Length", "0")
                        self.end_headers()
                        return
                    elif method == "tools/call":
                        res = {"content": [{"type": "text", "text": json.dumps(["main.tex", "sections/intro.tex"])}], "isError": False}
                    else:
                        res = {}
                    raw = json.dumps({"jsonrpc": "2.0", "id": msg.get("id"), "result": res}).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(raw)))
                    self.end_headers()
                    self.wfile.write(raw)

            ol_srv = ThreadingHTTPServer(("127.0.0.1", 0), FakeOverleafHandler)
            ol_port = ol_srv.server_address[1]
            ot = threading.Thread(target=ol_srv.serve_forever, daemon=True)
            ot.start()
            try:
                code, cfg_res, _ = http_json(
                    f"{base}/api/latex/configure",
                    method="POST",
                    body={
                        "backend": "overleaf",
                        "mcpUrl": f"http://127.0.0.1:{ol_port}/project/abc123/mcp",
                        "token": "super-secret-ol-token-xyz",
                    },
                )
                self.assertEqual(code, 200, cfg_res)
                self.assertTrue(cfg_res["ok"])
                self.assertIn("sections/intro.tex", cfg_res["files"])
                self.assertNotIn("super-secret-ol-token-xyz", json.dumps(cfg_res))
            finally:
                ol_srv.shutdown()
                ol_srv.server_close()
                ot.join(timeout=5)
        finally:
            srv.shutdown()
            srv.server_close()
            th.join(timeout=5)

    # ------------------------------------------------------------------
    # 15. Three-Stage Workflow (Macro -> Local -> Translation) & Web Upload
    # ------------------------------------------------------------------
    def test_15_three_stage_workflow_and_web_upload(self) -> None:
        ws_root = self.tmp_dir / "ws-stages"
        srv, _, _ = create_server(
            host="127.0.0.1",
            port=0,
            workspaces_root=ws_root,
            preferred_backend="local",
            include_user_home_skills=False,
        )
        port = srv.server_address[1]
        base = f"http://127.0.0.1:{port}"
        th = threading.Thread(target=srv.serve_forever, daemon=True)
        th.start()
        try:
            # 1) Create workspace via Web browser texContent upload fallback
            sample_tex = (
                "\\documentclass{article}\n"
                "\\title{Stage Workflow Paper}\n"
                "\\begin{document}\n"
                "\\begin{abstract}\n"
                "This abstract has enough characters to pass the parser threshold cleanly and accurately.\n"
                "\\end{abstract}\n"
                "\\end{document}\n"
            )
            code, created, _ = http_json(
                f"{base}/api/workspaces/create",
                method="POST",
                body={
                    "name": "StagePaper",
                    "venue": "ICML 2027",
                    "texContent": sample_tex,
                    "texFilename": "uploaded_main.tex",
                },
            )
            self.assertEqual(code, 200, created)
            self.assertEqual(created["manuscript"]["texFile"], "uploaded_main.tex")
            item_id = created["manuscript"]["items"][0]["id"]

            # 2) Stage 1 -> Stage 2 (Lock baseline)
            code, st2, _ = http_json(
                f"{base}/api/revision/stage",
                method="POST",
                body={"stage": "local", "lockBaseline": True, "baselineLabel": "v1 Locked"},
            )
            self.assertEqual(code, 200, st2)
            self.assertEqual(st2["workflow"]["workflowStage"], "local")
            self.assertTrue(st2["revisionState"]["baselineSnapshot"]["lockedAt"])
            self.assertIn(item_id, st2["revisionState"]["baselineSnapshot"]["items"])

            # 3) Add targeted local adjustment request + compose local_finetune prompt
            code, loc_res, _ = http_json(
                f"{base}/api/revision/local-requests",
                method="POST",
                body={
                    "itemId": item_id,
                    "lang": "en",
                    "selectedText": "pass the parser threshold cleanly",
                    "instruction": "Tighten wording to academic prose.",
                },
            )
            self.assertEqual(code, 200, loc_res)
            req_id = loc_res["request"]["id"]

            code, comp_loc, _ = http_json(
                f"{base}/api/skills/compose",
                method="POST",
                body={"taskType": "local_finetune", "itemId": item_id, "requestId": req_id},
            )
            self.assertEqual(code, 200, comp_loc)
            self.assertIn("Tighten wording to academic prose.", comp_loc["prompt"])
            self.assertIn("pass the parser threshold cleanly", comp_loc["prompt"])

            # 4) Inspect & resolve via MCP
            code, mcp_list, _ = http_json(
                f"{base}/mcp",
                method="POST",
                body={
                    "jsonrpc": "2.0",
                    "id": 10,
                    "method": "tools/call",
                    "params": {"name": "revision_list_local_requests", "arguments": {"status": "open"}},
                },
            )
            self.assertEqual(code, 200)
            listed = json.loads(mcp_list["result"]["content"][0]["text"])
            self.assertEqual(len(listed), 1)
            self.assertEqual(listed[0]["id"], req_id)

            code, mcp_res, _ = http_json(
                f"{base}/mcp",
                method="POST",
                body={
                    "jsonrpc": "2.0",
                    "id": 11,
                    "method": "tools/call",
                    "params": {
                        "name": "revision_resolve_local_request",
                        "arguments": {"request_id": req_id, "status": "resolved", "resolution_note": "Applied."},
                    },
                },
            )
            self.assertEqual(code, 200)
            self.assertFalse(mcp_res["result"].get("isError"), mcp_res)

            # 5) Stage 3 (Translation & Submission) + checklist + MCP workflow summary
            code, st3, _ = http_json(
                f"{base}/api/revision/stage",
                method="POST",
                body={"stage": "translation"},
            )
            self.assertEqual(code, 200)
            self.assertEqual(st3["workflow"]["workflowStage"], "translation")

            code, chk, _ = http_json(
                f"{base}/api/revision/submission-checklist",
                method="POST",
                body={"terminologyChecked": True, "citationsChecked": True},
            )
            self.assertEqual(code, 200)
            self.assertTrue(chk["submissionChecklist"]["terminologyChecked"])

            code, mcp_wf, _ = http_json(
                f"{base}/mcp",
                method="POST",
                body={
                    "jsonrpc": "2.0",
                    "id": 12,
                    "method": "tools/call",
                    "params": {"name": "revision_get_workflow_stage", "arguments": {}},
                },
            )
            self.assertEqual(code, 200)
            wf = json.loads(mcp_wf["result"]["content"][0]["text"])
            self.assertEqual(wf["workflowStage"], "translation")
            self.assertEqual(wf["localRequestCounts"]["resolved"], 1)
        finally:
            srv.shutdown()
            srv.server_close()
            th.join(timeout=5)

    # ------------------------------------------------------------------
    # 16. Per-Section Chinese Finalized Lock & Translation Integrity Guard
    # ------------------------------------------------------------------
    def test_16_zh_lock_and_translation_integrity(self) -> None:
        # Lock intro-p1 Chinese content via REST endpoint
        code, lock_res, _ = http_json(
            f"{self.base_url}/api/revision/lock",
            method="POST",
            body={"itemId": "intro-p1", "locked": True},
        )
        self.assertEqual(code, 200, lock_res)
        self.assertTrue(lock_res["ok"])
        self.assertTrue(lock_res["locked"])
        self.assertEqual(lock_res["workflow"]["readiness"]["zhLockedCount"], 1)

        # Attempting to modify rev_zh while locked MUST be rejected (400)
        code, bad_res, _ = http_json(
            f"{self.base_url}/api/revision/state",
            method="POST",
            body={"items": {"intro-p1": {"rev_zh": "试图绕过锁定修改中文"}}},
        )
        self.assertEqual(code, 400, bad_res)
        self.assertIn("锁定", bad_res.get("error", ""))

        # MCP revision_propose_edit with rev_zh while locked MUST also fail
        code, mcp_bad, _ = http_json(
            f"{self.base_url}/mcp",
            method="POST",
            body={
                "jsonrpc": "2.0",
                "id": 91,
                "method": "tools/call",
                "params": {"name": "revision_propose_edit", "arguments": {"item_id": "intro-p1", "rev_zh": "MCP覆盖"}},
            },
        )
        self.assertEqual(code, 200)
        self.assertTrue(mcp_bad["result"]["isError"])

        # Translating/updating rev_en while Chinese is locked MUST succeed cleanly!
        code, en_ok, _ = http_json(
            f"{self.base_url}/api/revision/propose",
            method="POST",
            body={
                "itemId": "intro-p1",
                "rev_en": "Updated faithful English translation preserving \\cite{smith2023ts}.",
                "markEnSynced": True,
                "status": "approved",
            },
        )
        self.assertEqual(code, 200, en_ok)
        self.assertTrue(en_ok["item"]["state"]["zhLocked"])
        self.assertFalse(en_ok["item"]["state"]["zhNeedsEnSync"])

        # Translation prompt composition marks CHINESE LOCKED & checks integrity
        code, tr_prompt, _ = http_json(
            f"{self.base_url}/api/skills/compose",
            method="POST",
            body={"taskType": "translation", "itemId": "intro-p1"},
        )
        self.assertEqual(code, 200, tr_prompt)
        self.assertIn("CHINESE LOCKED", tr_prompt["prompt"])

        # Unlock via MCP and verify Chinese edits succeed again
        code, mcp_unlock, _ = http_json(
            f"{self.base_url}/mcp",
            method="POST",
            body={
                "jsonrpc": "2.0",
                "id": 92,
                "method": "tools/call",
                "params": {"name": "revision_set_zh_lock", "arguments": {"item_id": "intro-p1", "locked": False}},
            },
        )
        self.assertEqual(code, 200)
        self.assertFalse(mcp_unlock["result"]["isError"], mcp_unlock)
        code, zh_ok, _ = http_json(
            f"{self.base_url}/api/revision/state",
            method="POST",
            body={"items": {"intro-p1": {"rev_zh": "解锁后正常更新中文定稿。"}}},
        )
        self.assertEqual(code, 200, zh_ok)
        self.assertTrue(zh_ok["ok"])

    # ------------------------------------------------------------------
    # 17. Workspace A/B Pinned Version Snapshot & Switching
    # ------------------------------------------------------------------
    def test_17_workspace_ab_snapshot_and_restore(self) -> None:
        # Edit Workspace B for intro-p1
        code, ed, _ = http_json(
            f"{self.base_url}/api/revision/state",
            method="POST",
            body={"items": {"intro-p1": {"rev_zh": "工作区 B 第一版定稿内容。"}}},
        )
        self.assertEqual(code, 200, ed)

        # Promote B -> pinned Version A snapshot
        code, snap_res, _ = http_json(
            f"{self.base_url}/api/revision/snapshot-a",
            method="POST",
            body={"label": "定版基准 A-1"},
        )
        self.assertEqual(code, 200, snap_res)
        self.assertTrue(snap_res["ok"])
        snap_id = snap_res["snapshot"]["id"]
        self.assertEqual(snap_res["snapshot"]["items"]["intro-p1"]["rev_zh"], "工作区 B 第一版定稿内容。")
        self.assertEqual(snap_res["revisionState"]["activeVersionA"], snap_id)

        # Switch Workspace A to original manuscript and back to snapshot A-1
        code, sel_orig, _ = http_json(
            f"{self.base_url}/api/revision/select-a",
            method="POST",
            body={"versionId": "orig"},
        )
        self.assertEqual(code, 200, sel_orig)
        self.assertEqual(sel_orig["activeVersionA"], "orig")

        code, sel_snap, _ = http_json(
            f"{self.base_url}/api/revision/select-a",
            method="POST",
            body={"versionId": snap_id},
        )
        self.assertEqual(code, 200, sel_snap)
        self.assertEqual(sel_snap["activeVersionA"], snap_id)


if __name__ == "__main__":
    unittest.main()

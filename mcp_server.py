"""Pure-Stdlib MCP JSON-RPC 2.0 Server (2025-03-26 & 2024-11-05 compatible).

Exposes 29 typed tools and 5 live resources across:
  - Skills Registry (5 tools)
  - Revision Studio (8 tools)
  - Rebuttal Studio (7 tools)
  - LaTeX / TexLite Bridge (7 tools)
  - Usage Issues Log (2 tools)

Used both by the Streamable HTTP endpoint (`/mcp`) in `server.py` and the
standalone stdio entrypoint (`mcp_stdio.py`).
"""
from __future__ import annotations

import json
import uuid
from typing import Any

from backends import LatexBackendError
from rebuttal_engine import check_char_limit
from workbench_store import WorkbenchStore

SUPPORTED_PROTOCOL_VERSIONS = ("2025-03-26", "2024-11-05")
SERVER_INFO = {"name": "paper-workbench", "version": "1.0.0"}


def _tool(name: str, description: str, properties: dict[str, Any], required: list[str] | None = None) -> dict[str, Any]:
    return {
        "name": name,
        "description": description,
        "inputSchema": {
            "type": "object",
            "properties": properties,
            "required": required or [],
        },
    }


TOOLS_SCHEMA: list[dict[str, Any]] = [
    # ---- Skills (5) ----
    _tool(
        "skills_list",
        "List all discovered and custom SKILL.md skills with active state and rule previews.",
        {"refresh": {"type": "boolean", "description": "Rescan skill directories before listing."}},
    ),
    _tool(
        "skills_get_active",
        "Return the currently selected active skills in Paper Workbench (with full rules).",
        {"include_body": {"type": "boolean", "default": True}},
    ),
    _tool(
        "skills_set_active",
        "Set the active skill names persisted in workbench_config.json.",
        {"names": {"type": "array", "items": {"type": "string"}, "description": "Skill names to activate."}},
        required=["names"],
    ),
    _tool(
        "skills_read",
        "Read the full Markdown instructions of a specific skill by name.",
        {"name": {"type": "string", "description": "Exact skill name."}},
        required=["name"],
    ),
    _tool(
        "skills_compose_prompt",
        "Compose a ready-to-use prompt injecting active skills plus Revision paragraph or Rebuttal reviewer context.",
        {
            "task_type": {"type": "string", "enum": ["revision", "rebuttal", "general"], "default": "revision"},
            "item_id": {"type": "string", "description": "Revision paragraph ID (for task_type='revision')."},
            "reviewer_id": {"type": "string", "description": "Reviewer ID (for task_type='rebuttal')."},
            "skill_names": {"type": "array", "items": {"type": "string"}, "description": "Optional override list of skill names."},
            "extra_instruction": {"type": "string", "description": "Additional user instruction appended at end."},
        },
    ),

    # ---- Revision Studio (8) ----
    _tool(
        "revision_list_items",
        "List manuscript paragraphs in Revision Studio with status, Chinese lock state, ZH->EN sync flags, and linked rebuttal comments.",
        {
            "section": {"type": "string", "description": "Filter by section ID or 'all'."},
            "status": {"type": "string", "description": "Filter by status: unchanged|pending|approved|needs_work|pushed."},
            "zh_needs_sync": {"type": "boolean", "description": "Filter only items edited in Chinese awaiting English sync."},
            "zh_locked": {"type": "boolean", "description": "Filter by Chinese finalized lock status (true/false)."},
        },
    ),
    _tool(
        "revision_set_zh_lock",
        "Lock or unlock finalized Chinese content for one or more sections (locked sections reject Chinese writes while allowing English translation).",
        {
            "item_id": {"type": "string", "description": "Single paragraph ID to lock/unlock."},
            "item_ids": {"type": "array", "items": {"type": "string"}, "description": "Optional batch list of paragraph IDs."},
            "locked": {"type": "boolean", "description": "True to lock Chinese content; false to unlock."},
        },
        required=["locked"],
    ),
    _tool(
        "revision_get_item",
        "Get full bilingual original/revised text, review note, anchor state, and linked rebuttals for one paragraph.",
        {"item_id": {"type": "string", "description": "Paragraph ID (e.g. 'intro-p1')."}},
        required=["item_id"],
    ),
    _tool(
        "revision_propose_edit",
        "Write proposed English LaTeX and/or Chinese revision text for a paragraph (clears zhNeedsEnSync when English is synced).",
        {
            "item_id": {"type": "string"},
            "rev_en": {"type": "string", "description": "Revised English LaTeX text."},
            "rev_zh": {"type": "string", "description": "Revised Chinese text."},
            "evidence_note": {"type": "string", "description": "Optional evidence or rationale note."},
            "changes": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {"type": {"type": "string"}, "text": {"type": "string"}},
                },
            },
            "status": {"type": "string", "enum": ["unchanged", "pending", "approved", "needs_work", "pushed"]},
            "mark_en_synced": {"type": "boolean", "default": True},
        },
        required=["item_id"],
    ),
    _tool(
        "revision_set_status",
        "Update the approval workflow status of a Revision Studio paragraph.",
        {
            "item_id": {"type": "string"},
            "status": {"type": "string", "enum": ["unchanged", "pending", "approved", "needs_work", "pushed"]},
        },
        required=["item_id", "status"],
    ),
    _tool(
        "revision_add_note",
        "Set or append an author review note on a Revision Studio paragraph.",
        {
            "item_id": {"type": "string"},
            "note": {"type": "string"},
            "append": {"type": "boolean", "default": False},
        },
        required=["item_id", "note"],
    ),
    _tool(
        "revision_list_zh_sync_queue",
        "List all paragraphs where the owner directly edited Chinese text and English LaTeX still needs synchronization.",
        {},
    ),
    _tool(
        "revision_get_workflow_stage",
        "Get current 3-stage paper workflow status ('macro' | 'local' | 'translation'), baseline lock timestamp, local fine-tuning counts, and submission readiness.",
        {},
    ),
    _tool(
        "revision_set_workflow_stage",
        "Switch paper workflow stage ('macro' -> 'local' -> 'translation'), optionally locking the Stage-1 baseline snapshot.",
        {
            "stage": {"type": "string", "enum": ["macro", "local", "translation"]},
            "lock_baseline": {"type": "boolean", "default": False},
            "baseline_label": {"type": "string"},
        },
        required=["stage"],
    ),
    _tool(
        "revision_list_local_requests",
        "List targeted Stage-2 local fine-tuning instructions marked by the author (exact selected span + localized edit request).",
        {
            "status": {"type": "string", "enum": ["all", "open", "proposed", "resolved"], "default": "open"},
            "item_id": {"type": "string"},
        },
    ),
    _tool(
        "revision_resolve_local_request",
        "Update a Stage-2 local fine-tuning request status ('proposed' or 'resolved') after applying the localized edit.",
        {
            "request_id": {"type": "string"},
            "status": {"type": "string", "enum": ["open", "proposed", "resolved"], "default": "proposed"},
            "resolution_note": {"type": "string"},
        },
        required=["request_id", "status"],
    ),
    _tool(
        "revision_sync_from_latex",
        "Pull live .tex from the active LaTeX backend (TexLite / Overleaf / Local) and verify paragraph anchors.",
        {
            "tex_file": {"type": "string", "description": "Optional .tex path (defaults to manuscript texFile)."},
            "project_ref": {"type": "string", "description": "Optional project ID or name."},
        },
    ),
    _tool(
        "revision_push_to_latex",
        "Safely patch approved paragraphs into the active LaTeX backend (with pre-push snapshot and optional compile).",
        {
            "item_ids": {"type": "array", "items": {"type": "string"}, "description": "Paragraph IDs to push."},
            "track_changes": {"type": "boolean", "default": False},
            "version_comment": {"type": "string"},
            "compile": {"type": "boolean", "default": True},
            "engine": {"type": "string", "enum": ["pdflatex", "xelatex", "lualatex"]},
        },
        required=["item_ids"],
    ),

    # ---- Rebuttal Studio (7) ----
    _tool(
        "rebuttal_list_reviewers",
        "List all reviewers in Rebuttal Studio with comment counts, draft progress, and character budget usage.",
        {},
    ),
    _tool(
        "rebuttal_get_reviewer",
        "Get a reviewer's comments, Final Chinese draft, Scratchpad, consolidated English/Chinese response, and char-limit check.",
        {"reviewer_id": {"type": "string", "description": "Reviewer ID (e.g. 'R1')."}},
        required=["reviewer_id"],
    ),
    _tool(
        "rebuttal_upsert_comment",
        "Create or update a reviewer comment (auto-creates reviewer if new) and optional linked Revision paragraph IDs.",
        {
            "reviewer_id": {"type": "string"},
            "reviewer_label": {"type": "string"},
            "score": {"type": "number"},
            "confidence": {"type": "number"},
            "point_id": {"type": "string", "description": "Optional comment ID; auto-generated if omitted."},
            "section": {"type": "string", "default": "W", "description": "S|P|W|Q|J|F|C|O|A|M|R|T|N"},
            "title": {"type": "string"},
            "original_en": {"type": "string"},
            "original_zh": {"type": "string"},
            "linked_revisions": {"type": "array", "items": {"type": "string"}},
        },
        required=["reviewer_id"],
    ),
    _tool(
        "rebuttal_update_draft",
        "Update a reviewer's Final Chinese draft ('zh'), Scratchpad ('workspace'), and/or status.",
        {
            "reviewer_id": {"type": "string"},
            "zh": {"type": "string", "description": "Final Chinese response draft."},
            "workspace": {"type": "string", "description": "Scratchpad / analysis / evidence notes."},
            "status": {"type": "string", "enum": ["todo", "writing", "done"]},
        },
        required=["reviewer_id"],
    ),
    _tool(
        "rebuttal_save_consolidated",
        "Save a reviewer's consolidated English submission draft and faithful Chinese alignment (archives prior version to history).",
        {
            "reviewer_id": {"type": "string"},
            "english": {"type": "string", "description": "Final English rebuttal text."},
            "chinese": {"type": "string", "description": "Sentence-aligned Chinese reference."},
            "label": {"type": "string", "default": "MCP 更新前的整合稿"},
            "allow_over_limit": {"type": "boolean", "default": False},
        },
        required=["reviewer_id", "english"],
    ),
    _tool(
        "rebuttal_check_char_limit",
        "Strictly count Unicode code points (including spaces, punctuation, and newlines) against the character limit.",
        {
            "text": {"type": "string"},
            "limit": {"type": "integer", "description": "Optional override limit (defaults to project characterLimit)."},
        },
        required=["text"],
    ),
    _tool(
        "rebuttal_link_revision",
        "Link, add, or remove Revision Studio paragraph IDs on a Rebuttal comment point (Rebuttal <-> Revision Bridge).",
        {
            "point_id": {"type": "string", "description": "Rebuttal comment ID (e.g. 'R1-W01')."},
            "revision_ids": {"type": "array", "items": {"type": "string"}, "description": "Revision paragraph IDs."},
            "mode": {"type": "string", "enum": ["set", "add", "remove"], "default": "set"},
        },
        required=["point_id", "revision_ids"],
    ),

    # ---- LaTeX / TexLite Bridge (7) ----
    _tool(
        "latex_status",
        "Inspect active LaTeX backend (TexLite / Overleaf / Local) and configured status without exposing credentials.",
        {},
    ),
    _tool(
        "latex_list_projects",
        "List available projects on TexLite (or the specified backend).",
        {"backend": {"type": "string", "enum": ["texlite", "overleaf", "local"]}},
    ),
    _tool(
        "latex_read_file",
        "Read live source text from a LaTeX file on the active or specified backend.",
        {
            "path": {"type": "string", "default": "main.tex"},
            "backend": {"type": "string", "enum": ["texlite", "overleaf", "local"]},
            "project_ref": {"type": "string"},
        },
    ),
    _tool(
        "latex_patch_file",
        "Safely apply one or more exact unique-anchor search-and-replace patches to a live LaTeX file.",
        {
            "path": {"type": "string", "default": "main.tex"},
            "patches": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "old": {"type": "string"},
                        "new": {"type": "string"},
                        "label": {"type": "string"},
                    },
                    "required": ["old", "new"],
                },
            },
            "version_comment": {"type": "string"},
            "backend": {"type": "string", "enum": ["texlite", "overleaf", "local"]},
            "project_ref": {"type": "string"},
        },
        required=["patches"],
    ),
    _tool(
        "latex_compile",
        "Trigger compilation on the active LaTeX backend and cache the latest PDF for in-app preview.",
        {
            "engine": {"type": "string", "enum": ["pdflatex", "xelatex", "lualatex"]},
            "main_file": {"type": "string"},
            "project_ref": {"type": "string"},
        },
    ),
    _tool(
        "latex_list_comments",
        "List inline browser review comments from TexLite / Overleaf / Local.",
        {
            "file_path": {"type": "string"},
            "backend": {"type": "string", "enum": ["texlite", "overleaf", "local"]},
            "project_ref": {"type": "string"},
        },
    ),
    _tool(
        "latex_reply_comment",
        "Post a reply to an inline browser review comment.",
        {
            "comment_id": {"type": "string"},
            "content": {"type": "string"},
            "backend": {"type": "string", "enum": ["texlite", "overleaf", "local"]},
            "project_ref": {"type": "string"},
        },
        required=["comment_id", "content"],
    ),

    # ---- Usage Issues (2) ----
    _tool(
        "issues_list",
        "List logged Paper Workbench usage issues & workflow friction items.",
        {"status": {"type": "string", "enum": ["all", "open", "resolved"], "default": "all"}},
    ),
    _tool(
        "issues_log",
        "Record a UI/workflow bug or feature friction item into usage_issues.md + JSON.",
        {
            "title": {"type": "string"},
            "mode": {"type": "string", "enum": ["revision", "rebuttal", "latex", "skills", "mcp", "ui"], "default": "revision"},
            "severity": {"type": "string", "enum": ["low", "medium", "high", "blocker"], "default": "medium"},
            "notes": {"type": "string"},
            "context": {"type": "string"},
        },
        required=["title"],
    ),
]

RESOURCES_LIST: list[dict[str, Any]] = [
    {
        "uri": "workbench://skills/active",
        "name": "Active Skills",
        "description": "Full instructions of all currently selected skills in Paper Workbench.",
        "mimeType": "application/json",
    },
    {
        "uri": "workbench://revision/manuscript",
        "name": "Revision Manuscript & State",
        "description": "Current Revision Studio manuscript items and approval statuses.",
        "mimeType": "application/json",
    },
    {
        "uri": "workbench://revision/zh-sync-queue",
        "name": "Chinese Edits Pending English Sync",
        "description": "Paragraphs edited in Chinese awaiting English LaTeX synchronization.",
        "mimeType": "application/json",
    },
    {
        "uri": "workbench://revision/local-requests",
        "name": "Stage-2 Local Fine-Tuning Queue",
        "description": "Author-marked targeted local adjustment requests and exact spans.",
        "mimeType": "application/json",
    },
    {
        "uri": "workbench://rebuttal/project",
        "name": "Rebuttal Reviewers & Drafts",
        "description": "Current Rebuttal Studio reviewers, comments, drafts, and linked revisions.",
        "mimeType": "application/json",
    },
    {
        "uri": "workbench://issues/log",
        "name": "Usage Issues Log",
        "description": "Logged workflow issues and feature requests.",
        "mimeType": "application/json",
    },
]


class WorkbenchMCPServer:
    """Stateless-friendly JSON-RPC 2.0 MCP dispatcher backed by WorkbenchStore."""

    def __init__(self, store_or_provider: Any) -> None:
        self._store_or_provider = store_or_provider
        self._sessions: set[str] = set()

    @property
    def store(self) -> WorkbenchStore:
        if callable(self._store_or_provider):
            return self._store_or_provider()
        return self._store_or_provider

    def create_session(self) -> str:
        sid = uuid.uuid4().hex
        self._sessions.add(sid)
        return sid

    def close_session(self, sid: str) -> None:
        self._sessions.discard(sid)

    def get_tools_metadata(self) -> list[dict[str, Any]]:
        return [{"name": t["name"], "description": t["description"]} for t in TOOLS_SCHEMA]

    def handle_message(self, msg: Any) -> dict[str, Any] | None:
        if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0":
            return {
                "jsonrpc": "2.0",
                "id": None,
                "error": {"code": -32600, "message": "Invalid Request: expected JSON-RPC 2.0 object."},
            }

        method = msg.get("method")
        req_id = msg.get("id")
        params = msg.get("params") or {}
        is_notification = "id" not in msg

        if not isinstance(method, str):
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32600, "message": "Invalid Request: missing method."},
            }

        # Notifications return no response body
        if method.startswith("notifications/"):
            return None

        try:
            if method == "initialize":
                req_ver = str(params.get("protocolVersion") or SUPPORTED_PROTOCOL_VERSIONS[0])
                ver = req_ver if req_ver in SUPPORTED_PROTOCOL_VERSIONS else SUPPORTED_PROTOCOL_VERSIONS[0]
                result = {
                    "protocolVersion": ver,
                    "capabilities": {
                        "tools": {"listChanged": False},
                        "resources": {"subscribe": False, "listChanged": False},
                    },
                    "serverInfo": SERVER_INFO,
                }
            elif method == "ping":
                result = {}
            elif method == "tools/list":
                result = {"tools": TOOLS_SCHEMA}
            elif method == "tools/call":
                name = str(params.get("name") or "")
                arguments = params.get("arguments") or {}
                if not isinstance(arguments, dict):
                    raise ValueError("Tool arguments must be an object.")
                result = self._call_tool(name, arguments)
            elif method == "resources/list":
                result = {"resources": RESOURCES_LIST}
            elif method == "resources/read":
                uri = str(params.get("uri") or "")
                result = self._read_resource(uri)
            else:
                if is_notification:
                    return None
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {"code": -32601, "message": f"Method not found: {method}"},
                }

            if is_notification:
                return None
            return {"jsonrpc": "2.0", "id": req_id, "result": result}
        except Exception as exc:
            if is_notification:
                return None
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32602, "message": str(exc)},
            }

    def _read_resource(self, uri: str) -> dict[str, Any]:
        if uri == "workbench://skills/active":
            data: Any = self.store.skills.get_active_skills(include_body=True)
        elif uri == "workbench://revision/manuscript":
            data = self.store.revision_list_items()
        elif uri == "workbench://revision/zh-sync-queue":
            data = self.store.revision_list_zh_sync_queue()
        elif uri == "workbench://revision/local-requests":
            data = self.store.list_local_requests(status="all")
        elif uri == "workbench://rebuttal/project":
            data = {
                "project": self.store.reb_source["project"],
                "reviewers": self.store.rebuttal_list_reviewers(),
            }
        elif uri == "workbench://issues/log":
            data = self.store.list_issues()
        else:
            raise ValueError(f"Unknown resource URI: {uri}")
        return {
            "contents": [
                {
                    "uri": uri,
                    "mimeType": "application/json",
                    "text": json.dumps(data, ensure_ascii=False, indent=2),
                }
            ]
        }

    def _call_tool(self, name: str, args: dict[str, Any]) -> dict[str, Any]:
        try:
            data = self._dispatch_tool(name, args)
            text = data if isinstance(data, str) else json.dumps(data, ensure_ascii=False, indent=2)
            return {"content": [{"type": "text", "text": text}], "isError": False}
        except (ValueError, LatexBackendError, KeyError) as exc:
            return {"content": [{"type": "text", "text": f"Error: {exc}"}], "isError": True}
        except Exception as exc:
            return {"content": [{"type": "text", "text": f"Internal error: {exc}"}], "isError": True}

    def _dispatch_tool(self, name: str, args: dict[str, Any]) -> Any:
        s = self.store

        # ---- Skills ----
        if name == "skills_list":
            if args.get("refresh"):
                s.skills.refresh()
            return {"active": s.skills.get_active_names(), "skills": s.skills.list_skills(include_body=False)}
        if name == "skills_get_active":
            return s.skills.get_active_skills(include_body=bool(args.get("include_body", True)))
        if name == "skills_set_active":
            names = args.get("names")
            if not isinstance(names, list) or not all(isinstance(x, str) for x in names):
                raise ValueError("'names' must be a list of skill name strings.")
            active = s.skills.set_active_skills(names)
            return {"ok": True, "active": active}
        if name == "skills_read":
            sk = s.skills.get_skill(str(args["name"]), include_body=True)
            if not sk:
                raise ValueError(f"Skill not found: {args['name']}")
            return sk
        if name == "skills_compose_prompt":
            task_type = str(args.get("task_type") or "revision")
            ctx: dict[str, Any] = {}
            if task_type == "revision" and args.get("item_id"):
                it = s.revision_get_item(str(args["item_id"]))
                ctx = {
                    "paperTitle": s.manuscript.get("paperTitle", ""),
                    "targetVenue": s.manuscript.get("targetVenue", ""),
                    "id": it["id"],
                    "code": it.get("code", ""),
                    "title": it.get("title", ""),
                    "orig_zh": it.get("effectiveOrigZh", ""),
                    "rev_zh": it.get("effectiveRevZh", ""),
                    "orig_en": it.get("orig_en", ""),
                    "rev_en": it.get("effectiveRevEn", ""),
                    "ownerNote": it.get("state", {}).get("ownerNote", ""),
                }
            elif task_type == "rebuttal" and args.get("reviewer_id"):
                rv = s.rebuttal_get_reviewer(str(args["reviewer_id"]))
                ctx = {
                    "reviewer": f"{rv['reviewer']['label']} ({rv['reviewer']['id']})",
                    "characterLimit": rv["characterLimit"],
                    "comments": rv["points"],
                    "final_zh": rv["draft"].get("zh", ""),
                    "workspace": rv["draft"].get("workspace", ""),
                }
            return s.skills.compose_prompt(
                task_type=task_type,
                context=ctx,
                skill_names=args.get("skill_names"),
                extra_instruction=str(args.get("extra_instruction") or ""),
            )

        # ---- Revision Studio ----
        if name == "revision_list_items":
            return s.revision_list_items(
                section=args.get("section"),
                status=args.get("status"),
                zh_needs_sync=args.get("zh_needs_sync"),
                zh_locked=args.get("zh_locked"),
            )
        if name == "revision_set_zh_lock":
            target_ids = args.get("item_ids") if isinstance(args.get("item_ids"), list) else str(args.get("item_id") or "")
            return s.revision_set_zh_lock(target_ids, bool(args.get("locked", True)))
        if name == "revision_get_item":
            return s.revision_get_item(str(args["item_id"]))
        if name == "revision_propose_edit":
            return s.revision_propose_edit(
                str(args["item_id"]),
                rev_en=args.get("rev_en"),
                rev_zh=args.get("rev_zh"),
                changes=args.get("changes"),
                evidence_note=args.get("evidence_note"),
                mark_en_synced=bool(args.get("mark_en_synced", True)),
                status=args.get("status", "pending"),
            )
        if name == "revision_set_status":
            return s.revision_set_status(str(args["item_id"]), str(args["status"]))
        if name == "revision_add_note":
            return s.revision_add_note(
                str(args["item_id"]),
                str(args["note"]),
                append=bool(args.get("append", False)),
            )
        if name == "revision_list_zh_sync_queue":
            return s.revision_list_zh_sync_queue()
        if name == "revision_get_workflow_stage":
            return s.get_workflow_summary()
        if name == "revision_set_workflow_stage":
            return s.set_workflow_stage(
                str(args["stage"]),
                lock_baseline=bool(args.get("lock_baseline", False)),
                baseline_label=str(args.get("baseline_label") or ""),
            )
        if name == "revision_list_local_requests":
            return s.list_local_requests(
                status=args.get("status", "open"),
                item_id=args.get("item_id"),
            )
        if name == "revision_resolve_local_request":
            return s.update_local_request_status(
                str(args["request_id"]),
                str(args["status"]),
                resolution_note=args.get("resolution_note"),
            )
        if name == "revision_sync_from_latex":
            return s.sync_from_latex(tex_file=args.get("tex_file"), project_ref=args.get("project_ref"))
        if name == "revision_push_to_latex":
            ids = args.get("item_ids")
            if not isinstance(ids, list) or not all(isinstance(x, str) for x in ids):
                raise ValueError("'item_ids' must be a list of paragraph IDs.")
            return s.push_to_latex(
                ids,
                track_changes=bool(args.get("track_changes", False)),
                version_comment=str(args.get("version_comment") or ""),
                do_compile=bool(args.get("compile", True)),
                engine=args.get("engine"),
            )

        # ---- Rebuttal Studio ----
        if name == "rebuttal_list_reviewers":
            return s.rebuttal_list_reviewers()
        if name == "rebuttal_get_reviewer":
            return s.rebuttal_get_reviewer(str(args["reviewer_id"]))
        if name == "rebuttal_upsert_comment":
            return s.rebuttal_upsert_comment(
                reviewer_id=str(args["reviewer_id"]),
                reviewer_label=args.get("reviewer_label"),
                score=args.get("score"),
                confidence=args.get("confidence"),
                point_id=args.get("point_id"),
                section=str(args.get("section") or "W"),
                title=str(args.get("title") or ""),
                original_en=str(args.get("original_en") or ""),
                original_zh=str(args.get("original_zh") or ""),
                linked_revisions=args.get("linked_revisions"),
            )
        if name == "rebuttal_update_draft":
            return s.rebuttal_update_draft(
                str(args["reviewer_id"]),
                zh=args.get("zh"),
                workspace=args.get("workspace"),
                status=args.get("status"),
            )
        if name == "rebuttal_save_consolidated":
            return s.rebuttal_save_consolidated(
                str(args["reviewer_id"]),
                english=str(args["english"]),
                chinese=str(args.get("chinese") or ""),
                label=str(args.get("label") or "MCP 更新前的整合稿"),
                allow_over_limit=bool(args.get("allow_over_limit", False)),
            )
        if name == "rebuttal_check_char_limit":
            limit = int(args["limit"]) if args.get("limit") is not None else s.reb_source["project"]["characterLimit"]
            return check_char_limit(str(args["text"]), limit)
        if name == "rebuttal_link_revision":
            rev_ids = args.get("revision_ids")
            if not isinstance(rev_ids, list) or not all(isinstance(x, str) for x in rev_ids):
                raise ValueError("'revision_ids' must be a list of paragraph ID strings.")
            return s.rebuttal_link_revision(
                str(args["point_id"]),
                rev_ids,
                mode=str(args.get("mode") or "set"),
            )

        # ---- LaTeX / TexLite Bridge ----
        if name == "latex_status":
            return s.backends.get_summary(s.latest_pdf_path)
        if name == "latex_list_projects":
            b = s.backends.get(args.get("backend"))
            return {"backend": b.backend_type, "projects": b.list_projects()}
        if name == "latex_read_file":
            b = s.backends.get(args.get("backend"))
            path = str(args.get("path") or s.manuscript.get("texFile", "main.tex"))
            content = b.read_file(path, project_ref=args.get("project_ref"))
            return {"backend": b.backend_type, "path": path, "chars": len(content), "content": content}
        if name == "latex_patch_file":
            b = s.backends.get(args.get("backend"))
            path = str(args.get("path") or s.manuscript.get("texFile", "main.tex"))
            patches = args.get("patches")
            if not isinstance(patches, list) or not patches:
                raise ValueError("'patches' must be a non-empty list of {old, new} objects.")
            res = b.patch_file(
                path,
                patches,
                version_comment=str(args.get("version_comment") or "MCP latex_patch_file"),
                project_ref=args.get("project_ref"),
            )
            return {
                "ok": True,
                "backend": b.backend_type,
                "path": path,
                "appliedCount": len(res["applied"]),
                "skipped": res["skipped"],
                "snapshot": res["snapshot"],
            }
        if name == "latex_compile":
            return s.compile_latex(
                engine=args.get("engine"),
                main_file=args.get("main_file"),
                project_ref=args.get("project_ref"),
            )
        if name == "latex_list_comments":
            b = s.backends.get(args.get("backend"))
            return {
                "backend": b.backend_type,
                "comments": b.list_comments(file_path=args.get("file_path"), project_ref=args.get("project_ref")),
            }
        if name == "latex_reply_comment":
            b = s.backends.get(args.get("backend"))
            return b.reply_comment(
                str(args["comment_id"]),
                str(args["content"]),
                project_ref=args.get("project_ref"),
            )

        # ---- Usage Issues ----
        if name == "issues_list":
            return s.list_issues(status=args.get("status"))
        if name == "issues_log":
            return s.log_issue(
                title=str(args["title"]),
                mode=str(args.get("mode") or "revision"),
                severity=str(args.get("severity") or "medium"),
                notes=str(args.get("notes") or ""),
                context=str(args.get("context") or ""),
            )

        raise ValueError(f"Unknown MCP tool: {name}")

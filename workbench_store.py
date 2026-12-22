"""Unified Thread-Safe Persistent Store for Paper Workbench.

Coordinates:
  - Revision Studio (manuscript, bilingual states, ZH->EN sync queue, LaTeX push/compile history)
  - Rebuttal Studio (reviewers, comments, Final/Scratchpad drafts, consolidated responses, Codex jobs)
  - Rebuttal <-> Revision Bridge (bidirectional links with live sync/push status badges)
  - Built-in Skills Registry (active skills persistence & prompt composition)
  - Pluggable LaTeX Backends (TexLite first-class, Overleaf MCP, Local TeX)
  - Usage Issues Log (JSON + human-readable usage_issues.md for clean upstream PR feedback)

Zero third-party dependencies (Python 3.10+ stdlib only).
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from backends import BackendManager, LatexBackendError
from rebuttal_engine import (
    AIError,
    PROJECT_SCHEMA,
    STATE_SCHEMA,
    build_offline_rebuttal_html,
    check_char_limit,
    codex_available,
    default_rebuttal_state,
    generate_reply,
    normalize_project,
    validate_rebuttal_state,
)
from skills_registry import SkillsRegistry

VALID_REV_STATUSES = {"unchanged", "pending", "approved", "needs_work", "pushed"}
VALID_WORKFLOW_STAGES = {"macro", "local", "translation"}
VALID_LOCAL_REQ_STATUSES = {"open", "proposed", "resolved"}
JOB_ID_RE = re.compile(r"^[a-f0-9]{32}$")


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def local_stamp() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M")


def check_latex_translation_integrity(orig_en: str, rev_en: str) -> dict[str, Any]:
    """Compare LaTeX structural anchors (citations, labels, refs, figures, tables) between orig_en and rev_en."""
    def extract_keys(text: str, pattern: str) -> list[str]:
        keys: list[str] = []
        seen: set[str] = set()
        for m in re.finditer(pattern, text or ""):
            for part in m.group(1).split(","):
                k = part.strip()
                if k and k not in seen:
                    seen.add(k)
                    keys.append(k)
        return keys

    orig_cites = extract_keys(orig_en, r"\\(?:citep|citet|citeyearpar|cite)\{([^}]*)\}")
    rev_cites = set(extract_keys(rev_en, r"\\(?:citep|citet|citeyearpar|cite)\{([^}]*)\}"))
    missing_cites = [k for k in orig_cites if k not in rev_cites]

    orig_labels = extract_keys(orig_en, r"\\label\{([^}]*)\}")
    rev_labels = set(extract_keys(rev_en, r"\\label\{([^}]*)\}"))
    missing_labels = [k for k in orig_labels if k not in rev_labels]

    orig_refs = extract_keys(orig_en, r"\\(?:eqref|[Cc]?ref)\{([^}]*)\}")
    rev_refs = set(extract_keys(rev_en, r"\\(?:eqref|[Cc]?ref)\{([^}]*)\}"))
    missing_refs = [k for k in orig_refs if k not in rev_refs]

    fig_orig = len(re.findall(r"\\begin\{figure\*?\}", orig_en or ""))
    fig_rev = len(re.findall(r"\\begin\{figure\*?\}", rev_en or ""))
    tab_orig = len(re.findall(r"\\begin\{table\*?\}", orig_en or ""))
    tab_rev = len(re.findall(r"\\begin\{table\*?\}", rev_en or ""))
    inp_orig = extract_keys(orig_en, r"\\input\{([^}]*)\}")
    inp_rev = set(extract_keys(rev_en, r"\\input\{([^}]*)\}"))
    missing_inputs = [k for k in inp_orig if k not in inp_rev]

    ok = (
        not missing_cites
        and not missing_labels
        and not missing_refs
        and not missing_inputs
        and fig_rev >= fig_orig
        and tab_rev >= tab_orig
    )
    return {
        "ok": ok,
        "missingCitations": missing_cites,
        "missingLabels": missing_labels,
        "missingRefs": missing_refs,
        "missingInputs": missing_inputs,
        "figureCountOrig": fig_orig,
        "figureCountRev": fig_rev,
        "tableCountOrig": tab_orig,
        "tableCountRev": tab_rev,
    }


def atomic_write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
        f.write("\n")
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


class WorkbenchStore:
    def __init__(
        self,
        *,
        data_dir: Path,
        repo_root: Path | None = None,
        env_file: Path | None = None,
        preferred_backend: str | None = None,
        include_user_home_skills: bool = True,
        extra_skill_dirs: list[Path] | None = None,
        global_env_dir: Path | None = None,
    ) -> None:
        self._lock = threading.RLock()
        self.repo_root = (repo_root or Path(__file__).resolve().parent).resolve()
        self.demo_dir = self.repo_root / "examples" / "demo_workspace"
        self.data_dir = data_dir.resolve()
        self.global_env_dir = global_env_dir.resolve() if global_env_dir else None
        self.data_dir.mkdir(parents=True, exist_ok=True)

        # Workspace file paths (all inside data_dir so git stays 100% clean)
        self.config_path = self.data_dir / "workbench_config.json"
        self.manuscript_path = self.data_dir / "manuscript.json"
        self.rev_state_path = self.data_dir / "revision_state.json"
        self.rev_prev_path = self.data_dir / "revision_state.previous.json"
        self.history_path = self.data_dir / "push_history.json"
        self.live_tex_path = self.data_dir / "live_main.tex"
        self.latest_pdf_path = self.data_dir / "latest_output.pdf"

        self.reb_project_path = self.data_dir / "rebuttal_project.json"
        self.reb_state_path = self.data_dir / "rebuttal_state.json"
        self.reb_prev_path = self.data_dir / "rebuttal_state.previous.json"
        self.jobs_dir = self.data_dir / "jobs"
        self.jobs_dir.mkdir(parents=True, exist_ok=True)

        self.issues_json_path = self.data_dir / "usage_issues.json"
        self.issues_md_path = self.data_dir / "usage_issues.md"

        self._seed_demo_if_needed()
        self.config = self._load_config()

        self.backends = BackendManager(
            data_dir=self.data_dir,
            env_file=env_file,
            preferred_backend=preferred_backend,
            saved_config=self.config,
            global_env_dir=self.global_env_dir,
        )
        self.skills = SkillsRegistry(
            repo_root=self.repo_root,
            data_dir=self.data_dir,
            extra_dirs=extra_skill_dirs,
            initial_active=self.config.get("activeSkills") if "activeSkills" in self.config else None,
            on_active_change=self._persist_active_skills,
            include_user_home=include_user_home_skills,
        )
        if "activeSkills" not in self.config:
            self.config["activeSkills"] = self.skills.get_active_names()
            self._save_config_locked()

        self.manuscript = self._load_manuscript()
        self.rev_state = self._load_or_init_rev_state()
        self.push_history = self._load_push_history()

        self.reb_source = self._load_rebuttal_project()
        self.reb_state = self._load_or_init_reb_state()
        self.issues = self._load_issues()

        self._jobs: dict[str, dict[str, Any]] = {}
        self._codex_gate = threading.Semaphore(1)
        self._recover_jobs()

    # ------------------------------------------------------------------
    # Initialization & Config
    # ------------------------------------------------------------------
    def _seed_demo_if_needed(self) -> None:
        if not self.manuscript_path.is_file() and (self.demo_dir / "manuscript.json").is_file():
            shutil.copy2(self.demo_dir / "manuscript.json", self.manuscript_path)
        if not self.reb_project_path.is_file() and (self.demo_dir / "rebuttal_project.json").is_file():
            shutil.copy2(self.demo_dir / "rebuttal_project.json", self.reb_project_path)
        if not (self.data_dir / "main.tex").is_file() and (self.demo_dir / "main.tex").is_file():
            shutil.copy2(self.demo_dir / "main.tex", self.data_dir / "main.tex")

    def _load_config(self) -> dict[str, Any]:
        if self.config_path.is_file():
            try:
                cfg = json.loads(self.config_path.read_text(encoding="utf-8"))
                if isinstance(cfg, dict):
                    return cfg
            except Exception:
                pass
        return {
            "schema": "paper-workbench-config-v1",
            "activeBackend": "auto",
            "texliteProject": "",
            "localTexDir": "",
            "localTexFile": "main.tex",
            "updatedAt": utc_now(),
        }

    def _save_config_locked(self) -> None:
        self.config["updatedAt"] = utc_now()
        atomic_write_json(self.config_path, self.config)

    def _persist_active_skills(self, names: list[str]) -> None:
        with self._lock:
            self.config["activeSkills"] = list(names)
            self._save_config_locked()

    # ------------------------------------------------------------------
    # Bootstrap (Unified Dual-Mode Payload)
    # ------------------------------------------------------------------
    def get_bootstrap(self) -> dict[str, Any]:
        with self._lock:
            return {
                "schema": "paper-workbench-v1",
                "manuscript": self.manuscript,
                "revisionState": self.rev_state,
                "pushHistory": self.push_history[:30],
                "rebuttal": {
                    "data": self.reb_source,
                    "state": self.reb_state,
                    "capabilities": {
                        "codex": codex_available(),
                        "limit": self.reb_source["project"]["characterLimit"],
                        "message": "" if codex_available() else "未检测到本机 Codex CLI，可手动编辑或通过 MCP 交由任意 AI 助手整理。",
                    },
                },
                "latex": self.backends.get_summary(self.latest_pdf_path),
                "includedTex": self.get_included_tex_map(),
                "skills": {
                    "items": self.skills.list_skills(include_body=False),
                    "active": self.skills.get_active_names(),
                },
                "issues": self.issues[:100],
                "bridge": self.get_bridge_map(),
            }

    def get_bridge_map(self) -> dict[str, Any]:
        """Compute bidirectional Rebuttal <-> Revision links with live revision status."""
        with self._lock:
            by_rev: dict[str, list[dict[str, str]]] = {}
            rev_status: dict[str, dict[str, Any]] = {}
            items_by_id = {it["id"]: it for it in self.manuscript.get("items", [])}
            cur_states = self.rev_state.get("items", {})
            for iid, it in items_by_id.items():
                st = cur_states.get(iid, {})
                rev_status[iid] = {
                    "id": iid,
                    "code": it.get("code", iid),
                    "title": it.get("title", ""),
                    "status": st.get("status", "unchanged"),
                    "zhNeedsEnSync": bool(st.get("zhNeedsEnSync")),
                    "zhLocked": bool(st.get("zhLocked")),
                    "pushedAt": st.get("pushedAt", ""),
                }
            for pt in self.reb_source.get("points", []):
                for rid in pt.get("linkedRevisions", []):
                    by_rev.setdefault(rid, []).append({
                        "pointId": pt["id"],
                        "reviewer": pt["reviewer"],
                        "section": pt["section"],
                        "title": pt["title"],
                    })
            return {"revisionStatus": rev_status, "byRevision": by_rev}

    # ------------------------------------------------------------------
    # Revision Studio Persistence & Operations
    # ------------------------------------------------------------------
    def _load_manuscript(self) -> dict[str, Any]:
        if not self.manuscript_path.is_file():
            return {
                "schema": "paper-revision-manuscript-v1",
                "brandName": "PaperWorkbench",
                "brandMark": "PW",
                "projectTitle": "Paper Workbench",
                "paperTitle": "Untitled Manuscript",
                "targetVenue": "LaTeX Manuscript",
                "texFile": "main.tex",
                "sections": [],
                "items": [],
            }
        return json.loads(self.manuscript_path.read_text(encoding="utf-8"))

    def reload_manuscript(self) -> dict[str, Any]:
        with self._lock:
            self.manuscript = self._load_manuscript()
            self._reconcile_rev_state_locked()
            return self.manuscript

    def _default_rev_item_state(self, item: dict[str, Any]) -> dict[str, Any]:
        return {
            "status": "pending" if item.get("hasProposal") else "unchanged",
            "orig_zh": "",
            "rev_zh": item.get("rev_zh", ""),
            "rev_en": item.get("rev_en", ""),
            "zhLocked": False,
            "zhLockedAt": "",
            "zhNeedsEnSync": False,
            "zhEditedAt": "",
            "enSyncedAt": "",
            "ownerNote": "",
            "pushedEn": "",
            "pushedAt": "",
            "updatedAt": "",
        }

    def _load_or_init_rev_state(self) -> dict[str, Any]:
        # Also support legacy state.json if user migrated an existing revision data_dir
        legacy = self.data_dir / "state.json"
        src = self.rev_state_path if self.rev_state_path.is_file() else (legacy if legacy.is_file() else None)
        if src:
            try:
                st = json.loads(src.read_text(encoding="utf-8"))
                if isinstance(st, dict) and isinstance(st.get("items"), dict):
                    self.rev_state = st
                    self._reconcile_rev_state_locked()
                    return self.rev_state
            except Exception:
                pass
        st = {
            "schema": "paper-revision-state-v1",
            "updatedAt": utc_now(),
            "lastSyncedAt": "",
            "lastCompile": None,
            "workflowStage": "macro",
            "baselineSnapshot": None,
            "localRequests": [],
            "submissionChecklist": {
                "terminologyChecked": False,
                "citationsChecked": False,
                "anonymizationChecked": False,
                "numericAccuracyChecked": False,
            },
            "items": {
                it["id"]: self._default_rev_item_state(it)
                for it in self.manuscript.get("items", [])
            },
        }
        atomic_write_json(self.rev_state_path, st)
        return st

    def _reconcile_rev_state_locked(self) -> None:
        items_map = self.rev_state.setdefault("items", {})
        changed = False
        if self.rev_state.get("workflowStage") not in VALID_WORKFLOW_STAGES:
            self.rev_state["workflowStage"] = "macro"
            changed = True
        if "baselineSnapshot" not in self.rev_state:
            self.rev_state["baselineSnapshot"] = None
            changed = True
        if not isinstance(self.rev_state.get("versionSnapshots"), list):
            self.rev_state["versionSnapshots"] = []
            changed = True
        if not self.rev_state.get("activeVersionA"):
            self.rev_state["activeVersionA"] = "baseline" if self.rev_state.get("baselineSnapshot") else "orig"
            changed = True
        if not isinstance(self.rev_state.get("localRequests"), list):
            self.rev_state["localRequests"] = []
            changed = True
        default_chk = {
            "terminologyChecked": False,
            "citationsChecked": False,
            "anonymizationChecked": False,
            "numericAccuracyChecked": False,
        }
        if not isinstance(self.rev_state.get("submissionChecklist"), dict):
            self.rev_state["submissionChecklist"] = default_chk
            changed = True
        else:
            for ck, cv in default_chk.items():
                if ck not in self.rev_state["submissionChecklist"]:
                    self.rev_state["submissionChecklist"][ck] = cv
                    changed = True
        for it in self.manuscript.get("items", []):
            iid = it["id"]
            if iid not in items_map:
                items_map[iid] = self._default_rev_item_state(it)
                changed = True
            else:
                rec = items_map[iid]
                if rec.get("status") not in VALID_REV_STATUSES:
                    rec["status"] = "pending" if it.get("hasProposal") else "unchanged"
                    changed = True
                for k, dv in self._default_rev_item_state(it).items():
                    if k not in rec:
                        rec[k] = dv
                        changed = True
                # Self-heal legacy float-stripped zh drafts when manuscript carries full LaTeX figure/table blocks
                ms_zh = it.get("rev_zh") or ""
                st_zh = rec.get("rev_zh") or ""
                if (
                    ("\\begin{figure" in ms_zh or "\\begin{table" in ms_zh)
                    and ("\\begin{figure" not in st_zh and "\\begin{table" not in st_zh)
                    and ("[图注]" in st_zh or "[表注]" in st_zh or st_zh.startswith("【") or st_zh.startswith("▸"))
                ):
                    rec["rev_zh"] = ms_zh
                    if self.rev_state.get("baselineSnapshot") and iid in self.rev_state["baselineSnapshot"].get("items", {}):
                        self.rev_state["baselineSnapshot"]["items"][iid]["rev_zh"] = ms_zh
                    changed = True
        if changed:
            atomic_write_json(self.rev_state_path, self.rev_state)

    def _save_rev_state_locked(self) -> None:
        if self.rev_state_path.is_file():
            try:
                self.rev_prev_path.write_bytes(self.rev_state_path.read_bytes())
            except Exception:
                pass
        self.rev_state["updatedAt"] = utc_now()
        atomic_write_json(self.rev_state_path, self.rev_state)

    def _load_push_history(self) -> list[dict[str, Any]]:
        if self.history_path.is_file():
            try:
                data = json.loads(self.history_path.read_text(encoding="utf-8"))
                if isinstance(data, list):
                    return data
            except Exception:
                pass
        return []

    def revision_list_items(
        self,
        *,
        section: str | None = None,
        status: str | None = None,
        zh_needs_sync: bool | None = None,
        zh_locked: bool | None = None,
    ) -> list[dict[str, Any]]:
        with self._lock:
            out: list[dict[str, Any]] = []
            bridge = self.get_bridge_map()["byRevision"]
            for it in self.manuscript.get("items", []):
                st = self.rev_state.get("items", {}).get(it["id"], {})
                if section and section != "all" and it.get("section") != section:
                    continue
                cur_status = st.get("status", "unchanged")
                if status and status != "all" and cur_status != status:
                    continue
                needs = bool(st.get("zhNeedsEnSync"))
                if zh_needs_sync is not None and needs != zh_needs_sync:
                    continue
                locked = bool(st.get("zhLocked"))
                if zh_locked is not None and locked != zh_locked:
                    continue
                out.append({
                    "id": it["id"],
                    "section": it.get("section", ""),
                    "code": it.get("code", ""),
                    "title": it.get("title", ""),
                    "lineRange": it.get("lineRange", ""),
                    "status": cur_status,
                    "hasProposal": bool(it.get("hasProposal")),
                    "zhLocked": locked,
                    "zhLockedAt": st.get("zhLockedAt", ""),
                    "zhNeedsEnSync": needs,
                    "ownerNote": st.get("ownerNote", ""),
                    "pushedAt": st.get("pushedAt", ""),
                    "linkedRebuttals": bridge.get(it["id"], []),
                })
            return out

    def revision_get_item(self, item_id: str) -> dict[str, Any]:
        with self._lock:
            it = next((x for x in self.manuscript.get("items", []) if x["id"] == item_id), None)
            if not it:
                raise ValueError(f"未找到段落 ID: {item_id}")
            st = self.rev_state.get("items", {}).get(item_id, self._default_rev_item_state(it))
            bridge = self.get_bridge_map()["byRevision"].get(item_id, [])
            return {
                **it,
                "state": st,
                "effectiveOrigZh": st.get("orig_zh") or it.get("orig_zh", ""),
                "effectiveRevZh": st.get("rev_zh") if st.get("rev_zh") is not None else it.get("rev_zh", ""),
                "effectiveRevEn": st.get("rev_en") if st.get("rev_en") is not None else it.get("rev_en", ""),
                "linkedRebuttals": bridge,
            }

    def update_revision_state(self, incoming: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            inc_items = incoming.get("items")
            if not isinstance(inc_items, dict):
                raise ValueError("Missing 'items' object in revision state payload.")
            items_by_id = {it["id"]: it for it in self.manuscript.get("items", [])}
            cur_items = self.rev_state.setdefault("items", {})
            now = utc_now()
            for iid, patch in inc_items.items():
                if iid not in items_by_id or not isinstance(patch, dict):
                    continue
                it = items_by_id[iid]
                rec = cur_items.setdefault(iid, self._default_rev_item_state(it))
                # Enforce hard Chinese lock guard unless explicitly unlocking in the same request
                is_currently_locked = bool(rec.get("zhLocked"))
                unlocking_now = ("zhLocked" in patch and patch["zhLocked"] is False)
                if is_currently_locked and not unlocking_now:
                    if "rev_zh" in patch and isinstance(patch["rev_zh"], str) and patch["rev_zh"] != rec.get("rev_zh", ""):
                        raise ValueError(f"段落 {it.get('code') or iid} 的中文定稿已锁定，请先解锁后再修改中文。")
                    if "orig_zh" in patch and isinstance(patch["orig_zh"], str) and patch["orig_zh"] != rec.get("orig_zh", ""):
                        raise ValueError(f"段落 {it.get('code') or iid} 的中文原稿已锁定，请先解锁后再修改。")
                if "zhLocked" in patch and isinstance(patch["zhLocked"], bool):
                    rec["zhLocked"] = patch["zhLocked"]
                    rec["zhLockedAt"] = now if patch["zhLocked"] else ""
                if "status" in patch and patch["status"] in VALID_REV_STATUSES:
                    rec["status"] = patch["status"]
                for field in ("orig_zh", "rev_zh", "rev_en", "ownerNote", "zhEditedAt", "enSyncedAt"):
                    if field in patch and isinstance(patch[field], str):
                        if len(patch[field]) > 250_000:
                            raise ValueError(f"Field {field} exceeds max length.")
                        rec[field] = patch[field]
                if "zhNeedsEnSync" in patch and isinstance(patch["zhNeedsEnSync"], bool):
                    rec["zhNeedsEnSync"] = patch["zhNeedsEnSync"]
                elif "rev_zh" in patch and "rev_en" not in patch:
                    orig_zh = (rec.get("orig_zh") or it.get("orig_zh", "")).strip()
                    if patch["rev_zh"].strip() != orig_zh and patch["rev_zh"].strip() != (it.get("rev_zh") or "").strip():
                        rec["zhNeedsEnSync"] = True
                        rec["zhEditedAt"] = now
                rec["updatedAt"] = now
            self._save_rev_state_locked()
            return {"ok": True, "updatedAt": self.rev_state["updatedAt"]}

    def revision_set_zh_lock(self, item_ids: str | list[str], locked: bool) -> dict[str, Any]:
        ids = [item_ids] if isinstance(item_ids, str) else list(item_ids or [])
        if not ids:
            raise ValueError("请指定至少一个段落 ID。")
        with self._lock:
            items_by_id = {it["id"]: it for it in self.manuscript.get("items", [])}
            cur_items = self.rev_state.setdefault("items", {})
            now = utc_now()
            updated: list[str] = []
            for iid in ids:
                if iid not in items_by_id:
                    raise ValueError(f"未找到段落 ID: {iid}")
                rec = cur_items.setdefault(iid, self._default_rev_item_state(items_by_id[iid]))
                rec["zhLocked"] = bool(locked)
                rec["zhLockedAt"] = now if locked else ""
                rec["updatedAt"] = now
                updated.append(iid)
            self._save_rev_state_locked()
            return {
                "ok": True,
                "locked": bool(locked),
                "itemIds": updated,
                "revisionState": self.rev_state,
                "workflow": self.get_workflow_summary(),
                "bridge": self.get_bridge_map(),
            }

    def revision_propose_edit(
        self,
        item_id: str,
        *,
        rev_en: str | None = None,
        rev_zh: str | None = None,
        changes: list[dict[str, str]] | None = None,
        evidence_note: str | None = None,
        mark_en_synced: bool = True,
        status: str | None = "pending",
    ) -> dict[str, Any]:
        with self._lock:
            it = next((x for x in self.manuscript.get("items", []) if x["id"] == item_id), None)
            if not it:
                raise ValueError(f"未找到段落 ID: {item_id}")
            rec = self.rev_state.setdefault("items", {}).setdefault(item_id, self._default_rev_item_state(it))
            if rev_zh is not None and rec.get("zhLocked") and rev_zh != rec.get("rev_zh", ""):
                raise ValueError(f"段落 {it.get('code') or item_id} 的中文已锁定（zhLocked=true），禁止覆盖中文定稿；请仅更新英文 rev_en 或先解锁。")
            now = utc_now()
            if rev_en is not None:
                rec["rev_en"] = rev_en
                if mark_en_synced:
                    rec["zhNeedsEnSync"] = False
                    rec["enSyncedAt"] = now
            if rev_zh is not None:
                rec["rev_zh"] = rev_zh
                if rev_en is None:
                    rec["zhNeedsEnSync"] = True
                    rec["zhEditedAt"] = now
            if status in VALID_REV_STATUSES:
                rec["status"] = status
            if changes is not None or evidence_note is not None:
                it["hasProposal"] = True
                if changes is not None:
                    it["changes"] = changes
                if evidence_note is not None:
                    it["evidenceNote"] = evidence_note
                atomic_write_json(self.manuscript_path, self.manuscript)
            rec["updatedAt"] = now
            self._save_rev_state_locked()
            return self.revision_get_item(item_id)

    def revision_set_status(self, item_id: str, status: str) -> dict[str, Any]:
        if status not in VALID_REV_STATUSES:
            raise ValueError(f"无效状态: {status}（允许: {', '.join(sorted(VALID_REV_STATUSES))}）")
        return self.update_revision_state({"items": {item_id: {"status": status}}})

    def revision_add_note(self, item_id: str, note: str, *, append: bool = False) -> dict[str, Any]:
        with self._lock:
            cur = self.revision_get_item(item_id)["state"].get("ownerNote", "")
            new_note = f"{cur}\n{note}".strip() if (append and cur.strip()) else note
            return self.update_revision_state({"items": {item_id: {"ownerNote": new_note}}})

    def revision_list_zh_sync_queue(self) -> list[dict[str, Any]]:
        with self._lock:
            out: list[dict[str, Any]] = []
            for it in self.manuscript.get("items", []):
                st = self.rev_state.get("items", {}).get(it["id"], {})
                if st.get("zhNeedsEnSync"):
                    orig_en = it.get("orig_en", "")
                    rev_en = st.get("rev_en", "")
                    out.append({
                        "id": it["id"],
                        "code": it.get("code", ""),
                        "title": it.get("title", ""),
                        "zhLocked": bool(st.get("zhLocked")),
                        "zhLockedAt": st.get("zhLockedAt", ""),
                        "orig_zh": st.get("orig_zh") or it.get("orig_zh", ""),
                        "rev_zh": st.get("rev_zh", ""),
                        "orig_en": orig_en,
                        "rev_en": rev_en,
                        "ownerNote": st.get("ownerNote", ""),
                        "zhEditedAt": st.get("zhEditedAt", ""),
                        "integrity": check_latex_translation_integrity(orig_en, rev_en),
                    })
            return out

    # ------------------------------------------------------------------
    # Three-Stage Workflow: Macro -> Local Fine-Tuning -> Translation/Submit
    # ------------------------------------------------------------------
    def get_workflow_summary(self) -> dict[str, Any]:
        with self._lock:
            stage = self.rev_state.get("workflowStage", "macro")
            snap = self.rev_state.get("baselineSnapshot")
            reqs = list(self.rev_state.get("localRequests") or [])
            items = self.manuscript.get("items", [])
            st_map = self.rev_state.get("items", {})
            anchors = self.rev_state.get("anchorStatus") or {}
            compile_info = self.rev_state.get("lastCompile") or {}

            zh_sync_cnt = sum(1 for it in items if st_map.get(it["id"], {}).get("zhNeedsEnSync"))
            zh_locked_cnt = sum(1 for it in items if st_map.get(it["id"], {}).get("zhLocked"))
            open_local = sum(1 for r in reqs if r.get("status") in ("open", "proposed"))
            unpushed_approved = sum(1 for it in items if st_map.get(it["id"], {}).get("status") == "approved")
            drifted = sum(1 for it in items if anchors.get(it["id"]) == "drifted")
            compile_errors = compile_info.get("errorCount")

            return {
                "workflowStage": stage,
                "baselineLockedAt": (snap or {}).get("lockedAt", ""),
                "baselineLabel": (snap or {}).get("label", ""),
                "localRequestCounts": {
                    "total": len(reqs),
                    "open": sum(1 for r in reqs if r.get("status") == "open"),
                    "proposed": sum(1 for r in reqs if r.get("status") == "proposed"),
                    "resolved": sum(1 for r in reqs if r.get("status") == "resolved"),
                },
                "submissionChecklist": dict(self.rev_state.get("submissionChecklist") or {}),
                "readiness": {
                    "totalItems": len(items),
                    "zhLockedCount": zh_locked_cnt,
                    "zhNeedsEnSyncCount": zh_sync_cnt,
                    "openLocalRequestCount": open_local,
                    "unpushedApprovedCount": unpushed_approved,
                    "driftedAnchorCount": drifted,
                    "compileErrorCount": compile_errors,
                    "hasCompiledPdf": self.latest_pdf_path.is_file(),
                },
            }

    def set_workflow_stage(
        self,
        stage: str,
        *,
        lock_baseline: bool = False,
        baseline_label: str = "",
    ) -> dict[str, Any]:
        clean = (stage or "").strip().lower()
        if clean not in VALID_WORKFLOW_STAGES:
            raise ValueError(f"无效论文阶段: {stage}（允许: macro, local, translation）")
        with self._lock:
            self.rev_state["workflowStage"] = clean
            if lock_baseline or (clean == "local" and not self.rev_state.get("baselineSnapshot")):
                snap_items: dict[str, dict[str, Any]] = {}
                cur_items = self.rev_state.get("items", {})
                for it in self.manuscript.get("items", []):
                    iid = it["id"]
                    rec = cur_items.get(iid, {})
                    snap_items[iid] = {
                        "rev_zh": rec.get("rev_zh") if rec.get("rev_zh") is not None else it.get("rev_zh", ""),
                        "rev_en": rec.get("rev_en") if rec.get("rev_en") is not None else it.get("rev_en", ""),
                        "status": rec.get("status", "unchanged"),
                    }
                self.rev_state["baselineSnapshot"] = {
                    "lockedAt": utc_now(),
                    "localTime": local_stamp(),
                    "label": baseline_label.strip() or f"初版锁定 ({local_stamp()})",
                    "items": snap_items,
                }
            self._save_rev_state_locked()
            return {"ok": True, "revisionState": self.rev_state, "workflow": self.get_workflow_summary()}

    def save_version_a_snapshot(
        self,
        *,
        label: str = "",
        item_id: str | None = None,
    ) -> dict[str, Any]:
        """Save current Workspace B state (whole paper or single section) as pinned Version A."""
        with self._lock:
            cur_items = self.rev_state.get("items", {})
            existing_base = self.rev_state.get("baselineSnapshot") or {}
            existing_map = dict(existing_base.get("items") or {})
            snap_items: dict[str, dict[str, Any]] = {}
            for it in self.manuscript.get("items", []):
                iid = it["id"]
                rec = cur_items.get(iid, {})
                if item_id and iid != item_id:
                    if iid in existing_map:
                        snap_items[iid] = dict(existing_map[iid])
                    else:
                        snap_items[iid] = {
                            "rev_zh": rec.get("orig_zh") or it.get("orig_zh", ""),
                            "rev_en": it.get("orig_en", ""),
                            "status": "unchanged",
                        }
                else:
                    snap_items[iid] = {
                        "rev_zh": rec.get("rev_zh") if rec.get("rev_zh") is not None else it.get("rev_zh", ""),
                        "rev_en": rec.get("rev_en") if rec.get("rev_en") is not None else it.get("rev_en", ""),
                        "status": rec.get("status", "unchanged"),
                    }
            stamp = local_stamp()
            snap_id = f"ver-a-{int(time.time())}"
            clean_label = (label or "").strip() or (
                f"基准 A · {stamp}" if not item_id else f"基准 A（更新 {item_id} · {stamp}）"
            )
            snapshot = {
                "id": snap_id,
                "lockedAt": utc_now(),
                "localTime": stamp,
                "label": clean_label,
                "items": snap_items,
            }
            self.rev_state["baselineSnapshot"] = snapshot
            self.rev_state["activeVersionA"] = snap_id
            history = list(self.rev_state.get("versionSnapshots") or [])
            history = [s for s in history if s.get("id") != snap_id]
            history.insert(0, snapshot)
            self.rev_state["versionSnapshots"] = history[:15]
            self._save_rev_state_locked()
            return {"ok": True, "snapshot": snapshot, "revisionState": self.rev_state}

    def select_version_a(self, version_id: str) -> dict[str, Any]:
        """Switch which pinned version is displayed in Workspace A ('orig', 'baseline', or a snapshot id)."""
        vid = (version_id or "orig").strip()
        with self._lock:
            if vid == "orig":
                self.rev_state["activeVersionA"] = "orig"
            elif vid == "baseline":
                self.rev_state["activeVersionA"] = "baseline" if self.rev_state.get("baselineSnapshot") else "orig"
            else:
                found = next(
                    (s for s in (self.rev_state.get("versionSnapshots") or []) if s.get("id") == vid),
                    None,
                )
                if not found:
                    if (self.rev_state.get("baselineSnapshot") or {}).get("id") == vid:
                        found = self.rev_state["baselineSnapshot"]
                    else:
                        raise ValueError(f"未找到基准版本快照: {vid}")
                self.rev_state["baselineSnapshot"] = found
                self.rev_state["activeVersionA"] = vid
            self._save_rev_state_locked()
            return {"ok": True, "activeVersionA": self.rev_state["activeVersionA"], "revisionState": self.rev_state}

    def list_local_requests(
        self,
        *,
        status: str | None = None,
        item_id: str | None = None,
    ) -> list[dict[str, Any]]:
        with self._lock:
            reqs = list(self.rev_state.get("localRequests") or [])
            items_by_id = {it["id"]: it for it in self.manuscript.get("items", [])}
            cur_items = self.rev_state.get("items", {})
            out: list[dict[str, Any]] = []
            for r in reqs:
                if status and status != "all" and r.get("status") != status:
                    continue
                if item_id and r.get("itemId") != item_id:
                    continue
                it = items_by_id.get(r.get("itemId"), {})
                rec = cur_items.get(r.get("itemId"), {})
                out.append({
                    **r,
                    "currentRevZh": rec.get("rev_zh") if rec.get("rev_zh") is not None else it.get("rev_zh", ""),
                    "currentRevEn": rec.get("rev_en") if rec.get("rev_en") is not None else it.get("rev_en", ""),
                })
            return out

    def add_local_request(
        self,
        *,
        item_id: str,
        instruction: str,
        selected_text: str = "",
        lang: str = "zh",
    ) -> dict[str, Any]:
        clean_inst = (instruction or "").strip()
        if not clean_inst:
            raise ValueError("请输入需要 AI 局部调整的具体要求。")
        clean_lang = "en" if str(lang).strip().lower() == "en" else "zh"
        with self._lock:
            it = next((x for x in self.manuscript.get("items", []) if x["id"] == item_id), None)
            if not it:
                raise ValueError(f"未找到段落 ID: {item_id}")
            reqs = self.rev_state.setdefault("localRequests", [])
            next_num = 1
            existing_ids = {r.get("id") for r in reqs}
            while f"LOC-{next_num:02d}" in existing_ids:
                next_num += 1
            now = utc_now()
            req_obj = {
                "id": f"LOC-{next_num:02d}",
                "itemId": item_id,
                "itemCode": it.get("code", ""),
                "itemTitle": it.get("title", ""),
                "lang": clean_lang,
                "selectedText": (selected_text or "").strip()[:4000],
                "instruction": clean_inst[:4000],
                "status": "open",
                "resolutionNote": "",
                "createdAt": now,
                "localTime": local_stamp(),
                "updatedAt": now,
            }
            reqs.insert(0, req_obj)
            if self.rev_state.get("workflowStage") == "macro" and not self.rev_state.get("baselineSnapshot"):
                pass  # keep current stage unless user switches
            self._save_rev_state_locked()
            return {"ok": True, "request": req_obj, "localRequests": reqs}

    def update_local_request_status(
        self,
        req_id: str,
        status: str,
        *,
        resolution_note: str | None = None,
    ) -> dict[str, Any]:
        if status not in VALID_LOCAL_REQ_STATUSES:
            raise ValueError(f"无效局部调整状态: {status}（允许: open, proposed, resolved）")
        with self._lock:
            reqs = self.rev_state.setdefault("localRequests", [])
            target = next((r for r in reqs if r.get("id") == req_id), None)
            if not target:
                raise ValueError(f"未找到局部调整编号: {req_id}")
            target["status"] = status
            if resolution_note is not None:
                target["resolutionNote"] = resolution_note.strip()[:2000]
            target["updatedAt"] = utc_now()
            self._save_rev_state_locked()
            return {"ok": True, "request": target, "localRequests": reqs}

    def delete_local_request(self, req_id: str) -> dict[str, Any]:
        with self._lock:
            reqs = self.rev_state.setdefault("localRequests", [])
            before = len(reqs)
            self.rev_state["localRequests"] = [r for r in reqs if r.get("id") != req_id]
            if len(self.rev_state["localRequests"]) == before:
                raise ValueError(f"未找到局部调整编号: {req_id}")
            self._save_rev_state_locked()
            return {"ok": True, "localRequests": self.rev_state["localRequests"]}

    def update_submission_checklist(self, patch: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            chk = self.rev_state.setdefault("submissionChecklist", {})
            for k in ("terminologyChecked", "citationsChecked", "anonymizationChecked", "numericAccuracyChecked"):
                if k in patch:
                    chk[k] = bool(patch[k])
            self._save_rev_state_locked()
            return {"ok": True, "submissionChecklist": chk, "workflow": self.get_workflow_summary()}

    def import_from_tex_file(
        self,
        tex_path: Path,
        *,
        brand: str = "",
        venue: str = "",
        granularity: str = "section",
        bind_local: bool = True,
        recursive: bool = True,
    ) -> dict[str, Any]:
        """Parse a local .tex file (plus \\input sub-files when recursive=True) and bind LocalTexBackend."""
        from import_tex import parse_manuscript_multifile

        src = Path(tex_path).expanduser().resolve()
        if not src.is_file():
            raise ValueError(f"找不到 LaTeX 文件: {src}")
        base_dir = src.parent

        def read_local_rel(rel_path: str) -> str:
            target = (base_dir / rel_path).resolve()
            if target != base_dir and base_dir not in target.parents:
                raise ValueError(f"非法相对引用路径: {rel_path}")
            return target.read_text(encoding="utf-8")

        raw_tex = src.read_text(encoding="utf-8")
        ms = parse_manuscript_multifile(
            src.name,
            read_local_rel,
            brand_name=brand or base_dir.name or "MyPaper",
            target_venue=venue or "LaTeX Manuscript",
            backend_hint="local" if bind_local else "texlite",
            project_ref=str(base_dir) if bind_local else "",
            recursive=recursive,
        )
        return self._apply_imported_manuscript(
            ms,
            raw_entry_tex=raw_tex,
            backend_name="local" if bind_local else None,
            project_ref=str(src) if bind_local else None,
            local_dir=base_dir,
            local_file=src.name,
        )

    def import_from_tex_content(
        self,
        raw_tex: str,
        *,
        filename: str = "main.tex",
        brand: str = "",
        venue: str = "",
    ) -> dict[str, Any]:
        """Parse uploaded .tex text (Web browser fallback) and save into workspace Local TeX folder."""
        from import_tex import parse_manuscript

        clean_name = Path(filename or "main.tex").name or "main.tex"
        if not clean_name.lower().endswith(".tex"):
            clean_name += ".tex"
        dest = self.data_dir / clean_name
        dest.write_text(raw_tex, encoding="utf-8")
        ms = parse_manuscript(
            raw_tex,
            brand_name=brand or Path(clean_name).stem or "MyPaper",
            target_venue=venue or "LaTeX Manuscript",
            tex_file=clean_name,
            backend_hint="local",
            project_ref=str(self.data_dir),
        )
        return self._apply_imported_manuscript(
            ms,
            raw_entry_tex=raw_tex,
            backend_name="local",
            project_ref=str(dest),
            local_dir=self.data_dir,
            local_file=clean_name,
        )

    def import_from_backend(
        self,
        backend_name: str,
        *,
        project_ref: str | None = None,
        tex_file: str = "main.tex",
        brand: str = "",
        venue: str = "",
        recursive: bool = True,
        preserve_edits: bool = False,
    ) -> dict[str, Any]:
        """Import a manuscript directly from TexLite, Overleaf, or Local TeX backend."""
        from import_tex import parse_manuscript_multifile

        res = self.backends.switch(backend_name, project_ref=project_ref)
        backend = self.backends.active
        st_info = backend.get_status()
        target_tex = (tex_file or st_info.get("mainFile") or "main.tex").strip() or "main.tex"
        proj_id = st_info.get("activeProjectId") or (project_ref or "")
        proj_name = st_info.get("activeProjectName") or ""
        proj_url = st_info.get("projectUrl") or ""

        files_cache: dict[str, str] = {}

        def read_remote(rel_path: str) -> str:
            txt = backend.read_file(rel_path, project_ref=project_ref or proj_id or None)
            files_cache[rel_path] = txt
            return txt

        ms = parse_manuscript_multifile(
            target_tex,
            read_remote,
            brand_name=brand or proj_name or "MyPaper",
            target_venue=venue or "LaTeX Manuscript",
            backend_hint=backend.backend_type,
            project_ref=str(proj_id),
            project_url=str(proj_url),
            recursive=recursive,
        )
        raw_entry = files_cache.get(target_tex, "")
        return self._apply_imported_manuscript(
            ms,
            raw_entry_tex=raw_entry,
            backend_name=backend.backend_type,
            project_ref=str(proj_id),
            selected_project=res.get("selectedProject"),
            preserve_edits=preserve_edits,
            files_cache=files_cache,
        )

    def _apply_imported_manuscript(
        self,
        ms: dict[str, Any],
        *,
        raw_entry_tex: str,
        backend_name: str | None = None,
        project_ref: str | None = None,
        selected_project: dict[str, Any] | None = None,
        local_dir: Path | None = None,
        local_file: str | None = None,
        preserve_edits: bool = False,
        files_cache: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            old_by_sha: dict[str, dict[str, Any]] = {}
            if preserve_edits:
                old_states = self.rev_state.get("items", {})
                for old_it in self.manuscript.get("items", []):
                    sha = old_it.get("origSha")
                    if sha:
                        old_by_sha[sha] = old_states.get(old_it["id"], {})

            atomic_write_json(self.manuscript_path, ms)
            self.manuscript = ms
            new_items_state: dict[str, Any] = {}
            for it in ms.get("items", []):
                base_st = self._default_rev_item_state(it)
                if preserve_edits and it.get("origSha") in old_by_sha:
                    prev = old_by_sha[it["origSha"]]
                    for k in ("status", "orig_zh", "rev_zh", "rev_en", "ownerNote", "zhNeedsEnSync", "pushedEn", "pushedAt"):
                        if prev.get(k) not in (None, ""):
                            base_st[k] = prev[k]
                new_items_state[it["id"]] = base_st

            self.rev_state = {
                "schema": "paper-revision-state-v1",
                "updatedAt": utc_now(),
                "lastSyncedAt": utc_now(),
                "lastCompile": None,
                "items": new_items_state,
            }
            if raw_entry_tex:
                self.live_tex_path.write_text(raw_entry_tex, encoding="utf-8")

            norm_map = {k: v.replace("\r\n", "\n") for k, v in (files_cache or {}).items()}
            if raw_entry_tex:
                norm_map.setdefault(ms.get("texFile", "main.tex"), raw_entry_tex.replace("\r\n", "\n"))
            self.rev_state["anchorStatus"] = self._compute_anchor_status_locked(
                raw_entry_tex.replace("\r\n", "\n"),
                live_by_file=norm_map if norm_map else None,
            )
            self._save_rev_state_locked()

            if backend_name == "local" and local_dir is not None:
                self.config["activeBackend"] = "local"
                self.config["localTexDir"] = str(local_dir)
                self.config["localTexFile"] = local_file or "main.tex"
                self._save_config_locked()
                self.backends.switch("local", project_ref=project_ref or str(local_dir))
            elif backend_name:
                self.config["activeBackend"] = backend_name
                if backend_name == "texlite":
                    self.config["texliteProject"] = (selected_project or {}).get("id") or project_ref or ""
                self._save_config_locked()
            return self.get_bootstrap()

    def import_revision_backup(self, backup: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(backup, dict):
            raise ValueError("无效的备份文件格式。")
        st = backup.get("revisionState") or backup.get("state")
        if not isinstance(st, dict):
            raise ValueError("备份缺少 revisionState/state 对象。")
        return self.update_revision_state(st)

    # ------------------------------------------------------------------
    # LaTeX Backend Sync / Push / Compile / Comments
    # ------------------------------------------------------------------
    def _compute_anchor_status_locked(
        self,
        live_tex_norm: str,
        *,
        live_by_file: dict[str, str] | None = None,
    ) -> dict[str, str]:
        out: dict[str, str] = {}
        cur_items = self.rev_state.get("items", {})
        default_tf = self.manuscript.get("texFile", "main.tex")
        for it in self.manuscript.get("items", []):
            iid = it["id"]
            rec = cur_items.get(iid, {})
            orig = it["orig_en"].replace("\r\n", "\n")
            rev = (rec.get("rev_en") or it["rev_en"]).replace("\r\n", "\n")
            pushed = (rec.get("pushedEn") or "").replace("\r\n", "\n")
            tf = it.get("texFile") or default_tf
            haystack = (live_by_file.get(tf) if live_by_file else None)
            if haystack is None:
                haystack = live_tex_norm
            if rev != orig and haystack.count(rev) == 1:
                out[iid] = "already_applied"
            elif pushed and haystack.count(pushed) == 1:
                out[iid] = "ready_repush"
            elif orig and haystack.count(orig) == 1:
                out[iid] = "ready"
            else:
                out[iid] = "drifted"
        return out

    def switch_backend(self, backend_name: str, project_ref: str | None = None) -> dict[str, Any]:
        with self._lock:
            res = self.backends.switch(backend_name, project_ref=project_ref)
            self.config["activeBackend"] = self.backends.active_name
            if backend_name == "texlite" and res.get("selectedProject"):
                self.config["texliteProject"] = res["selectedProject"]["id"]
            elif backend_name == "local":
                local_b = self.backends.get("local")
                self.config["localTexDir"] = str(getattr(local_b, "tex_dir", ""))
                self.config["localTexFile"] = str(getattr(local_b, "main_file", "main.tex"))
            self._save_config_locked()
            res["status"] = self.backends.get_summary(self.latest_pdf_path)
            return res

    def sync_from_latex(self, *, tex_file: str | None = None, project_ref: str | None = None) -> dict[str, Any]:
        backend = self.backends.active
        default_file = tex_file or self.manuscript.get("texFile", "main.tex")
        target_files = [default_file]
        for it in self.manuscript.get("items", []):
            tf = it.get("texFile") or default_file
            if tf not in target_files:
                target_files.append(tf)

        live_by_file: dict[str, str] = {}
        live_norm_by_file: dict[str, str] = {}
        for tf in target_files:
            content = backend.read_file(tf, project_ref=project_ref)
            live_by_file[tf] = content
            live_norm_by_file[tf] = content.replace("\r\n", "\n")

        live_tex = live_by_file[default_file]
        live_norm = live_norm_by_file[default_file]
        with self._lock:
            self.live_tex_path.write_text(live_tex, encoding="utf-8")
            anchor_status = self._compute_anchor_status_locked(live_norm, live_by_file=live_norm_by_file)
            self.rev_state["lastSyncedAt"] = utc_now()
            self.rev_state["anchorStatus"] = anchor_status
            self._save_rev_state_locked()
            return {
                "ok": True,
                "backend": backend.backend_type,
                "texFile": default_file,
                "texFiles": target_files,
                "lastSyncedAt": self.rev_state["lastSyncedAt"],
                "charCount": sum(len(v) for v in live_by_file.values()),
                "lineCount": sum(v.count("\n") + 1 for v in live_norm_by_file.values()),
                "anchorStatus": anchor_status,
                "latex": self.backends.get_summary(self.latest_pdf_path),
            }

    def compile_latex(
        self,
        *,
        engine: str | None = None,
        main_file: str | None = None,
        project_ref: str | None = None,
    ) -> dict[str, Any]:
        backend = self.backends.active
        res = backend.compile_project(
            engine=engine,
            main_file=main_file or self.manuscript.get("texFile", "main.tex"),
            pdf_dest=self.latest_pdf_path,
            project_ref=project_ref,
        )
        with self._lock:
            self.rev_state["lastCompile"] = res
            self._save_rev_state_locked()
        return res

    def _asset_search_roots(self) -> tuple[Path, list[Path]]:
        local_b = self.backends.get("local")
        tex_dir = getattr(local_b, "tex_dir", self.data_dir)
        tex_dir = Path(tex_dir).resolve()
        ws_tex_proj = (self.data_dir / "tex_project").resolve()
        if ws_tex_proj.is_dir() and (tex_dir == ws_tex_proj or ws_tex_proj in tex_dir.parents):
            allowed_root = ws_tex_proj
        elif tex_dir == self.data_dir or self.data_dir in tex_dir.parents:
            allowed_root = self.data_dir.resolve()
        else:
            allowed_root = tex_dir
        dirs = [tex_dir]
        for sub in ("figures", "Figures", "figs", "images", "img"):
            cand = (tex_dir / sub).resolve()
            if cand.is_dir() and (cand == allowed_root or allowed_root in cand.parents):
                dirs.append(cand)
        if allowed_root not in dirs and allowed_root.is_dir():
            dirs.append(allowed_root)
        return allowed_root, dirs

    def get_included_tex_map(self) -> dict[str, str]:
        """Safely read small \\input{...} sub-files (e.g. tables/*.tex) for inline preview."""
        out: dict[str, str] = {}
        allowed_root, dirs = self._asset_search_roots()
        tex_dir = dirs[0]
        seen: set[str] = set()
        inp_re = re.compile(r"\\input\{([^}]+)\}")
        for it in self.manuscript.get("items", []):
            for field in ("orig_en", "rev_en", "orig_zh", "rev_zh"):
                txt = it.get(field) or ""
                if "\\input{" not in txt:
                    continue
                for m in inp_re.finditer(txt):
                    raw = m.group(1).strip()
                    if not raw or raw in seen or len(out) >= 40:
                        continue
                    seen.add(raw)
                    rel = raw if raw.lower().endswith(".tex") else f"{raw}.tex"
                    try:
                        target = (tex_dir / rel.replace("\\", "/")).resolve()
                    except Exception:
                        continue
                    if not (target == allowed_root or allowed_root in target.parents):
                        continue
                    if target.is_file() and target.stat().st_size <= 128_000:
                        content = target.read_text(encoding="utf-8", errors="replace")
                        out[raw] = content
                        out[rel] = content
        return out

    def resolve_latex_asset(self, rel_path: str) -> tuple[Path, str] | None:
        """Resolve a figure path from \\includegraphics{...} to a displayable image safely."""
        clean = (rel_path or "").strip().strip('"').strip("'").replace("\\", "/")
        if not clean or clean.startswith("/") or clean.startswith("~") or ":" in clean:
            return None
        allowed_root, dirs = self._asset_search_roots()
        mime_map = {
            ".png": "image/png",
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".webp": "image/webp",
            ".svg": "image/svg+xml",
            ".gif": "image/gif",
            ".pdf": "application/pdf",
        }
        p_obj = Path(clean)
        cand_names: list[str] = []
        if p_obj.suffix.lower() == ".pdf":
            cand_names.extend([str(p_obj.with_suffix(".png")), str(p_obj.with_suffix(".webp")), str(p_obj.with_suffix(".jpg")), clean])
        elif p_obj.suffix.lower() in mime_map:
            cand_names.append(clean)
        else:
            cand_names.extend([f"{clean}.png", f"{clean}.webp", f"{clean}.jpg", f"{clean}.svg", f"{clean}.pdf", clean])

        found_pdf: Path | None = None
        for base in dirs:
            for name in cand_names:
                try:
                    target = (base / name).resolve()
                except Exception:
                    continue
                if not (target == allowed_root or allowed_root in target.parents):
                    continue
                if target.is_file():
                    ext = target.suffix.lower()
                    if ext in mime_map and ext != ".pdf":
                        return target, mime_map[ext]
                    if ext == ".pdf" and found_pdf is None:
                        found_pdf = target
        if found_pdf is not None:
            # Optional on-the-fly PDF->PNG cache if pymupdf is available
            try:
                cache_dir = self.data_dir / "_fig_cache"
                cache_dir.mkdir(parents=True, exist_ok=True)
                key = hashlib.sha256(f"{found_pdf}:{found_pdf.stat().st_mtime_ns}".encode("utf-8")).hexdigest()[:16]
                cached_png = cache_dir / f"{key}.png"
                if not cached_png.is_file():
                    import fitz  # type: ignore
                    doc = fitz.open(str(found_pdf))
                    doc[0].get_pixmap(dpi=160, alpha=False).save(str(cached_png))
                    doc.close()
                if cached_png.is_file():
                    return cached_png, "image/png"
            except Exception:
                pass
            return found_pdf, "application/pdf"
        return None

    def push_to_latex(
        self,
        item_ids: list[str],
        *,
        track_changes: bool = False,
        version_comment: str = "",
        do_compile: bool = True,
        engine: str | None = None,
        project_ref: str | None = None,
        allow_skip_snapshot: bool = False,
    ) -> dict[str, Any]:
        if not item_ids:
            raise ValueError("请先勾选至少一条已确认的段落再推送。")

        default_tex_file = self.manuscript.get("texFile", "main.tex")
        with self._lock:
            items_by_id = {it["id"]: it for it in self.manuscript.get("items", [])}
            cur_items = self.rev_state.get("items", {})
            patches_by_file: dict[str, list[dict[str, Any]]] = {}
            plan: list[dict[str, Any]] = []
            for iid in item_ids:
                it = items_by_id.get(iid)
                if not it:
                    raise ValueError(f"未找到段落编号: {iid}")
                rec = cur_items.get(iid, {})
                target_en = (rec.get("rev_en") or it["rev_en"]).replace("\r\n", "\n")
                orig_en = it["orig_en"].replace("\r\n", "\n")
                pushed_en = (rec.get("pushedEn") or "").replace("\r\n", "\n")
                tf = it.get("texFile") or default_tex_file
                entry = {
                    "id": iid,
                    "code": it["code"],
                    "title": it["title"],
                    "label": f"{it['code']}（{it['title']}）",
                    "texFile": tf,
                    "orig": orig_en,
                    "pushed": pushed_en,
                    "target": target_en,
                }
                plan.append(entry)
                patches_by_file.setdefault(tf, []).append(entry)

        snap_note = version_comment.strip() or f"Before Paper Workbench Push ({local_stamp()})"
        backend = self.backends.active
        all_applied: list[dict[str, Any]] = []
        all_skipped: list[Any] = []
        content_by_file_norm: dict[str, str] = {}
        last_snap: dict[str, Any] = {}
        entry_content = ""
        for tf, tf_patches in patches_by_file.items():
            patch_res = backend.patch_file(
                tf,
                tf_patches,
                track_changes=track_changes,
                version_comment=snap_note,
                project_ref=project_ref,
                allow_skip_snapshot=allow_skip_snapshot,
            )
            all_applied.extend(patch_res["applied"])
            all_skipped.extend(patch_res.get("skipped", []))
            content_by_file_norm[tf] = patch_res["contentNorm"]
            last_snap = patch_res.get("snapshot") or last_snap
            if tf == default_tex_file:
                entry_content = patch_res["content"]

        patch_res = {
            "applied": all_applied,
            "skipped": all_skipped,
            "snapshot": last_snap,
            "content": entry_content or next(iter(content_by_file_norm.values()), ""),
            "contentNorm": content_by_file_norm.get(default_tex_file, next(iter(content_by_file_norm.values()), "")),
        }
        tex_file = default_tex_file

        compile_res: dict[str, Any] = {
            "ok": True,
            "status": "skipped",
            "pages": None,
            "errorCount": 0,
            "warningCount": 0,
            "errors": [],
            "warnings": [],
            "logTail": "",
            "hasCachedPdf": self.latest_pdf_path.is_file(),
            "elapsedSec": 0.0,
        }
        if do_compile:
            try:
                compile_res = self.compile_latex(engine=engine, main_file=tex_file, project_ref=project_ref)
            except LatexBackendError as exc:
                compile_res["ok"] = False
                compile_res["status"] = "compile_skipped"
                compile_res["warnings"] = [str(exc)]

        now = utc_now()
        applied_codes = [
            next((e["code"] for e in plan if e["id"] == op.get("id")), op["label"])
            for op in patch_res["applied"]
        ]
        snap = patch_res.get("snapshot") or {}

        with self._lock:
            self.live_tex_path.write_text(patch_res["content"], encoding="utf-8")
            for entry in plan:
                rec = self.rev_state["items"].setdefault(entry["id"], {})
                rec["status"] = "pushed"
                rec["pushedEn"] = entry["target"]
                rec["pushedAt"] = now
                rec["updatedAt"] = now
            self.rev_state["lastSyncedAt"] = now
            self.rev_state["anchorStatus"] = self._compute_anchor_status_locked(
                patch_res["contentNorm"],
                live_by_file=content_by_file_norm,
            )
            self._save_rev_state_locked()

            hist_item = {
                "pushedAt": now,
                "localTime": local_stamp(),
                "backend": backend.backend_type,
                "appliedCodes": applied_codes,
                "skippedCodes": patch_res.get("skipped", []),
                "trackChanges": bool(track_changes),
                "versionComment": snap_note,
                "snapshotOk": bool(snap.get("ok", True)),
                "compileStatus": compile_res.get("status"),
                "pages": compile_res.get("pages"),
                "errorCount": compile_res.get("errorCount", 0),
                "warningCount": compile_res.get("warningCount", 0),
                "buildId": compile_res.get("buildId", ""),
            }
            self.push_history.insert(0, hist_item)
            self.push_history = self.push_history[:40]
            atomic_write_json(self.history_path, self.push_history)

        return {
            "ok": True,
            "backend": backend.backend_type,
            "appliedCount": len(patch_res["applied"]),
            "appliedCodes": applied_codes,
            "skippedCodes": patch_res.get("skipped", []),
            "trackChanges": bool(track_changes),
            "snapshotOk": bool(snap.get("ok", True)),
            "snapshotMessage": str(snap.get("message", ""))[:200],
            "compile": compile_res,
            "projectUrl": backend.get_status().get("projectUrl", ""),
            "revisionState": self.rev_state,
            "pushHistory": self.push_history[:30],
            "latex": self.backends.get_summary(self.latest_pdf_path),
            "bridge": self.get_bridge_map(),
        }

    # ------------------------------------------------------------------
    # Rebuttal Studio Persistence & Operations
    # ------------------------------------------------------------------
    def _load_rebuttal_project(self) -> dict[str, Any]:
        if self.reb_project_path.is_file():
            raw = json.loads(self.reb_project_path.read_text(encoding="utf-8"))
            return normalize_project(raw)
        blank = {
            "schema": PROJECT_SCHEMA,
            "projectId": "blank-rebuttal-v1",
            "title": "Paper Workbench · Rebuttal",
            "characterLimit": 1500,
            "reviewers": [],
            "points": [],
        }
        return normalize_project(blank)

    def _load_or_init_reb_state(self) -> dict[str, Any]:
        if self.reb_state_path.is_file():
            try:
                raw = json.loads(self.reb_state_path.read_text(encoding="utf-8"))
                return validate_rebuttal_state(raw, self.reb_source)
            except Exception:
                pass
        st = default_rebuttal_state(self.reb_source)
        atomic_write_json(self.reb_state_path, st)
        return st

    def _save_reb_state_locked(self) -> None:
        if self.reb_state_path.is_file():
            try:
                self.reb_prev_path.write_bytes(self.reb_state_path.read_bytes())
            except Exception:
                pass
        self.reb_state["updatedAt"] = utc_now()
        atomic_write_json(self.reb_state_path, self.reb_state)

    def save_rebuttal_state(self, incoming: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            validated = validate_rebuttal_state(incoming, self.reb_source, previous=self.reb_state)
            self.reb_state = validated
            self._save_reb_state_locked()
            return {"ok": True, "updatedAt": self.reb_state["updatedAt"]}

    def save_rebuttal_project(self, project_raw: dict[str, Any], incoming_state: dict[str, Any] | None = None) -> dict[str, Any]:
        normalized = normalize_project(project_raw)
        with self._lock:
            if any(j.get("status") == "running" for j in self._jobs.values()):
                raise ValueError("请等待当前 Codex 整理任务完成后再修改审稿材料。")
            st = incoming_state if isinstance(incoming_state, dict) else dict(self.reb_state)
            st["schema"] = STATE_SCHEMA
            st["sourceSha256"] = normalized["source_sha256"]
            st["updatedAt"] = utc_now()
            validated = validate_rebuttal_state(st, normalized, previous=self.reb_state)
            self.reb_source = normalized
            self.reb_state = validated
            atomic_write_json(self.reb_project_path, normalized["project"])
            self._save_reb_state_locked()
            return {
                "ok": True,
                "data": self.reb_source,
                "state": self.reb_state,
                "bridge": self.get_bridge_map(),
            }

    def rebuttal_list_reviewers(self) -> list[dict[str, Any]]:
        with self._lock:
            limit = self.reb_source["project"]["characterLimit"]
            out = []
            for r in self.reb_source["reviewers"]:
                rid = r["id"]
                pts = [p for p in self.reb_source["points"] if p["reviewer"] == rid]
                draft = self.reb_state.get("reviewerDrafts", {}).get(rid, {})
                summ = self.reb_state.get("summaries", {}).get(rid, {})
                en_text = summ.get("en", "")
                out.append({
                    **r,
                    "commentCount": len(pts),
                    "weaknessCount": sum(1 for p in pts if p["section"] == "W"),
                    "status": draft.get("status", "todo"),
                    "finalZhChars": len(draft.get("zh", "")),
                    "workspaceChars": len(draft.get("workspace", "")),
                    "consolidatedEnChars": len(en_text),
                    "characterLimit": limit,
                    "overLimit": len(en_text) > limit,
                })
            return out

    def rebuttal_get_reviewer(self, reviewer_id: str) -> dict[str, Any]:
        with self._lock:
            rev = next((r for r in self.reb_source["reviewers"] if r["id"] == reviewer_id), None)
            if not rev:
                raise ValueError(f"未找到审稿人: {reviewer_id}")
            pts = [p for p in self.reb_source["points"] if p["reviewer"] == reviewer_id]
            draft = self.reb_state.get("reviewerDrafts", {}).get(
                reviewer_id, {"zh": "", "workspace": "", "status": "todo", "updatedAt": ""}
            )
            summ = self.reb_state.get("summaries", {}).get(
                reviewer_id, {"en": "", "zh": "", "updatedAt": "", "generatedAt": "", "history": []}
            )
            limit = self.reb_source["project"]["characterLimit"]
            return {
                "reviewer": rev,
                "characterLimit": limit,
                "points": pts,
                "draft": draft,
                "summary": summ,
                "charCheck": check_char_limit(summ.get("en", ""), limit),
                "bridge": self.get_bridge_map()["revisionStatus"],
            }

    def rebuttal_upsert_comment(
        self,
        *,
        reviewer_id: str,
        reviewer_label: str | None = None,
        score: float | None = None,
        confidence: float | None = None,
        point_id: str | None = None,
        section: str = "W",
        title: str = "",
        original_en: str = "",
        original_zh: str = "",
        linked_revisions: list[str] | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            proj = json.loads(json.dumps(self.reb_source["project"]))
            rev = next((r for r in proj["reviewers"] if r["id"] == reviewer_id), None)
            if not rev:
                proj["reviewers"].append({
                    "id": reviewer_id,
                    "label": reviewer_label or reviewer_id,
                    "score": score,
                    "confidence": confidence,
                })
            else:
                if reviewer_label is not None:
                    rev["label"] = reviewer_label
                if score is not None:
                    rev["score"] = score
                if confidence is not None:
                    rev["confidence"] = confidence

            existing = next((p for p in proj["points"] if p["id"] == point_id), None) if point_id else None
            if existing:
                existing["reviewer"] = reviewer_id
                existing["section"] = section or existing.get("section", "W")
                if title:
                    existing["title"] = title
                if original_en is not None:
                    existing["original_en"] = original_en
                if original_zh is not None:
                    existing["original_zh"] = original_zh
                if linked_revisions is not None:
                    existing["linkedRevisions"] = linked_revisions
                saved_id = existing["id"]
            else:
                if not point_id:
                    n = 1
                    existing_ids = {p["id"] for p in proj["points"]}
                    while f"{reviewer_id}-{section}{n:02d}" in existing_ids:
                        n += 1
                    point_id = f"{reviewer_id}-{section}{n:02d}"
                proj["points"].append({
                    "id": point_id,
                    "reviewer": reviewer_id,
                    "section": section,
                    "title": title or f"意见 {point_id}",
                    "original_en": original_en,
                    "original_zh": original_zh,
                    "linkedRevisions": linked_revisions or [],
                })
                saved_id = point_id

            res = self.save_rebuttal_project(proj, self.reb_state)
            res["pointId"] = saved_id
            return res

    def rebuttal_update_draft(
        self,
        reviewer_id: str,
        *,
        zh: str | None = None,
        workspace: str | None = None,
        status: str | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            if reviewer_id not in {r["id"] for r in self.reb_source["reviewers"]}:
                raise ValueError(f"未找到审稿人: {reviewer_id}")
            drafts = self.reb_state.setdefault("reviewerDrafts", {})
            cur = drafts.setdefault(reviewer_id, {"zh": "", "workspace": "", "status": "todo", "updatedAt": ""})
            if zh is not None:
                cur["zh"] = zh
            if workspace is not None:
                cur["workspace"] = workspace
            if status in ("todo", "writing", "done"):
                cur["status"] = status
            elif cur.get("status") == "todo" and (zh or workspace):
                cur["status"] = "writing"
            cur["updatedAt"] = utc_now()
            self._save_reb_state_locked()
            return {"ok": True, "reviewer": reviewer_id, "draft": cur}

    def rebuttal_save_consolidated(
        self,
        reviewer_id: str,
        *,
        english: str,
        chinese: str = "",
        label: str = "更新前的整合稿",
        allow_over_limit: bool = False,
    ) -> dict[str, Any]:
        with self._lock:
            if reviewer_id not in {r["id"] for r in self.reb_source["reviewers"]}:
                raise ValueError(f"未找到审稿人: {reviewer_id}")
            limit = self.reb_source["project"]["characterLimit"]
            check = check_char_limit(english, limit)
            if not check["withinLimit"] and not allow_over_limit:
                raise ValueError(
                    f"英文回复共 {check['charCount']} 字符，超过上限 {limit} 字符（超出 {check['overBy']} 字符）。"
                )
            summaries = self.reb_state.setdefault("summaries", {})
            old = summaries.get(reviewer_id, {"en": "", "zh": "", "updatedAt": "", "generatedAt": "", "sourceSignature": "", "lastJobId": "", "history": []})
            history = list(old.get("history") or [])
            if old.get("en") or old.get("zh"):
                history.insert(0, {
                    "en": old.get("en", ""),
                    "zh": old.get("zh", ""),
                    "updatedAt": old.get("updatedAt", ""),
                    "sourceSignature": old.get("sourceSignature", ""),
                    "label": label,
                })
            now = utc_now()
            summaries[reviewer_id] = {
                "en": english,
                "zh": chinese,
                "updatedAt": now,
                "generatedAt": now,
                "sourceSignature": old.get("sourceSignature", ""),
                "lastJobId": old.get("lastJobId", ""),
                "history": history[:20],
            }
            self._save_reb_state_locked()
            return {"ok": True, "reviewer": reviewer_id, "charCheck": check, "summary": summaries[reviewer_id]}

    def rebuttal_link_revision(
        self,
        point_id: str,
        revision_ids: list[str],
        *,
        mode: str = "set",
    ) -> dict[str, Any]:
        """Link one or more Revision Studio paragraph IDs to a Rebuttal comment point."""
        with self._lock:
            valid_rev_ids = {it["id"] for it in self.manuscript.get("items", [])}
            unknown = [rid for rid in revision_ids if rid not in valid_rev_ids]
            if unknown:
                raise ValueError(f"未知的论文修订段落 ID: {', '.join(unknown)}")
            proj = json.loads(json.dumps(self.reb_source["project"]))
            pt = next((p for p in proj["points"] if p["id"] == point_id), None)
            if not pt:
                raise ValueError(f"未找到审稿意见 ID: {point_id}")
            cur = list(pt.get("linkedRevisions") or [])
            if mode == "add":
                for rid in revision_ids:
                    if rid not in cur:
                        cur.append(rid)
            elif mode == "remove":
                cur = [rid for rid in cur if rid not in revision_ids]
            else:
                cur = list(dict.fromkeys(revision_ids))
            pt["linkedRevisions"] = cur
            res = self.save_rebuttal_project(proj, self.reb_state)
            res["pointId"] = point_id
            res["linkedRevisions"] = cur
            return res

    def export_offline_rebuttal_html(self) -> str:
        with self._lock:
            return build_offline_rebuttal_html(self.reb_source, self.reb_state)

    # ------------------------------------------------------------------
    # Rebuttal Local Codex Consolidation Jobs
    # ------------------------------------------------------------------
    def _recover_jobs(self) -> None:
        for jp in self.jobs_dir.glob("*/job.json"):
            try:
                job = json.loads(jp.read_text(encoding="utf-8"))
                if not JOB_ID_RE.fullmatch(jp.parent.name) or job.get("id") != jp.parent.name:
                    continue
                if job.get("status") == "running":
                    job.update(status="failed", message="服务重启中断了整理，请重新点击；已有稿件已保留。", finishedAt=utc_now())
                    atomic_write_json(jp, job)
                self._jobs[job["id"]] = job
            except Exception:
                continue

    def _update_job(self, job_id: str, **changes: Any) -> None:
        with self._lock:
            self._jobs[job_id].update(changes)
            atomic_write_json(self.jobs_dir / job_id / "job.json", self._jobs[job_id])

    def start_codex_job(self, body: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        with self._lock:
            if body.get("sourceSha256") != self.reb_source["source_sha256"]:
                raise ValueError("source_mismatch")
            job_id = str(body.get("jobId") or uuid.uuid4().hex)
            who = str(body.get("reviewer") or "")
            limit = self.reb_source["project"]["characterLimit"]
            if not JOB_ID_RE.fullmatch(job_id) or who not in {r["id"] for r in self.reb_source["reviewers"]}:
                raise ValueError("invalid_job")
            sig = str(body.get("sourceSignature") or "")[:120]
            materials = body.get("materials")
            expected = {p["id"]: p for p in self.reb_source["points"] if p["reviewer"] == who}
            if not isinstance(materials, list) or not materials:
                raise ValueError("empty_materials")
            cleaned = []
            for item in materials:
                if not isinstance(item, dict) or item.get("id") not in expected:
                    raise ValueError("invalid_material")
                p = expected[item["id"]]
                cleaned.append({
                    "id": p["id"],
                    "title": p["title"],
                    "section": p["section"],
                    "comment_en": p["original_en"],
                    "comment_zh": p["original_zh"],
                    "chinese_full": str(item.get("chinese_full") or ""),
                    "revision": str(item.get("revision") or ""),
                })
            if not any(m["chinese_full"].strip() for m in cleaned):
                raise ValueError("请先填写这位审稿人的中文最终版，再调用 Codex 整理。")

            payload = {"reviewer": who, "limit": limit, "materials": cleaned}
            digest = hashlib.sha256(json.dumps(payload, ensure_ascii=False).encode("utf-8")).hexdigest()
            if job_id in self._jobs:
                return 202, {"id": job_id, "status": self._jobs[job_id]["status"]}
            if any(j.get("status") == "running" and j.get("reviewer") == who for j in self._jobs.values()):
                return 409, {"message": "这位审稿人已有整理任务进行中，请等待完成。"}
            if not codex_available():
                return 503, {"message": "未找到本机 Codex CLI，请先安装配置，或通过 MCP 连接任意 AI 助手整理。"}

            active_skills = self.skills.get_active_skills(include_body=True)
            job_dir = self.jobs_dir / job_id
            job_dir.mkdir(parents=True, exist_ok=True)
            job = {
                "id": job_id,
                "reviewer": who,
                "status": "running",
                "message": "已排队，正在连接本机 Codex（已注入当前 Skills）…",
                "startedAt": utc_now(),
                "sourceSignature": sig,
                "requestDigest": digest,
            }
            atomic_write_json(job_dir / "job.json", job)
            self._jobs[job_id] = job

        def _worker() -> None:
            try:
                with self._codex_gate:
                    result = generate_reply(
                        payload,
                        job_dir,
                        active_skills=active_skills,
                        progress_callback=lambda msg: self._update_job(job_id, message=msg),
                    )
                    self._update_job(job_id, status="succeeded", message="整理完成。", result=result, finishedAt=utc_now())
            except AIError as exc:
                self._update_job(job_id, status="failed", message=str(exc), finishedAt=utc_now())
            except Exception:
                self._update_job(job_id, status="failed", message="本机整理未完成，请重试；已有稿件已保留。", finishedAt=utc_now())

        threading.Thread(target=_worker, daemon=True).start()
        return 202, {"id": job_id, "status": "running"}

    def get_codex_job(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return None
            return {k: v for k, v in job.items() if k != "requestDigest"}

    # ------------------------------------------------------------------
    # Usage Issues Log (In-Use Feedback Loop -> usage_issues.json & .md)
    # ------------------------------------------------------------------
    def _load_issues(self) -> list[dict[str, Any]]:
        if self.issues_json_path.is_file():
            try:
                data = json.loads(self.issues_json_path.read_text(encoding="utf-8"))
                if isinstance(data, list):
                    return data
            except Exception:
                pass
        return []

    def _sync_issues_files_locked(self) -> None:
        atomic_write_json(self.issues_json_path, self.issues)
        lines = [
            "# Paper Workbench — Usage Issues & Workflow Friction Log",
            "",
            f"_Last updated: {utc_now()} · Total logged: {len(self.issues)}_",
            "",
            "| ID | Status | Severity | Mode | Title | Context | Logged At |",
            "| --- | --- | --- | --- | --- | --- | --- |",
        ]
        for iss in self.issues:
            title_cell = str(iss.get("title", "")).replace("|", "\\|")
            ctx_cell = str(iss.get("context", "")).replace("|", "\\|")
            lines.append(
                f"| `{iss['id']}` | {iss.get('status', 'open')} | {iss.get('severity', 'medium')} | "
                f"{iss.get('mode', 'revision')} | {title_cell} | {ctx_cell} | {iss.get('createdAt', '')} |"
            )
        lines.append("")
        for iss in self.issues:
            lines.extend([
                f"## [{iss['id']}] {iss.get('title', '')}",
                f"- **Mode**: `{iss.get('mode', 'revision')}` · **Severity**: `{iss.get('severity', 'medium')}` · **Status**: `{iss.get('status', 'open')}`",
                f"- **Context**: {iss.get('context') or 'N/A'}",
                f"- **Logged**: {iss.get('createdAt', '')}",
                "",
                iss.get("notes", "").strip() or "_(No additional notes)_",
                "",
            ])
        self.issues_md_path.write_text("\n".join(lines), encoding="utf-8")

    def list_issues(self, *, status: str | None = None) -> list[dict[str, Any]]:
        with self._lock:
            if status and status != "all":
                return [i for i in self.issues if i.get("status") == status]
            return list(self.issues)

    def log_issue(
        self,
        *,
        title: str,
        mode: str = "revision",
        severity: str = "medium",
        notes: str = "",
        context: str = "",
    ) -> dict[str, Any]:
        clean_title = title.strip()
        if not clean_title:
            raise ValueError("问题标题不能为空。")
        valid_modes = {"revision", "rebuttal", "latex", "skills", "mcp", "ui"}
        valid_sev = {"low", "medium", "high", "blocker"}
        with self._lock:
            issue = {
                "id": f"ISS-{len(self.issues) + 1:03d}",
                "title": clean_title[:200],
                "mode": mode if mode in valid_modes else "revision",
                "severity": severity if severity in valid_sev else "medium",
                "notes": notes.strip()[:10000],
                "context": context.strip()[:240],
                "status": "open",
                "createdAt": utc_now(),
                "localTime": local_stamp(),
            }
            self.issues.insert(0, issue)
            self._sync_issues_files_locked()
            return issue

    def update_issue_status(self, issue_id: str, status: str) -> dict[str, Any]:
        if status not in ("open", "resolved"):
            raise ValueError("状态仅支持 open 或 resolved。")
        with self._lock:
            for iss in self.issues:
                if iss["id"] == issue_id:
                    iss["status"] = status
                    iss["updatedAt"] = utc_now()
                    self._sync_issues_files_locked()
                    return iss
            raise ValueError(f"未找到问题记录: {issue_id}")

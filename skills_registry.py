"""Built-in Skill Discovery, Custom Skill Management, and Prompt Composer.

Zero third-party dependencies (Python 3.10+ stdlib only).
Auto-discovers standard SKILL.md files from configurable roots:
  1. WORKBENCH_SKILLS_DIRS (optional env var, os.pathsep or comma separated)
  2. Bundled open-source core skills (<repo>/skills)
  3. User custom skills (<data_dir>/custom_skills, gitignored)
  4. Sibling academic skill repositories (../dialectical-paper-writing/skills, ../academic-visual-craft/skills)
  5. Standard local agent skill folders (~/.agents/skills, ~/.claude/skills)
"""
from __future__ import annotations

import os
import re
import shutil
import threading
from pathlib import Path
from typing import Any, Callable

SAFE_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,60}$")


def parse_skill_markdown(text: str, fallback_name: str) -> dict[str, Any]:
    """Parse YAML-style frontmatter + Markdown body from a SKILL.md without external YAML libs."""
    norm = text.replace("\r\n", "\n")
    meta: dict[str, Any] = {
        "name": fallback_name,
        "description": "",
        "scope": "both",
        "tags": [],
    }
    body = norm

    if norm.startswith("---\n"):
        end_idx = norm.find("\n---", 4)
        if end_idx != -1:
            fm_lines = norm[4:end_idx].splitlines()
            body = norm[end_idx + 4:].lstrip("\n")
            cur_list_key: str | None = None
            for raw_ln in fm_lines:
                ln = raw_ln.strip()
                if not ln or ln.startswith("#"):
                    continue
                if cur_list_key and ln.startswith("- "):
                    meta[cur_list_key].append(ln[2:].strip().strip('"').strip("'"))
                    continue
                cur_list_key = None
                if ":" not in ln:
                    continue
                key, val = ln.split(":", 1)
                key = key.strip().lower()
                val = val.strip().strip('"').strip("'")
                if key == "tags":
                    if val.startswith("[") and val.endswith("]"):
                        meta["tags"] = [x.strip().strip('"').strip("'") for x in val[1:-1].split(",") if x.strip()]
                    elif val:
                        meta["tags"] = [x.strip() for x in val.split(",") if x.strip()]
                    else:
                        meta["tags"] = []
                        cur_list_key = "tags"
                elif key in ("name", "description", "scope"):
                    meta[key] = val

    def _trim_preview(text: str, limit: int = 180) -> str:
        text = text.strip()
        if len(text) <= limit:
            return text
        cut = text[:limit].rstrip()
        if " " in cut and cut.rfind(" ") > limit * 0.6:
            cut = cut[: cut.rfind(" ")].rstrip(" ,;:-")
        return cut + "…"

    # Extract concise key rules/headings preview for the UI popover
    rules: list[str] = []
    for raw_ln in body.splitlines():
        s = raw_ln.strip()
        if re.match(r"^(?:\d+\.\s+|[-*]\s+)\*\*.+\*\*", s):
            clean = re.sub(r"\*\*", "", re.sub(r"^(?:\d+\.\s+|[-*]\s+)", "", s))
            rules.append(_trim_preview(clean, 180))
        elif s.startswith("## "):
            rules.append(_trim_preview(s[3:].strip(), 120))
        if len(rules) >= 6:
            break

    if not meta["description"]:
        for raw_ln in body.splitlines():
            s = raw_ln.strip()
            if s and not s.startswith("#"):
                meta["description"] = _trim_preview(s, 260)
                break

    return {
        "name": str(meta["name"] or fallback_name).strip(),
        "description": str(meta["description"] or "").strip(),
        "scope": str(meta.get("scope") or "both").strip().lower(),
        "tags": list(meta.get("tags") or []),
        "rulesPreview": rules,
        "body": body.strip(),
        "raw": norm,
    }


def build_skill_markdown(
    name: str,
    description: str,
    content: str,
    *,
    scope: str = "both",
    tags: list[str] | None = None,
) -> str:
    clean_tags = [t.strip() for t in (tags or []) if t.strip()]
    lines = [
        "---",
        f"name: {name}",
        f"description: {description.replace(chr(10), ' ').strip()}",
        f"scope: {scope or 'both'}",
    ]
    if clean_tags:
        lines.append("tags:")
        for t in clean_tags:
            lines.append(f"  - {t}")
    lines.append("---")
    lines.append("")
    lines.append(content.strip())
    lines.append("")
    return "\n".join(lines)


class SkillsRegistry:
    """Discovers SKILL.md files, manages custom skills, and composes skill-injected prompts."""

    def __init__(
        self,
        *,
        repo_root: Path,
        data_dir: Path,
        extra_dirs: list[Path] | None = None,
        initial_active: list[str] | None = None,
        on_active_change: Callable[[list[str]], None] | None = None,
        include_user_home: bool = True,
    ) -> None:
        self._lock = threading.RLock()
        self.repo_root = repo_root
        self.data_dir = data_dir
        self.custom_dir = data_dir / "custom_skills"
        self.bundled_dir = repo_root / "skills"
        self.extra_dirs = list(extra_dirs or [])
        self.include_user_home = include_user_home
        self._on_active_change = on_active_change
        self._skills: dict[str, dict[str, Any]] = {}
        self._active: list[str] = []
        self.refresh()

        if initial_active is not None:
            self._active: list[str] = [s for s in initial_active if s in self._skills]
        else:
            # Enable bundled academic skills by default on fresh workspace
            self._active = [
                name
                for name, sk in self._skills.items()
                if sk.get("source") == "bundled"
            ]

    def _candidate_roots(self) -> list[tuple[str, Path]]:
        roots: list[tuple[str, Path]] = [
            ("bundled", self.bundled_dir),
            ("custom", self.custom_dir),
        ]
        env_raw = os.environ.get("WORKBENCH_SKILLS_DIRS", "").strip()
        if env_raw:
            sep = os.pathsep if os.pathsep in env_raw else ","
            for part in env_raw.split(sep):
                p = part.strip()
                if p:
                    roots.append(("configured", Path(p).expanduser()))
        for d in self.extra_dirs:
            roots.append(("configured", d))

        # Sibling repos & local agent skill dirs (resolved dynamically, zero hardcoded user paths)
        siblings = [
            self.repo_root.parent / "dialectical-paper-writing" / "skills",
            self.repo_root.parent / "academic-visual-craft" / "skills",
            self.repo_root / "custom_skills",
        ]
        for s in siblings:
            roots.append(("discovered", s))

        if self.include_user_home:
            home = Path.home()
            roots.extend([
                ("discovered", home / ".agents" / "skills"),
                ("discovered", home / ".claude" / "skills"),
            ])
        return roots

    def refresh(self) -> list[dict[str, Any]]:
        with self._lock:
            found: dict[str, dict[str, Any]] = {}
            seen_dirs: set[Path] = set()
            for source_kind, root in self._candidate_roots():
                try:
                    resolved = root.resolve()
                except Exception:
                    continue
                if resolved in seen_dirs or not resolved.is_dir():
                    continue
                seen_dirs.add(resolved)
                # Direct SKILL.md or one-level child <skill>/SKILL.md
                skill_files: list[Path] = []
                if (resolved / "SKILL.md").is_file():
                    skill_files.append(resolved / "SKILL.md")
                for child in sorted(resolved.iterdir()):
                    if child.is_dir() and (child / "SKILL.md").is_file():
                        skill_files.append(child / "SKILL.md")

                for sf in skill_files:
                    try:
                        raw = sf.read_text(encoding="utf-8", errors="replace")
                        parsed = parse_skill_markdown(raw, sf.parent.name)
                        name = parsed["name"]
                        # Custom overrides bundled/discovered if same name
                        if name in found and source_kind != "custom":
                            continue
                        found[name] = {
                            "name": name,
                            "description": parsed["description"],
                            "scope": parsed["scope"],
                            "tags": parsed["tags"],
                            "rulesPreview": parsed["rulesPreview"],
                            "body": parsed["body"],
                            "source": source_kind,
                            "editable": source_kind == "custom",
                            "charCount": len(parsed["body"]),
                            "fileName": sf.name,
                            "_path": str(sf),
                        }
                    except Exception:
                        continue
            self._skills = found
            return self.list_skills(include_body=False)

    def _public_entry(self, sk: dict[str, Any], include_body: bool = False) -> dict[str, Any]:
        out = {
            "name": sk["name"],
            "description": sk["description"],
            "scope": sk["scope"],
            "tags": sk["tags"],
            "rulesPreview": sk["rulesPreview"],
            "source": sk["source"],
            "editable": sk["editable"],
            "charCount": sk["charCount"],
            "active": sk["name"] in self._active,
        }
        if include_body:
            out["body"] = sk["body"]
        return out

    def list_skills(self, include_body: bool = False) -> list[dict[str, Any]]:
        with self._lock:
            order = {"custom": 0, "bundled": 1, "configured": 2, "discovered": 3}
            items = sorted(
                self._skills.values(),
                key=lambda s: (0 if s["name"] in self._active else 1, order.get(s["source"], 9), s["name"].lower()),
            )
            return [self._public_entry(s, include_body=include_body) for s in items]

    def get_skill(self, name: str, include_body: bool = True) -> dict[str, Any] | None:
        with self._lock:
            sk = self._skills.get(name)
            return self._public_entry(sk, include_body=include_body) if sk else None

    def get_active_names(self) -> list[str]:
        with self._lock:
            return [n for n in self._active if n in self._skills]

    def get_active_skills(self, include_body: bool = True) -> list[dict[str, Any]]:
        with self._lock:
            return [
                self._public_entry(self._skills[n], include_body=include_body)
                for n in self._active
                if n in self._skills
            ]

    def set_active_skills(self, names: list[str]) -> list[str]:
        with self._lock:
            self.refresh()
            valid: list[str] = []
            for n in names:
                if n in self._skills and n not in valid:
                    valid.append(n)
            self._active = valid
            if self._on_active_change:
                self._on_active_change(list(self._active))
            return list(self._active)

    def save_custom_skill(
        self,
        name: str,
        description: str,
        content: str,
        *,
        scope: str = "both",
        tags: list[str] | None = None,
        activate: bool = True,
    ) -> dict[str, Any]:
        slug = re.sub(r"[^a-z0-9_-]+", "-", name.strip().lower()).strip("-")
        if not slug or not SAFE_SLUG_RE.fullmatch(slug):
            raise ValueError("Skill 名称只能包含字母、数字、短横线或下划线（例如 my-writing-taste）。")
        if not content.strip():
            raise ValueError("Skill 规则正文不能为空。")
        if len(content) > 200_000:
            raise ValueError("Skill 内容过长（上限 200KB）。")

        with self._lock:
            dest_dir = self.custom_dir / slug
            dest_dir.mkdir(parents=True, exist_ok=True)
            if content.lstrip().startswith("---\n"):
                md_text = content
            else:
                md_text = build_skill_markdown(
                    slug,
                    description or f"Custom skill: {slug}",
                    content,
                    scope=scope,
                    tags=tags,
                )
            (dest_dir / "SKILL.md").write_text(md_text, encoding="utf-8")
            self.refresh()
            if activate and slug not in self._active:
                self._active.append(slug)
                if self._on_active_change:
                    self._on_active_change(list(self._active))
            sk = self.get_skill(slug, include_body=True)
            assert sk is not None
            return sk

    def delete_custom_skill(self, name: str) -> bool:
        with self._lock:
            sk = self._skills.get(name)
            if not sk or not sk.get("editable"):
                raise ValueError(f"只能删除自定义 Skill：{name}")
            target = (self.custom_dir / name).resolve()
            root = self.custom_dir.resolve()
            if root in target.parents and target.is_dir():
                shutil.rmtree(target)
            self._active = [n for n in self._active if n != name]
            if self._on_active_change:
                self._on_active_change(list(self._active))
            self.refresh()
            return True

    def compose_prompt(
        self,
        *,
        task_type: str = "revision",
        context: dict[str, Any] | None = None,
        skill_names: list[str] | None = None,
        extra_instruction: str = "",
        max_skill_chars: int = 3500,
    ) -> dict[str, Any]:
        """Compose a structured, skill-guided prompt for Revision, Rebuttal, or MCP agents."""
        with self._lock:
            chosen_names = skill_names if skill_names is not None else self.get_active_names()
            skills = [self._skills[n] for n in chosen_names if n in self._skills]

        ctx = context or {}
        parts: list[str] = []

        if skills:
            parts.append("## Active Skills & Writing Rules")
            for sk in skills:
                body = sk["body"]
                if len(body) > max_skill_chars:
                    body = body[:max_skill_chars].rstrip() + "\n...(truncated)"
                parts.append(f"### Skill: {sk['name']}\n{sk['description']}\n\n{body}")

        if task_type == "revision":
            parts.append("## Revision Task Context")
            if ctx.get("paperTitle"):
                parts.append(f"- Paper: {ctx['paperTitle']}")
            if ctx.get("targetVenue"):
                parts.append(f"- Target Venue: {ctx['targetVenue']}")
            if ctx.get("code") or ctx.get("title"):
                parts.append(f"- Paragraph: {ctx.get('code', '')} · {ctx.get('title', '')} (ID: {ctx.get('id', '')})")
            if ctx.get("orig_zh"):
                parts.append(f"\n### Original Chinese\n{ctx['orig_zh']}")
            if ctx.get("rev_zh"):
                parts.append(f"\n### Current Edited Chinese\n{ctx['rev_zh']}")
            if ctx.get("orig_en"):
                parts.append(f"\n### Original English LaTeX\n```latex\n{ctx['orig_en']}\n```")
            if ctx.get("rev_en"):
                parts.append(f"\n### Current English LaTeX\n```latex\n{ctx['rev_en']}\n```")
            if ctx.get("ownerNote"):
                parts.append(f"\n### Author Review Note\n{ctx['ownerNote']}")
            parts.append(
                "\n## Requested Output\n"
                "Apply the active skills strictly without fabricating evidence or modifying citation keys. "
                "Provide aligned revised Chinese and publication-ready English LaTeX for this paragraph."
            )
        elif task_type == "local_finetune":
            parts.append("## Stage 2 · Local Fine-Tuning Task (Locked Baseline)")
            if ctx.get("paperTitle"):
                parts.append(f"- Paper: {ctx['paperTitle']}")
            if ctx.get("targetVenue"):
                parts.append(f"- Target Venue: {ctx['targetVenue']}")
            if ctx.get("code") or ctx.get("title"):
                parts.append(f"- Paragraph: {ctx.get('code', '')} · {ctx.get('title', '')} (ID: {ctx.get('id', '')})")
            reqs = ctx.get("localRequests") or []
            if reqs:
                parts.append("\n### Targeted Local Adjustment Requests")
                for r in reqs:
                    parts.append(f"- **[{r.get('id', '')}] ({r.get('lang', 'zh').upper()})** Instruction: {r.get('instruction', '')}")
                    if r.get("selectedText"):
                        parts.append(f"  - Exact Target Span: `{r['selectedText']}`")
            if ctx.get("rev_zh"):
                parts.append(f"\n### Locked Chinese Paragraph\n{ctx['rev_zh']}")
            if ctx.get("rev_en"):
                parts.append(f"\n### Locked English LaTeX\n```latex\n{ctx['rev_en']}\n```")
            parts.append(
                "\n## Strict Local-Scope Constraint\n"
                "Do NOT rewrite surrounding sentences or alter overall structure. Modify ONLY the targeted local span(s) "
                "to fulfill the instruction(s) above, keeping all other wording, numbers, and citation keys verbatim. "
                "If editing via Paper Workbench MCP, update the paragraph via `revision_propose_edit` and call `revision_resolve_local_request`."
            )
        elif task_type == "translation":
            parts.append("## Stage 3 · Final Chinese → English LaTeX Translation & Alignment Task")
            if ctx.get("paperTitle"):
                parts.append(f"- Paper: {ctx['paperTitle']}")
            if ctx.get("targetVenue"):
                parts.append(f"- Target Venue: {ctx['targetVenue']}")
            if ctx.get("code") or ctx.get("title"):
                lock_tag = " [CHINESE LOCKED · AUTHORITATIVE]" if ctx.get("zhLocked") else ""
                parts.append(f"- Paragraph: {ctx.get('code', '')} · {ctx.get('title', '')} (ID: {ctx.get('id', '')}){lock_tag}")
            if ctx.get("rev_zh"):
                parts.append(f"\n### Authoritative Finalized Chinese Content (Do NOT modify Chinese)\n{ctx['rev_zh']}")
            if ctx.get("orig_en"):
                parts.append(f"\n### Prior English LaTeX (Preserve All \\cite, \\ref, \\label, Figure/Table & Math Anchors)\n```latex\n{ctx['orig_en']}\n```")
            if ctx.get("rev_en") and ctx.get("rev_en") != ctx.get("orig_en"):
                parts.append(f"\n### Current English Draft\n```latex\n{ctx['rev_en']}\n```")
            integ = ctx.get("integrity") or {}
            warns: list[str] = []
            if integ.get("missingCitations"):
                warns.append(f"Missing citations: {', '.join(integ['missingCitations'])}")
            if integ.get("missingLabels"):
                warns.append(f"Missing labels: {', '.join(integ['missingLabels'])}")
            if integ.get("missingRefs"):
                warns.append(f"Missing refs: {', '.join(integ['missingRefs'])}")
            if integ.get("missingInputs"):
                warns.append(f"Missing \\input files: {', '.join(integ['missingInputs'])}")
            if warns:
                parts.append("\n### Structural Integrity Alerts to Fix\n" + "\n".join(f"- {w}" for w in warns))
            parts.append(
                "\n## Requested Output\n"
                "1. Faithfully translate the finalized Chinese content sentence-by-sentence into restrained, top-venue English LaTeX obeying all Active Skills.\n"
                "2. Preserve EVERY numeric result, experimental condition, LaTeX command, math symbol, \\cite{}, \\label{}, \\ref{}, \\begin{figure}/\\begin{table}, and \\input{} block.\n"
                "3. Do NOT alter the locked Chinese text. If connected via Paper Workbench MCP, write ONLY `rev_en` via `revision_propose_edit(item_id=..., rev_en=..., mark_en_synced=true)`."
            )
        elif task_type == "rebuttal":
            parts.append("## Rebuttal Task Context")
            if ctx.get("reviewer"):
                parts.append(f"- Reviewer: {ctx['reviewer']}")
            if ctx.get("characterLimit"):
                parts.append(f"- Strict English Character Limit: <= {ctx['characterLimit']} Unicode characters (spaces, punctuation, newlines included)")
            comments = ctx.get("comments") or []
            if comments:
                parts.append("\n### Reviewer Comments")
                for c in comments:
                    parts.append(f"- [{c.get('id', '')}] {c.get('title', '')}")
                    if c.get("original_en"):
                        parts.append(f"  EN: {c['original_en']}")
                    if c.get("original_zh"):
                        parts.append(f"  ZH: {c['original_zh']}")
            if ctx.get("final_zh"):
                parts.append(f"\n### Author Final Chinese Draft (Source of Truth)\n{ctx['final_zh']}")
            if ctx.get("workspace"):
                parts.append(f"\n### Author Scratchpad / Evidence Notes\n{ctx['workspace']}")
            parts.append(
                "\n## Requested Output\n"
                "Draft a disciplined, evidence-bounded English rebuttal within the character limit along with a faithful Chinese alignment."
            )
        else:
            if ctx:
                parts.append("## Context\n" + "\n".join(f"- {k}: {v}" for k, v in ctx.items() if v))

        if extra_instruction.strip():
            parts.append(f"\n## Additional Instruction\n{extra_instruction.strip()}")

        prompt = "\n\n".join(parts).strip()
        return {
            "prompt": prompt,
            "activeSkills": [sk["name"] for sk in skills],
            "charCount": len(prompt),
        }

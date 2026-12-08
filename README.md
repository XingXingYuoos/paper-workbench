<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/hero-banner-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/hero-banner-light.svg">
    <img src="assets/hero-banner-light.svg" alt="Paper Workbench — Unified Academic Manuscript Revision &amp; Peer-Review Rebuttal Studio" width="100%">
  </picture>
</p>

<p align="center">
  <em>Unified academic manuscript revision &amp; peer-review rebuttal studio — zero third-party Python dependencies, native TexLite / Overleaf / Local TeX sync, built-in Skills Selector, and a 29-tool standard MCP server.</em>
</p>

<p align="center">
  <strong>English</strong> &nbsp;/&nbsp; <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Python-3.10%2B%20(Zero%20Deps)-3A3A3C?style=flat&labelColor=1D1D1F" alt="Python 3.10+ Zero Deps">
  <img src="https://img.shields.io/badge/MCP-29%20Tools%20%7C%20HTTP%20%2B%20Stdio-0071E3?style=flat&labelColor=1D1D1F" alt="MCP 29 Tools">
  <img src="https://img.shields.io/badge/LaTeX-TexLite%20%7C%20Overleaf%20%7C%20Local-3A3A3C?style=flat&labelColor=1D1D1F" alt="LaTeX Backends">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-3A3A3C?style=flat&labelColor=1D1D1F" alt="MIT License"></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/divider-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/divider-light.svg">
    <img src="assets/divider-light.svg" width="100%" alt="">
  </picture>
</p>

## Live Studio Preview

Rendered directly from the built-in synthetic demo workspace (`python server.py --port 18092`) with self-hosted SIL OFL-1.1 typography and the **Apple × Linear Optical Lacquer** UI:

<table>
  <tr>
    <td align="center" width="50%">
      <img src="assets/showcase-revision.png" alt="Paper Workbench Revision Studio — Bilingual Diff and Review Linkages" width="100%">
      <br/>
      <strong>01 · Revision Studio</strong><br/>
      <sub>Bilingual EN/ZH word- &amp; char-level diff, IME-safe Chinese editing, LaTeX sync queue &amp; reviewer anchors</sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/showcase-rebuttal.png" alt="Paper Workbench Rebuttal Studio — Weakness Cards and Final Draft Editor" width="100%">
      <br/>
      <strong>02 · Rebuttal Studio</strong><br/>
      <sub>Multi-reviewer workspace, amber Weakness cards, Final vs. Scratchpad drafts &amp; strict Unicode char budget</sub>
    </td>
  </tr>
</table>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/divider-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/divider-light.svg">
    <img src="assets/divider-light.svg" width="100%" alt="">
  </picture>
</p>

## Why Paper Workbench?

Academic revision and peer-review rebuttal are tightly coupled—every response to a reviewer depends on exact manuscript edits, and every manuscript edit should stay disciplined and verifiable in LaTeX. **Paper Workbench** merges both workflows into one clean, local-first, **Apple × Linear Optical Lacquer** studio that works seamlessly with human authors and MCP-connected AI coding/writing agents.

## Key Capabilities

1. **Dual-Mode Web Studio (`Revision` ↔ `Rebuttal`)**
   - **Revision Studio**: Bilingual EN/ZH word- & character-level diff (original highlighted red `#D70015`, revisions bold `#1D1D1F`; stacked / inline / split layouts; strikethrough, tint, and `\cite{}` clean-read folding), IME-safe direct Chinese editing, automatic **ZH → EN LaTeX sync queue**, approval workflow (`unchanged / pending / approved / needs_work / pushed`), and review notes.
   - **Rebuttal Studio**: Multi-reviewer management, orange-accented Weakness cards, drag-selectable comments with 1-click copy (EN / ZH / Bilingual / All), per-reviewer **Final (`最终版`)** + **Scratchpad (`工作区`)** editors, strict **Unicode character budget checker** (counting spaces, punctuation, and line breaks; blocks copy/export when over limit without truncating), optional local Codex CLI consolidation with automatic compression retry, 20-version history & stale detection, JSON material import/export, and **standalone offline single-file HTML export**.
   - **Rebuttal ↔ Revision Bridge**: Link any reviewer comment to one or more Revision Studio paragraph IDs (`intro-p1`, `method-p1`), displaying live sync/push status badges and 1-click bidirectional jump between both modes.

2. **Pluggable LaTeX Backends (`backends/`) — Native TexLite First**
   - **TexLite (First-Class)**: Direct stdlib REST integration (`TEXLITE_URL` / `.texlite.env` / automatic fallback to `~/.config/texlite-bridge/config.json`). List & switch projects from UI/MCP, read live files, atomic `PUT /api/projects/:id/file` (instant Yjs browser refresh), remote `latexmk` compile, in-app PDF preview, and inline browser comment viewing & replying.
   - **Overleaf MCP**: Pre-push Overleaf version snapshots (`create_version`), direct replace or Track Changes mode, cloud compile, and cached PDF preview.
   - **Local `.tex` Folder (100% Offline)**: Direct local file read/write with unique-anchor safety checks, timestamped pre-push backup snapshots, optional local `latexmk`/`pdflatex` compile, and offline comments.
   - All credentials remain strictly server-side and are never sent to the browser.

3. **Built-in Skills Selector (`skills_registry.py`)**
   - Auto-discovers standard `SKILL.md` skills from bundled `./skills`, `./data/custom_skills` (gitignored), `WORKBENCH_SKILLS_DIRS`, sibling academic skill repos, `~/.agents/skills`, and `~/.claude/skills`.
   - Active skills selected in the UI persist in `data/workbench_config.json` and automatically drive:
     - MCP tools (`skills_get_active`, `skills_compose_prompt`) so every connected AI agent inherits your exact selected writing/rebuttal rules;
     - Local Codex rebuttal consolidation;
     - 1-click **"Copy Paragraph/Response + Active Skills Prompt"** buttons.

4. **Standard MCP JSON-RPC 2.0 Server (`2025-03-26` / `2024-11-05`)**
   - **Streamable HTTP** endpoint mounted directly at `POST /mcp` on `server.py`.
   - **Standalone stdio** entrypoint `mcp_stdio.py` supporting direct `--data-dir` mode or `--url http://127.0.0.1:18092/mcp` live proxy mode.
   - Exposes **29 typed tools** and **5 live resources** with zero `pip install`.

5. **Merge-Friendly Data Separation & In-Use Issue Log**
   - All per-paper mutable data, secrets, snapshots, and custom skills live inside `--data-dir` (default `./data/`, gitignored), keeping upstream platform updates conflict-free.
   - Built-in **Usage Issue Log** (`问题` button in topbar & `issues_log` MCP tool) captures UI/workflow friction in 5 seconds into `<data_dir>/usage_issues.md` + JSON.

---

## Quick Start (Zero Dependencies — Python 3.10+)

```bash
git clone https://github.com/XingXingYuoos/paper-workbench.git
cd paper-workbench

# Linux / macOS
./start.sh

# Windows (PowerShell / cmd)
python -u server.py --host 127.0.0.1 --port 18092
```

Open `http://127.0.0.1:18092` in your browser. On first run, Paper Workbench seeds `data/` with a clean synthetic demo manuscript + linked demo rebuttal so you can test every feature immediately.

---

## Connecting LaTeX Backends

Copy `.env.example` to `.env` (or `.texlite.env` / `.overleaf.env` — all gitignored):

### Option 1: TexLite (Recommended)

Either configure `~/.config/texlite-bridge/config.json` (auto-detected) or set in `.texlite.env`:

```env
WORKBENCH_BACKEND=texlite
TEXLITE_URL=http://your-texlite-server:3000
TEXLITE_USERNAME=your_username
TEXLITE_PASSWORD=your_password
TEXLITE_PROJECT=MyPaper
```

### Option 2: Overleaf MCP

```env
WORKBENCH_BACKEND=overleaf
OVERLEAF_MCP_URL=https://your-overleaf.example.com/project/<project_id>/mcp
OVERLEAF_TOKEN=<your_mcp_bearer_token>
```

### Option 3: Local `.tex` Folder (100% Offline)

```env
WORKBENCH_BACKEND=local
LOCAL_TEX_DIR=/path/to/my-paper
LOCAL_TEX_FILE=main.tex
```

You can also switch backends and TexLite projects at runtime from the topbar pill.

---

## Importing Your Paper (`import_tex.py`)

```bash
# From TexLite
python3 import_tex.py --from-texlite --project "MyPaper" --tex-file main.tex --brand "MyPaper" --venue "NeurIPS 2026"

# From Overleaf MCP
python3 import_tex.py --from-overleaf --tex-file main.tex --brand "MyPaper" --venue "IEEE TPAMI"

# From a local .tex file
python3 import_tex.py /path/to/main.tex --brand "MyPaper" --venue "ICLR 2027"
```

---

## Connecting AI Agents via MCP

Click the **`MCP`** button in the topbar at any time for live URLs and 1-click copyable JSON snippets.

### Streamable HTTP (Antigravity / Cursor / Claude Code)

```json
{
  "mcpServers": {
    "paper-workbench": {
      "url": "http://127.0.0.1:18092/mcp"
    }
  }
}
```

### Stdio Proxy (shares live state with open browser UI)

```json
{
  "mcpServers": {
    "paper-workbench": {
      "command": "python",
      "args": ["mcp_stdio.py", "--url", "http://127.0.0.1:18092/mcp"]
    }
  }
}
```

### Direct Stdio (headless, no HTTP server required)

```json
{
  "mcpServers": {
    "paper-workbench": {
      "command": "python",
      "args": ["mcp_stdio.py", "--data-dir", "./data"]
    }
  }
}
```

### Exposed MCP Tools (29)

| Category | Tools |
| --- | --- |
| **Skills (5)** | `skills_list`, `skills_get_active`, `skills_set_active`, `skills_read`, `skills_compose_prompt` |
| **Revision Studio (8)** | `revision_list_items`, `revision_get_item`, `revision_propose_edit`, `revision_set_status`, `revision_add_note`, `revision_list_zh_sync_queue`, `revision_sync_from_latex`, `revision_push_to_latex` |
| **Rebuttal Studio (7)** | `rebuttal_list_reviewers`, `rebuttal_get_reviewer`, `rebuttal_upsert_comment`, `rebuttal_update_draft`, `rebuttal_save_consolidated`, `rebuttal_check_char_limit`, `rebuttal_link_revision` |
| **LaTeX / TexLite (7)** | `latex_status`, `latex_list_projects`, `latex_read_file`, `latex_patch_file`, `latex_compile`, `latex_list_comments`, `latex_reply_comment` |
| **Usage Issues (2)** | `issues_list`, `issues_log` |

---

## Testing

```bash
python3 -m unittest discover -s tests -v
```

---

## Repository Layout

```text
paper-workbench/
├── server.py               # Unified HTTP server + /mcp Streamable HTTP endpoint
├── mcp_server.py           # Pure-stdlib MCP JSON-RPC 2.0 protocol & 29 tools
├── mcp_stdio.py            # Standalone MCP stdio server (direct or HTTP proxy)
├── workbench_store.py      # Atomic persistence (Revision, Rebuttal, Bridge, Config, Issues)
├── rebuttal_engine.py      # Rebuttal validation, char budget, offline HTML export, Codex runner
├── skills_registry.py      # SKILL.md auto-discovery, custom skills & prompt composer
├── import_tex.py           # TexLite / Overleaf / local .tex manuscript importer
├── backends/
│   ├── base.py             # LatexBackend ABC + unique-anchor patcher + log parser
│   ├── texlite.py          # First-class native TexLite backend
│   ├── overleaf.py         # Overleaf MCP backend
│   └── local_tex.py        # 100% offline local .tex folder backend
├── skills/                 # Bundled open-source core academic skills
├── examples/demo_workspace/# Clean synthetic demo manuscript, rebuttal & main.tex
├── static/                 # Unified Apple × Linear frontend (index.html, style.css, app.js)
├── fonts/                  # Self-hosted SIL OFL-1.1 fonts (zero external CDN)
├── deploy/                 # Dockerfile & systemd unit template
└── tests/                  # Automated unit, integration & MCP verification suite
```

## License

MIT License — see [LICENSE](LICENSE). Bundled fonts under `fonts/` are licensed under SIL OFL-1.1 (see `fonts/LICENSE.txt`).

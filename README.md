<p align="center">
  <img src="assets/logo.svg" alt="Paper Workbench · Sanqixian (三七弦)" width="76" height="76">
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/hero-banner-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/hero-banner-light.svg">
    <img src="assets/hero-banner-light.svg" alt="Paper Workbench — Unified Academic Manuscript Revision &amp; Peer-Review Rebuttal Studio" width="100%">
  </picture>
</p>

<p align="center">
  <em>A <strong>Sanqixian (三七弦)</strong> Academic Product — Apple Liquid Glass Desktop Client &amp; Web Studio for Overleaf-Style Split Revision, Live/Compiled PDF Preview, Bilingual Translation, Rebuttal Studio, Multi-Paper Project Hub, Multi-File LaTeX (<code>\input</code>) Sync, Built-in Skills Selector, and a 33-Tool Standard MCP Server.</em>
</p>

<p align="center">
  <strong>English</strong> &nbsp;/&nbsp; <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Sanqixian-%E4%B8%89%E4%B8%83%E5%BC%A6%E6%97%97%E4%B8%8B%E4%BA%A7%E5%93%81-C49B57?style=flat&labelColor=252420" alt="Sanqixian Product Family">
  <img src="https://img.shields.io/badge/Desktop%20%2B%20Web-Windows%20WebView2%20%7C%20Tauri%20v2-0071E3?style=flat&labelColor=1D1D1F" alt="Desktop + Web Unified">
  <img src="https://img.shields.io/badge/Python-3.11%2B%20(Zero%20Deps)-3A3A3C?style=flat&labelColor=1D1D1F" alt="Python 3.11+ Zero Deps">
  <img src="https://img.shields.io/badge/MCP-33%20Tools%20%7C%20HTTP%20%2B%20Stdio-0071E3?style=flat&labelColor=1D1D1F" alt="MCP 33 Tools">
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

## What's New in v2.1 (Desktop + Web Unified Edition)

1. **Three-Stage Paper Lifecycle (`AI Macro Revision` → `Targeted Local Fine-Tuning` → `Translation & Submission`)**
   - **Stage 1 · Pre-Lock Macro Revision**: Full three-pane AI structural proposals (`① Original | ② AI Proposal | ③ Final Draft`) with **`Lock v1 Baseline →`** snapshot.
   - **Stage 2 · Post-Lock Local Fine-Tuning**: Highlight any phrase in any pane (`🎯 Capture Selection`) or add paragraph-level **`Local Adjustment Tickets`** (`LOC-01`, `LOC-02`...) telling AI *exactly* what to tweak without rewriting surrounding sentences; includes **`vs Baseline`** diff mode and dedicated MCP tools (`revision_list_local_requests`, `revision_resolve_local_request`).
   - **Stage 3 · Translation & Submission Readiness**: Live ZH → EN sync tracker, one-click stage translation prompt composition, automated readiness badges (untranslated edits, open local tickets, unpushed paragraphs, anchor drift, compile errors), and persisted 4-point submission checklist.

2. **Desktop Client & Web Studio — 100% Unified**
   - Launch `PaperWorkbench.exe` or run the Web server (`start.bat` / `./start.sh`, both defaulting to `--desktop-mode`): they share the exact same `%APPDATA%\PaperWorkbench\workspaces\` data, 3-stage state, and TexLite/Overleaf configs.
   - Click **`Open in Browser ↗`** inside the Desktop Client to open the live workspace in Chrome/Edge, or upload `.tex` files directly from the browser via `<input type="file">`.

3. **Native Windows WebView2 Desktop Client (`desktop-win/`) + Tauri v2 Scaffold (`tauri/`)**
   - Double-click `PaperWorkbench.exe` with **zero black console window**, Win32 Job Object lifecycle management (closing the window always terminates the local Python backend), dynamic loopback port binding (`127.0.0.1:0`), DNS Rebinding `Host` allowlist, and strict CSRF write guards.
   - **Apple Liquid Glass UI**: Translucent frosted activity rail + optical topbar, self-hosted SIL OFL-1.1 fonts (`Inter`, `Noto Sans SC`, `Noto Serif SC`, `Fragment Mono`), zero external CDNs.

4. **Multi-Paper Project Hub & Multi-File LaTeX (`\input`) Support**
   - **Topbar Quick Project Switcher**: 1-click switching across isolated paper workspaces and direct jump/import from configured TexLite projects.
   - **4-Tab Project Hub**: *My Workspaces*, *TexLite Library*, *Local `.tex` Importer*, and *Overleaf & Connection Settings* (in-app credential configuration saved strictly locally; passwords/tokens never leave the backend).
   - **Multi-File Sync & Safe Patching**: Automatically expands `\input{...}` / `\include{...}` sub-files and routes unique-anchor patches back to each item's exact `.tex` file. Enforces fail-closed Overleaf pre-push `create_version` snapshot verification.

5. **Rebuttal Studio, Skills Selector & 33-Tool MCP Server**
   - Multi-reviewer cards, Final + Scratchpad editors, strict Unicode character-budget checker, optional Codex CLI consolidation, offline single-file HTML export, bidirectional **Rebuttal ↔ Revision** links, and 33-tool JSON-RPC 2.0 MCP server (`/mcp` + `mcp_stdio.py`).

---

## Quick Start

### Option A: Native Windows Desktop Client (Zero Third-Party Dependencies)

Requires **Python 3.11+**, **Windows 10/11 WebView2 Runtime**, and built-in **.NET Framework 4.8**:

```powershell
git clone https://github.com/XingXingYuoos/paper-workbench.git
cd paper-workbench
powershell -NoProfile -ExecutionPolicy Bypass -File .\desktop-win\build.ps1
```

This generates `dist\PaperWorkbench\PaperWorkbench.exe` and a **Paper Workbench** desktop shortcut.

### Option B: Browser / Web Mode (Windows / macOS / Linux — Shares Desktop Workspaces)

```bash
git clone https://github.com/XingXingYuoos/paper-workbench.git
cd paper-workbench

# Windows
.\start.bat

# Linux / macOS
./start.sh
```

Open `http://127.0.0.1:18092`. Both Web and Desktop Client use `--desktop-mode` shared multi-paper workspaces out of the box.

---

## Automated Verification

```bash
python3 -m unittest discover -s tests -v
```

## License

MIT License — see [LICENSE](LICENSE). Bundled fonts are licensed under SIL OFL-1.1 (`fonts/LICENSE.txt`).

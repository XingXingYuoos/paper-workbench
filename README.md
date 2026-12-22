<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/hero-banner-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/hero-banner-light.svg">
    <img src="assets/hero-banner-light.svg" alt="Paper Workbench — Unified Academic Manuscript Revision &amp; Peer-Review Rebuttal Studio" width="100%">
  </picture>
</p>

<p align="center">
  <em>Apple Liquid Glass Desktop Client &amp; Academic MCP Studio — Three-Pane Precision Revision, Rebuttal Studio, Multi-Paper Project Hub, Multi-File LaTeX (<code>\input</code>) Sync, Built-in Skills Selector, and a 29-Tool Standard MCP Server.</em>
</p>

<p align="center">
  <strong>English</strong> &nbsp;/&nbsp; <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Desktop-Windows%20WebView2%20%7C%20Tauri%20v2-0071E3?style=flat&labelColor=1D1D1F" alt="Desktop Client">
  <img src="https://img.shields.io/badge/Python-3.11%2B%20(Zero%20Deps)-3A3A3C?style=flat&labelColor=1D1D1F" alt="Python 3.11+ Zero Deps">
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

## What's New in v2.0 (Desktop Edition)

1. **Native Windows WebView2 Desktop Client (`desktop-win/`) + Tauri v2 Scaffold (`tauri/`)**
   - Double-click `PaperWorkbench.exe` with **zero black console window**, Win32 Job Object lifecycle management (closing the window always terminates the local Python backend), dynamic loopback port binding (`127.0.0.1:0`), DNS Rebinding `Host` allowlist, and strict CSRF write guards.
   - **Apple Liquid Glass UI**: Translucent frosted activity rail + optical topbar, self-hosted SIL OFL-1.1 fonts (`Inter`, `Noto Sans SC`, `Noto Serif SC`, `Fragment Mono`), zero external CDNs.

2. **Three-Pane Precision Revision Studio + Rebuttal Studio**
   - **Three-Pane Revision (`① Original | ② AI Proposal | ③ Final Draft`)**: Hierarchical lossless diff (original red / additions bold), per-paragraph **`Adopt →`** / full-section **`Adopt All →`** / **Undo**, **`Edit / vs Original / vs AI`** final pane modes, proportional synchronized scroll, clean `\cite{}` folding, IME-safe Chinese editing, and automatic **ZH → EN LaTeX sync queue**.
   - **Rebuttal Studio & Bidirectional Bridge**: Multi-reviewer cards, Final + Scratchpad editors, strict Unicode character-budget checker (counting spaces, punctuation, and newlines), optional Codex CLI consolidation, 20-version history, offline single-file HTML export, and bidirectional **Rebuttal ↔ Revision** paragraph links.

3. **Multi-Paper Project Hub & Multi-File LaTeX (`\input`) Support**
   - **Topbar Quick Project Switcher**: 1-click switching across isolated paper workspaces (`%APPDATA%\PaperWorkbench\workspaces\`) and direct jump/import from configured TexLite projects.
   - **4-Tab Project Hub**:
     1. *My Workspaces* (rename, venue badge, progress bar, `.tex` file count, switch/remove)
     2. *TexLite Library* (search remote papers, inspect all `.tex` files, 1-click recursive import)
     3. *Local `.tex` Importer* (native file picker + recursive `\input` / `\include` expansion)
     4. *Overleaf & Connection Settings* (in-app credential configuration saved strictly locally; passwords/tokens never leave the backend)
   - **Multi-File Sync & Safe Patching**: Automatically expands `\input{...}` / `\include{...}` sub-files and routes unique-anchor patches back to each item's exact `.tex` file. Enforces fail-closed Overleaf pre-push `create_version` snapshot verification.

4. **Built-in Skills Selector & 29-Tool MCP Server**
   - Auto-discovers `SKILL.md` skills and syncs active selections to `POST /mcp`, `mcp_stdio.py`, Codex consolidation, and 1-click prompt composition.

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

### Option B: Browser / Headless Server Mode (Windows / macOS / Linux)

```bash
git clone https://github.com/XingXingYuoos/paper-workbench.git
cd paper-workbench

# Multi-workspace desktop mode in browser
python3 server.py --host 127.0.0.1 --port 18092 --desktop-mode

# Or single-workspace mode
./start.sh
```

---

## Connecting Backends (UI or `.env`)

Configure **TexLite** or **Overleaf MCP** directly inside the **Project Hub → Connections** tab in the desktop UI, or place `.env` / `.texlite.env` / `.overleaf.env` (all gitignored; see `.env.example`).

- **TexLite**: Automatically reads `~/.config/texlite-bridge/config.json` if present, or configure `TEXLITE_URL`, `TEXLITE_USERNAME`, `TEXLITE_PASSWORD`.
- **Overleaf MCP**: Configure `OVERLEAF_MCP_URL` and `OVERLEAF_TOKEN`.
- **Local `.tex`**: Works 100% offline against any local folder or `.tex` file.

---

## Automated Verification

```bash
python3 -m unittest discover -s tests -v
```

## License

MIT License — see [LICENSE](LICENSE). Bundled fonts are licensed under SIL OFL-1.1 (`fonts/LICENSE.txt`).

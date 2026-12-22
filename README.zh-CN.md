<p align="center">
  <img src="assets/logo.svg" alt="Paper Workbench · 三七弦旗下学术论文工作台" width="76" height="76">
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/hero-banner-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/hero-banner-light.svg">
    <img src="assets/hero-banner-light.svg" alt="Paper Workbench · 学术论文精修与审稿回复工作台" width="100%">
  </picture>
</p>

<p align="center">
  <em><strong>三七弦（Sanqixian）</strong>旗下学术产品 —— Apple Liquid Glass 桌面客户端 × 网页端一体化论文工作台，集 Overleaf 风格工作区 A/B 对照精修、实时/编译双模 PDF 预览、中英翻译锁定校验、Rebuttal 审稿回复、多论文项目中心、多文件 LaTeX（<code>\input</code>）双向同步、内置 Skill 选择器与 33 工具标准 MCP 服务于一体。</em>
</p>

<p align="center">
  <a href="README.md">English</a> &nbsp;/&nbsp; <strong>简体中文</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Sanqixian-%E4%B8%89%E4%B8%83%E5%BC%A6%E6%97%97%E4%B8%8B%E4%BA%A7%E5%93%81-C49B57?style=flat&labelColor=252420" alt="三七弦旗下产品">
  <img src="https://img.shields.io/badge/Desktop%20%2B%20Web-Windows%20WebView2%20%7C%20Tauri%20v2-0071E3?style=flat&labelColor=1D1D1F" alt="客户端与网页端打通">
  <img src="https://img.shields.io/badge/Python-3.11%2B%20(%E9%9B%B6%E4%BE%9D%E8%B5%96)-3A3A3C?style=flat&labelColor=1D1D1F" alt="Python 3.11+ 零依赖">
  <img src="https://img.shields.io/badge/MCP-33%20Tools%20%7C%20HTTP%20%2B%20Stdio-0071E3?style=flat&labelColor=1D1D1F" alt="MCP 33 工具">
  <img src="https://img.shields.io/badge/LaTeX-TexLite%20%7C%20Overleaf%20%7C%20Local-3A3A3C?style=flat&labelColor=1D1D1F" alt="LaTeX 后端">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-3A3A3C?style=flat&labelColor=1D1D1F" alt="MIT 许可"></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/divider-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/divider-light.svg">
    <img src="assets/divider-light.svg" width="100%" alt="">
  </picture>
</p>

## v2.1 桌面端 × 网页端一体化核心升级

1. **每篇论文清晰三阶段流转（`确定前 AI 大调整` → `确定后局部微调` → `翻译投稿`）**
   - **阶段 1 · 确定前 AI 大调整**：三栏同屏对照审定整体结构与内容大改，确认后一键 **「🔒 锁定初版 → 进入局部微调」**，自动留存初版快照。
   - **阶段 2 · 确定后局部微调**：在任意栏鼠标框选句子点击 **「🎯 抓取选中文本」** 并填写局部调整要求（`LOC-01`、`LOC-02`…），一键发给 AI / MCP（严格约束仅改指定片段、保持其余句子原样）；定稿栏新增 **「比初版」** 视图精准核对局部改动。
   - **阶段 3 · 翻译投稿**：实时展示待译同步段落、未结局部微调、待推送数、锚点漂移与编译状态，配合 4 项投稿终审自检清单与一键同步编译。

2. **客户端与网页端完全打通**
   - `PaperWorkbench.exe` 与网页入口（`start.bat` / `./start.sh` 默认 `--desktop-mode`）共用同一份 `%APPDATA%\PaperWorkbench\workspaces\` 工作区、三阶段状态与连接配置；客户端顶栏支持一键 **「网页版打开 ↗」**，纯网页端也支持本地文件选择上传 `.tex`。

3. **Windows 原生 WebView2 桌面客户端（`desktop-win/`）+ 跨平台 Tauri v2 脚手架（`tauri/`）**
   - 双击 `PaperWorkbench.exe` 即可运行，**零黑框启动**，通过 Win32 Job Object 托管 Python 子进程生命周期；支持动态环回端口（`127.0.0.1:0`）、DNS Rebinding `Host` 白名单校验及写接口 CSRF 防护。
   - **Apple Liquid Glass 视觉**：冷瓷渐变画布、毛玻璃左侧活动栏与顶部控制条、全自托管 SIL OFL-1.1 字体栈（零外网 CDN）。

4. **多论文项目中心 & 多文件 LaTeX（`\input`）支持**
   - **顶部快捷项目切换胶囊**：一键切换不同论文工作区，或直达已配置的 **TexLite 远端项目**。
   - **四分页论文项目中心**：我的工作区、TexLite 项目库、本地 `.tex` 导入、Overleaf 与连接配置（凭据仅保存在本地私有 `.env`，绝不回传浏览器）。
   - **多文件 `\input` / `\include` 递归展开**：导入 `main.tex` 时自动解析引用子文件，推送时按每个段落实际所属的 `.tex` 文件安全锚点回写；Overleaf 默认启用严格 `create_version` 快照保护（fail-closed）。

5. **Rebuttal 工作室、Skills 选择器与 33 工具 MCP 服务**
   - 审稿人分组管理、最终版与工作区编辑、严格 Unicode 字符上限检测、可选 Codex 自动整合、离线单文件 HTML 导出、与正文段落的双向联动以及 33 项 MCP 工具。

---

## 快速使用

### 方式 A：构建 Windows 桌面客户端（零第三方 Python 依赖）

前置需求：**Python 3.11+**、Windows 10/11 自带 WebView2 Runtime 与 .NET Framework 4.8：

```powershell
git clone https://github.com/XingXingYuoos/paper-workbench.git
cd paper-workbench
powershell -NoProfile -ExecutionPolicy Bypass -File .\desktop-win\build.ps1
```

构建完成后会在 `dist\PaperWorkbench\PaperWorkbench.exe` 生成可执行程序，并在桌面创建 **Paper Workbench** 快捷方式。

### 方式 B：浏览器 / 网页端模式（Windows / macOS / Linux — 与桌面客户端共享工作区）

```bash
git clone https://github.com/XingXingYuoos/paper-workbench.git
cd paper-workbench

# Windows
.\start.bat

# Linux / macOS
./start.sh
```

浏览器访问 `http://127.0.0.1:18092`，与桌面端默认共用 `--desktop-mode` 多工作区存储。

---

## 运行自动化测试

```bash
python3 -m unittest discover -s tests -v
```

## 开源协议

MIT License，详见 [LICENSE](LICENSE)。自托管字体包遵循 SIL OFL-1.1 协议（见 `fonts/LICENSE.txt`）。

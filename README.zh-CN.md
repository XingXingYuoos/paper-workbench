<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/hero-banner-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/hero-banner-light.svg">
    <img src="assets/hero-banner-light.svg" alt="Paper Workbench · 学术论文精修与审稿回复工作台" width="100%">
  </picture>
</p>

<p align="center">
  <em>Apple Liquid Glass 桌面端学术工作台 —— 融合三栏同屏精修、Rebuttal 审稿回复、多论文项目中心、多文件 LaTeX（<code>\input</code>）双向同步、内置 Skill 选择器与 29 工具标准 MCP 服务。</em>
</p>

<p align="center">
  <a href="README.md">English</a> &nbsp;/&nbsp; <strong>简体中文</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Desktop-Windows%20WebView2%20%7C%20Tauri%20v2-0071E3?style=flat&labelColor=1D1D1F" alt="桌面客户端">
  <img src="https://img.shields.io/badge/Python-3.11%2B%20(%E9%9B%B6%E4%BE%9D%E8%B5%96)-3A3A3C?style=flat&labelColor=1D1D1F" alt="Python 3.11+ 零依赖">
  <img src="https://img.shields.io/badge/MCP-29%20Tools%20%7C%20HTTP%20%2B%20Stdio-0071E3?style=flat&labelColor=1D1D1F" alt="MCP 29 工具">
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

## v2.0 桌面版核心升级

1. **Windows 原生 WebView2 桌面客户端（`desktop-win/`）+ 跨平台 Tauri v2 脚手架（`tauri/`）**
   - 双击 `PaperWorkbench.exe` 即可运行，**零黑框启动**，通过 Win32 Job Object 托管 Python 子进程生命周期（关闭窗口即自动清理后台进程）；支持动态环回端口（`127.0.0.1:0`）、DNS Rebinding `Host` 白名单校验及写接口 CSRF 防护。
   - **Apple Liquid Glass 视觉**：冷瓷渐变画布、毛玻璃左侧活动栏与顶部控制条、全自托管 SIL OFL-1.1 字体栈（零外网 CDN）。

2. **三栏同屏精修 × Rebuttal 双模式一体化**
   - **三栏精修视图（`① 原稿标红 | ② AI 拟改加粗 | ③ 最终定稿`）**：层级无损 Diff、悬停段落一键「**采用此段 →**」与整节「**全用 →**」、支持撤销、定稿栏「**编辑 / 比原稿 / 比 AI**」切换、比例同步滚动、`\cite{}` 净读折叠、中文 IME 安全输入以及「中文已改、待同步英文」自动追踪。
   - **Rebuttal 工作室 & 双向桥接**：审稿人分组管理、最终版与工作区编辑、严格 Unicode 字符上限检测（空格/标点/换行全计入）、可选 Codex 自动整合、20 版历史回滚、离线单文件 HTML 导出以及与正文段落的双向联动跳转。

3. **多论文项目中心 & 多文件 LaTeX（`\input`）支持**
   - **顶部快捷项目切换胶囊**：一键切换不同论文工作区，或直达已配置的 **TexLite 远端项目**。
   - **四分页论文项目中心**：
     1. **我的工作区**：独立数据隔离、项目卡片进度条、重命名与目标期刊修改；
     2. **TexLite 项目库**：自动列出并搜索远端论文项目、挑选项目内任意 `.tex` 文件一键导入；
     3. **本地 `.tex` 导入**：原生系统文件选择器选取 `.tex`，支持按章节/自然段导入；
     4. **Overleaf 与连接配置**：支持在桌面端直接配置并测试 TexLite 与 Overleaf MCP 凭据（仅保存在本地私有 `.env`，密码与 Token 绝不回传浏览器）。
   - **多文件 `\input` / `\include` 递归展开**：导入 `main.tex` 时自动解析引用子文件，推送时按每个段落实际所属的 `.tex` 文件安全锚点回写；Overleaf 默认启用严格 `create_version` 快照保护（fail-closed）。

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

### 方式 B：浏览器 / 命令行模式（Windows / macOS / Linux）

```bash
git clone https://github.com/XingXingYuoos/paper-workbench.git
cd paper-workbench

# 多工作区桌面模式
python3 server.py --host 127.0.0.1 --port 18092 --desktop-mode

# 或单目录模式
./start.sh
```

---

## 运行自动化测试

```bash
python3 -m unittest discover -s tests -v
```

## 开源协议

MIT License，详见 [LICENSE](LICENSE)。自托管字体包遵循 SIL OFL-1.1 协议（见 `fonts/LICENSE.txt`）。

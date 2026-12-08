<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/hero-banner-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/hero-banner-light.svg">
    <img src="assets/hero-banner-light.svg" alt="Paper Workbench · 学术论文精修与审稿回复工作台" width="100%">
  </picture>
</p>

<p align="center">
  <em>零第三方 Python 依赖、原生支持 TexLite / Overleaf / 本地 `.tex`、内置 Skill 选择器与 29 项标准 MCP 工具的双模式学术工作台。</em>
</p>

<p align="center">
  <a href="README.md">English</a> &nbsp;/&nbsp; <strong>简体中文</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Python-3.10%2B%20(Zero%20Deps)-3A3A3C?style=flat&labelColor=1D1D1F" alt="Python 3.10+ 零依赖">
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

## 实机界面预览

直接采自内置合成演示工作区（`python server.py --port 18092`），搭载全自托管 SIL OFL-1.1 免费商用字族与 **Apple × Linear 光学漆面**浅色界面：

<table>
  <tr>
    <td align="center" width="50%">
      <img src="assets/showcase-revision.png" alt="Paper Workbench 论文精修模式" width="100%">
      <br/>
      <strong>01 · 论文精修模式（Revision Studio）</strong><br/>
      <sub>中英双语逐字 Diff 高亮、IME 安全中文编辑、待同步队列与审稿意见双向关联</sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/showcase-rebuttal.png" alt="Paper Workbench 审稿回复模式" width="100%">
      <br/>
      <strong>02 · 审稿回复模式（Rebuttal Studio）</strong><br/>
      <sub>多审稿人工作台、暖橙 Weakness 卡片、最终版/工作区双栏与严格英文字符计数</sub>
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

## 核心特性

1. **双模式一体化工作台（`论文精修 Revision` ↔ `审稿回复 Rebuttal`）**
   - 统一采用 **Apple × Linear 光学漆面**浅色视觉体系（纯白瓷画布 `#FFFFFF`、无描边浅灰功能区 `#F5F5F7`、钛金炭墨 `#1D1D1F`、苹果强调蓝 `#0071E3`），全自托管 SIL OFL-1.1 字体（`Inter` / `Noto Sans SC` / `Noto Serif SC` / `Fragment Mono`），零外网 CDN 依赖。
   - **论文精修模式（Revision Studio）**：中英双语逐词/逐字高亮 Diff（涉及修改的原文标红 `#D70015`，修改后内容加粗 `#1D1D1F`；支持上下对照 / 行内修订 / 左右双栏、删除线开关、淡蓝底开关、`\cite{}` 净读折叠）、输入法安全（IME-safe）的中文直接编辑、自动追踪「中文已改、待同步英文 LaTeX」队列、审定状态流转与批注记录。
   - **审稿回复模式（Rebuttal Studio）**：多审稿人管理、橙色暖调 Weakness 卡片高亮、原文支持自由框选及一键复制（英文 / 中文 / 中英 / 全部）、每位审稿人独立的「**01 最终版**」与「**02 工作区**」、**严格英文字符统计**（按 Unicode 代码点计入空格、标点和换行，超限时自动拦截复制与导出且绝不截断原文）、可选本机 Codex CLI 自动整合与超限二次压缩、20 版历史回滚与过期提示、JSON 材料导入导出，以及**一键导出离线单文件 HTML 网页**。
   - **审稿回复 ↔ 论文精修双向桥接**：可将每条审稿意见关联至一个或多个论文修订段落（如 `intro-p1`、`method-p1`），在审稿意见卡片上实时展示对应段落的修订/推送状态并一键跳转，同时在论文精修区反向显示关联的审稿意见。

2. **可插拔 LaTeX 后端层（`backends/`）—— 原生优先支持 TexLite**
   - **TexLite（一等原生支持）**：通过环境变量（`TEXLITE_URL` / `TEXLITE_USERNAME` / `TEXLITE_PASSWORD`）、`.texlite.env` 或自动读取 `~/.config/texlite-bridge/config.json` 连接（凭据严格保留在服务端，绝不发送给浏览器）。支持在线拉取与切换 TexLite 项目、原子 `PUT /api/projects/:id/file` 实时触发浏览器 Yjs 刷新、安全唯一锚点多段补丁推送、远程编译与站内 PDF 预览、以及行内审阅评论查看与回复。
   - **Overleaf MCP**：推送前自动创建版本快照（`create_version`）、支持直接替换或 Track Changes 修订痕迹、云端编译与 PDF 缓存预览。
   - **本地 `.tex` 文件夹（100% 离线）**：安全锚点替换 + 推送前自动留存本地时间戳快照 + 可选本机 `latexmk` / `pdflatex` 编译 + 本地行内评论。

3. **内置 Skill 选择器（`skills_registry.py`）**
   - 自动扫描内置 `./skills`、用户自定义 `data/custom_skills`（已 gitignore）、`WORKBENCH_SKILLS_DIRS`、同级学术 Skill 仓库、`~/.agents/skills` 与 `~/.claude/skills` 下的标准 `SKILL.md`。
   - 在顶部 `Skills` 弹窗中勾选启用的 Skill 会持久化保存，并**真实联动三大工作流**：
     1. 暴露给 MCP（`skills_get_active` / `skills_compose_prompt`），让任何接入的 AI 助手自动遵循你在界面选中的写作/回复规范；
     2. 自动注入本机 Codex 审稿回复整合提示词；
     3. 在论文精修与审稿回复区均可一键点击「**复制当前段落/回复 + 已选 Skill 提示词**」。

4. **完整标准 MCP 服务端（JSON-RPC 2.0 · `2025-03-26` / `2024-11-05`）**
   - **Streamable HTTP**：直接挂载在 `server.py` 的 `/mcp` 端点。
   - **独立 Stdio 入口**：`mcp_stdio.py` 支持 `--data-dir` 本地直连模式或 `--url http://127.0.0.1:18092/mcp` 代理模式（与浏览器共享实时状态）。
   - 共暴露 **29 个类型化 MCP 工具**与 **5 个实时资源**，点击顶部 `MCP` 按钮可一键复制客户端配置。

5. **Git 合并友好与边用边记反馈闭环**
   - 平台源码与单篇论文数据彻底隔离：所有运行数据、草稿、备份、自定义 Skill 均位于 `--data-dir`（默认 `./data/`，已加入 `.gitignore`），后续拉取上游更新零冲突。
   - 顶部内置「**使用问题记录**」按钮，改论文过程中遇到任何交互或功能摩擦，5 秒记录并自动同步写入 `<data_dir>/usage_issues.md` 与 JSON，方便后续整理为提交合并回主仓。

---

## 快速启动（仅需 Python 3.10+）

```bash
git clone https://github.com/XingXingYuoos/paper-workbench.git
cd paper-workbench

# Linux / macOS
./start.sh

# Windows
python -u server.py --host 127.0.0.1 --port 18092
```

浏览器访问 `http://127.0.0.1:18092`。首次运行会自动将 `examples/demo_workspace/` 的干净合成示例复制到 `data/`，开箱即可体验论文精修、审稿回复与双向关联。

---

## 一键导入你的论文（`import_tex.py`）

```bash
# 从 TexLite 在线导入
python3 import_tex.py --from-texlite --project "MyPaper" --tex-file main.tex --brand "MyPaper" --venue "NeurIPS 2026"

# 从 Overleaf MCP 导入
python3 import_tex.py --from-overleaf --tex-file main.tex --brand "MyPaper" --venue "IEEE TPAMI"

# 从本地 .tex 文件导入
python3 import_tex.py /path/to/main.tex --brand "MyPaper" --venue "ICLR 2027"
```

---

## MCP 客户端接入示例

### Streamable HTTP（推荐）

```json
{
  "mcpServers": {
    "paper-workbench": {
      "url": "http://127.0.0.1:18092/mcp"
    }
  }
}
```

### Stdio 代理模式（兼容仅支持 stdio 的客户端）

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

---

## 运行自动化测试

```bash
python3 -m unittest discover -s tests -v
```

## 开源协议

MIT License，详见 [LICENSE](LICENSE)。自托管字体包遵循 SIL OFL-1.1 协议（见 `fonts/LICENSE.txt`）。

<!-- Qingjian (青笺) — Modified & localized derivative of luumlabs/aula (AGPL-3.0-only, §7 attribution & distinct branding). -->
<p align="center">
  <img src="docs/media/qingjian-icon.png" width="96" height="96" alt="青笺 Qingjian 图标：暖宣棉纸圆角方标、水墨竹节笔锋与青绿竹叶、右下朱砂印点">
</p>

<h1 align="center">青笺 · Qingjian</h1>

<h3 align="center">基于 <a href="https://github.com/luumlabs/aula">Aula</a> (`v0.2.11`) 的中文化与多模型增强发行版</h3>

<p align="center">
  把你的讲义、课件、历年真题或任意主题，转化为交互式课程与个性化 AI 学习伴侣。<br>
  支持完整简体中文界面、点击查看课程生成模型分工信息卡、Codex / Claude / Antigravity (Gemini) / OpenCode CLI 协作与高上下文支持。
</p>

<p align="center">
  <a href="https://github.com/cssn12333/aula/releases/latest"><img src="https://img.shields.io/github/v/release/cssn12333/aula?style=flat-square&label=download&color=2D7D6D" alt="下载最新版青笺"></a>
  <a href="LICENSE.md"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-1d1d1f?style=flat-square" alt="AGPL-3.0-only"></a>
  <a href="https://github.com/luumlabs/aula"><img src="https://img.shields.io/badge/based%20on-luumlabs%2Faula%20v0.2.11-555555?style=flat-square" alt="Based on luumlabs/aula v0.2.11"></a>
</p>

---

## 本分支在原版 Aula (`v0.2.11`) 基础上的增强

- **青笺 (Qingjian) 独立标识与图标**：依据 [NOTICE.md](NOTICE.md) 第 7 条关于衍生分发版的规定，设计了暖宣棉纸墨笔青叶融合版图标（「青笺墨竹」），与内部浅纸界面保持一致，并使用独立的应用名称与 `%APPDATA%/Qingjian` 数据目录，可与原版 Aula 共存，互不覆盖。
- **完整简体中文界面（`zh`）**：覆盖主界面、设置、学习模式、模拟考试、日历、右键菜单与原生菜单栏（完整同步上游 `v0.2.11` 懒加载性能提升、LM Studio 模型管理、键盘/触摸无障碍与 Windows/Linux/服务器多主机提示）。
- **课程模型来源标签与可点击生成信息卡（`feat/model-colophon`）**：
  - 课程卡片与「你的课程」目录显示生成模型徽章（支持如 `GPT-6.2 Astra + Sol` 多模型协作汇总）。
  - 课程详情页顶部点击模型徽章，可弹出 **生成信息卡**：查看各阶段角色（资料收集 / 阅读 / 规划 / 编写 / 术语与模拟考 / 独立校验）所用的模型、生成深度、耗时、已校验题数、Token 消耗，并支持一键跳转运行日志或请求修改。
  - 当你拥有 2 个及以上不同模型生成的课程时，「你的课程」页自动出现按模型筛选的快捷标签。
- **Codex / Claude / Antigravity (Gemini) CLI 增强与 CCSwitch 兼容**：支持 Google Antigravity CLI（`agy`，直连订阅与全模型列表、独立沙箱及 MCP 工具安全隔离）、Codex CLI 模型选择器、高达 872K 的高上下文档位选择及会话日志检测。
- **实用网络放行增强**：添加自定义 OpenAI 兼容服务时放行 `http://`（兼容内网自部署中转 / 本地 HTTP API），并在登录 Moodle 等学习平台时放行 Clash / Mihomo / sing-box 等 TUN Fake-IP 虚拟网络解析，解决梯子 TUN 模式下无法登录的问题。

## 版权与开源协议声明 (AGPL-3.0 & NOTICE.md §7)

- 本项目基于 [Luum Labs 开发的开源项目 Aula (`luumlabs/aula`)](https://github.com/luumlabs/aula) 制作，当前已合并至上游 **`v0.2.11`**。
- 原作版权归 **Copyright © 2026 Luum Labs** 所有，完整协议与附加条款见 [LICENSE.md](LICENSE.md) 与 [NOTICE.md](NOTICE.md)。
- 依据 GNU AGPL v3 §5(a) 与 NOTICE.md §7(c)/(e)：
  - 衍生二进制包与窗口标识已更名为 **Qingjian（青笺）** 并替换全新应用图标；
  - 修改后的源代码公开维护于 [github.com/cssn12333/aula](https://github.com/cssn12333/aula)，模型信息卡功能拆分为独立分支 `feat/model-colophon` 以便向上游贡献 PR。

## 下载与使用

- **Windows 安装包**：前往 [Releases 页面](https://github.com/cssn12333/aula/releases) 下载 `Qingjian-Setup-0.2.11.exe`。
- **与原版 Aula 迁移/共存**：青笺默认读写 `%APPDATA%\Qingjian`，不会修改 `%APPDATA%\Aula`。如需迁移已有课程与设置，可将 `%APPDATA%\Aula` 下的 `Packs` 与 `settings.json` 复制到 `%APPDATA%\Qingjian`。

## 从源码构建

```bash
npm ci
npm run typecheck
npm run test
npm run build
npx electron-builder --win nsis --x64 --publish never
```

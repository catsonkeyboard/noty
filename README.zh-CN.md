# Noty

[English](README.md) | 简体中文

一款本地优先、类 Obsidian 的 Markdown 笔记应用，内置 AI 助手，基于 Tauri 2 和 React 构建。

笔记以纯 `.md` 文件形式存放在你选择的文件夹（**仓库 / vault**）中——没有数据库、没有格式绑定，可以用任何编辑器打开，用任何工具同步。

## 功能特性

- **本地 Markdown 仓库** — 每篇笔记是一个带 YAML frontmatter（`id`、`created`、`updated`、`tags`）的纯 Markdown 文件，支持子文件夹
- **Notion 风格编辑器** — 基于 Tiptap 的富文本编辑，输入 `/` 唤起命令菜单：标题、列表、任务清单、表格、代码块（语法高亮）、引用、分割线
- **源码模式** — 随时切换为原始 Markdown 文本编辑
- **多标签页** — 点击在当前标签打开笔记，`Cmd`/`Ctrl`+点击在新标签打开
- **文件树侧边栏** — 新建、重命名、删除、拖拽移动笔记和文件夹
- **全文搜索** — `Cmd`/`Ctrl`+`K` 唤起搜索面板，检索整个仓库
- **目录与属性面板** — 右侧面板显示标题大纲（点击跳转）和文档元数据
- **AI 集成** — 兼容任何 OpenAI 格式的 API（OpenAI、DeepSeek、Ollama 等）：
  - *Ask AI*：按提示生成内容并插入光标处
  - *总结笔记*：流式生成当前笔记的摘要
- **WebDAV 双向同步** — 支持手动、启动时和定时同步；双方同时修改时保留冲突副本
- **体验细节** — 面包屑导航、状态栏字数统计与仓库切换、编辑区宽度调节、深色/浅色/跟随系统主题、防抖自动保存

## 快捷键

| 键 | 功能 | 键 | 功能 |
| --- | --- | --- | --- |
| ⌘N / ⌘⇧N | 新建笔记 / 文件夹 | ⌘K / ⌘P | 搜索 / 命令面板 |
| ⌘B / ⌘⇧B | 切换侧栏（编辑器内用 ⌘⇧B） | ⌘E | 源码模式 |
| ⌘W / ⌘⇧W / ⌘⇧T | 关标签 / 关全部 / 恢复 | ⌘1–9 / ⌥⌘←→ | 切换标签 |
| ⌘\ / ⌘⇧\ | 大纲 / 属性面板 | ⌘S | 立即保存 |
| ⌘, | 设置 | ⌘⇧F | Ask AI |

## 快速开始

### 环境要求

- [Node.js](https://nodejs.org/) 24.x 与 [pnpm](https://pnpm.io/) 12.21.0
- [Rust](https://rustup.rs/) 稳定版工具链
- Tauri 所需的平台构建工具 — 参见 [Tauri 环境准备指南](https://tauri.app/start/prerequisites/)

### 开发

```bash
pnpm install --frozen-lockfile
pnpm tauri dev
```

首次启动会引导你选择仓库文件夹（默认 `Documents/Noty`）。

### 测试

```bash
pnpm typecheck
pnpm test
cargo test --manifest-path src-tauri/Cargo.toml --locked
```

`pnpm typecheck` 同时检查应用和 Vite 配置，测试使用 Vitest 5。详见[依赖维护与发布核对清单](docs/release.zh-CN.md)。

### 外部编辑与搜索

Noty 监听当前仓库并在内存索引 Markdown。外部修改会自动刷新未编辑的笔记；有未保存草稿时保留草稿并提示冲突。搜索等待首次建索引，之后查询内存快照，文件名优先，最多 200 条。变更成批处理，原生监听不可用时定期重扫，窗口重新获得焦点也会核对。隐藏文件、符号链接和临时文件不入索引。

富文本输入立即标记为已修改，Markdown 序列化、字数和大纲合并计算，保存或切换笔记时仍取最新文档。可在 POSIX 终端使用 `cargo test --manifest-path src-tauri/Cargo.toml --locked search_timing -- --ignored --nocapture` 和 `NOTY_BENCH=1 pnpm exec vitest run --silent=false src/components/Editor/__tests__/serialization.test.ts` 复现合成数据测量。

**Checks** 工作流使用 Node 24、pnpm 12 和稳定版 Rust 运行测试与构建。主分支和手动运行时还会编译 macOS、Ubuntu 和 Windows 桌面应用，不生成安装包。

### 打包

```bash
pnpm tauri build
```

产物在 `src-tauri/target/release/bundle/` 下（macOS 为 `.app` / `.dmg`）。

### 下载桌面测试包

日常改动提交到 `main`。需要打包时，手动将 `main` 合并到 `build` 并推送，或在 GitHub 合并目标为 `build` 的 PR。只有更新已有的 `build` 分支才会打包，直接推送也会触发，请勿在该分支直接提交。

打开 **Actions → Build Desktop Apps**，选择对应合并提交的运行记录，在 **Artifacts** 中下载对应平台的 ZIP，产物保留 14 天。

| 产物 | 内容 |
| --- | --- |
| `noty-windows-x64` | NSIS 安装包（`.exe`）和 `.msi` |
| `noty-macos-universal` | `.dmg` 和 `noty.app.zip`，同时支持 Apple 芯片和 Intel |
| `noty-linux-x64` | 在 Ubuntu 24.04 上构建的 `.deb`、`.rpm` 和 `.AppImage` |

使用 macOS 应用包时，在 Mac 上解压内层 `noty.app.zip` 以保留执行权限。使用 Linux AppImage 时，先在解压目录执行 `chmod +x ./noty_*.AppImage`。测试包未经签名，macOS 版本未经公证，系统可能提示风险或阻止安装、启动。工作流不会创建 GitHub Release。

## 配置

配置文件位于 `~/.noty/config.json`，可以直接手动编辑：

```json
{
  "vaultPath": "/Users/you/Documents/Noty",
  "theme": "dark",
  "editorWidth": "normal",
  "llm": {
    "baseUrl": "https://api.openai.com/v1",
    "model": "gpt-4o-mini"
  }
}
```

### 凭据存储与旧版迁移

AI 的 API Key 和 WebDAV 密码仅保存到系统凭据库（macOS 钥匙串、Windows 凭据管理器或 Linux Secret Service）。系统凭据库不可用时，请解锁或启动服务，必要时重启 Noty。应用不会把凭据回退到本地文件。请不要在服务 URL 中包含密码或令牌，URL 会保存到 `config.json`。

旧版可能留下 `~/.noty/.secrets`（也可能是空的 `{}`）。新版不再从该文件读取凭据用于 AI 或同步。请退出旧版，在新版顶部提示中点击**迁移并删除旧文件**。仅在凭据全部写入并回读验证、原文件内容未变化后，才会删除旧文件。失败可重试；若与系统中已存的凭据不同，应用不会覆盖。请核实或更换凭据后手动清理旧文件。

删除文件不等于安全擦除，也不会删除备份。如旧文件曾包含有效凭据，建议在服务提供方撤销旧凭据并重新生成。

### 升级后：确认服务与同步目标

AI 和 WebDAV 设置需点击保存才生效。绑定旧凭据前请核对目标。凭据按服务、基础地址（含路径）及 WebDAV 账号隔离；更换身份需提供新凭据，或先明确移除原凭据。仅允许 HTTPS 和本机回环 HTTP，不接受内嵌账号密码、查询参数、片段或跳转，请填写服务最终地址。测试连接和刷新模型可将刚输入的凭据发送到草稿目标，不会保存。

升级或切换目标后，点击状态栏手动同步，核对账号、文件路径和方向。创建远端目录与执行文件变更分别确认。首次对比不传播删除，以前只在单端删除的文件可能重新出现。发生冲突时先保留远端副本，再有条件地上传本地版本。服务端不提供强 ETag 时，无法安全覆盖或删除的路径会跳过，请手动核对。一端为空时阻止向另一端传播清空，大批量删除需确认。同步删除的本地文件移至仓库 `.trash`，可手动移出恢复。

保存会校验含 YAML 在内的原文件内容。若其他编辑器已经更改或删除文件，请选择**另存草稿副本**，或确认放弃草稿并重新加载磁盘版本。草稿保存前不要强行退出。版本校验不等同于跨进程锁，请避免多个程序同时写入并保留备份。新笔记使用私有临时文件，Unix 替换保留原文件权限位。

### 使用本地模型

把 Base URL 指向任何 OpenAI 兼容服务即可，例如 Ollama：

```json
"llm": { "baseUrl": "http://localhost:11434/v1", "model": "llama3" }
```

## 笔记格式

```markdown
---
id: 550e8400-e29b-41d4-a716-446655440000
created: 2026-07-04T10:00:00+00:00
updated: 2026-07-04T11:30:00+00:00
tags: []
---

# 你的笔记

正常的 Markdown 内容……
```

没有 frontmatter 的文件也能正常打开——首次保存时会自动生成元数据。

笔记头部使用 `yaml_serde`。普通保存和冲突草稿另存会携带自定义 YAML 字段；按值保留，不保证保留注释、空白和键的顺序。无效头部作为正文处理。更新不会批量重写笔记。

## 技术栈

模块职责和保存、同步的数据流见[架构说明](docs/architecture.zh-CN.md)。

| 层 | 技术 |
| --- | --- |
| 外壳 | Tauri 2（Rust） |
| 界面 | React 19 · TypeScript 7 · Vite 8 · Tailwind CSS 4 · shadcn/ui |
| 编辑器 | Tiptap 3 + 官方 Markdown 序列化 |
| 状态管理 | Zustand 5 |
| AI | OpenAI 兼容 chat completions，Rust `reqwest` + Tauri IPC 通道流式传输 |
| 密钥 | 仅系统凭据库（`keyring`） |

## 许可证

MIT

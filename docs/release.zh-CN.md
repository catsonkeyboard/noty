# 依赖维护与发布核对清单

## 开发环境和依赖更新

Node 24.x（见 `.node-version`）、pnpm 12.21.0（见 `package.json` 的 `packageManager`）、Rust stable 及 Tauri 平台依赖。Node 仅用于开发与打包，桌面用户无需安装。更新 pnpm 时同步修改工作流中的安装版本；`@types/node` 与 Node 主版本对齐。应用和 Vite 配置各自严格类型检查，路径别名必须与 Vite 一致。

1. 比较 `pnpm outdated` 与 `cargo update --manifest-path src-tauri/Cargo.toml --dry-run --verbose`，按运行时、构建测试、解析器分批更新。检查引擎约束、许可、维护状态、对等依赖和两份锁文件差异；不整库无条件拉到最新版。仅在上游不再固定旧版且验证通过后，才移除 `pnpm-workspace.yaml` 的解析器覆盖。
2. `notify` 9、`walkdir` 3 和 `quick-xml` 0.43 涉及原生监听、路径遍历及 DAV 列表，和本轮 YAML 迁移分开。单独升级时检查不同平台原子替换、隐藏项、符号链接、断开的目录列表及批量删除保护，不能只做编译检查。
3. 维护 `pnpm-lock.yaml` 和 `src-tauri/Cargo.lock`。若涉及本地存储或协议，先用旧版数据和临时目录建立失败样例；不在真实笔记上试迁移。GitHub Actions 只读，不提供签名或服务凭据。

## 发布前验证

在项目根目录执行：

```bash
pnpm install --frozen-lockfile
pnpm test
pnpm build
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --locked -- --include-ignored
pnpm exec tauri build --ci --no-bundle --no-sign -- --locked
```

- `pnpm build` 包含 `pnpm typecheck`。额外的搜索与 Tiptap 合成测量见 [README](../README.zh-CN.md#外部编辑与搜索)，比较时记录硬件、构建参数、冷启动和重复操作数据，不用单次耗时作通用门槛。
- 以候选提交手动运行 Checks，或查看 main 对应提交结果。确认 Ubuntu、macOS、Windows 三个桌面编译任务实际通过。PR 检查通过不代表三平台均运行过。
- 用临时仓库和隔离测试账号检查：旧笔记带自定义字段、中文、长整数及 CRLF；富文本/源码切换后保存、未保存时关闭、外部修改与草稿副本；侧栏折叠、键盘焦点和减少动画；本地服务地址变更、取消绑定、凭据库锁定及迁移失败恢复；同步首次预览、批量删除取消、回收站与冲突副本。禁止在日志或报告中放入凭据或笔记内容。

## 合并到 build 构建桌面测试包

日常开发和提交使用 `main`。需要打包时，由维护者手动合并 `main` 到 `build`。可以在 GitHub 合并以 `main` 为来源、`build` 为目标的 PR，也可以在干净的工作区执行以下命令。

```bash
git fetch origin
git switch build
git merge --ff-only origin/build
git merge origin/main
git push origin build
git switch main
```

[打包工作流](../.github/workflows/build.yml) 监听远端 `build` 分支的更新。创建或删除分支、推送 `main`、推送标签和仅创建 PR 均不会打包。GitHub 将本地合并后推送和直接推送都视为分支更新，因此请勿直接向 `build` 提交改动。没有新提交时，重复推送不会打包。

1. 打开 **Actions → Build Desktop Apps**，核对运行分支为 `build`，提交 SHA 与本次合并后的远端提交一致。
2. 在运行摘要页的 **Artifacts** 下载各平台产物，保留期为 14 天。三个任务独立运行，某个平台失败时，仍可下载其他成功任务的产物。缺少任一必需格式或文件为空时，该平台不会上传。
3. 解压下载的 ZIP，按下表核对内容。在隔离环境中用临时笔记仓库验证安装、启动和升级，记录系统版本、架构、提交 SHA 和结果。

| 产物 | 核对内容 |
| --- | --- |
| `noty-windows-x64` | 分别验证 NSIS `.exe` 和 `.msi` 安装包。 |
| `noty-macos-universal` | 验证 `.dmg` 和内层 `noty.app.zip`。在 Mac 上解压后，用 `lipo noty.app/Contents/MacOS/noty -archs` 确认包含 `arm64` 和 `x86_64`，并检查执行权限。 |
| `noty-linux-x64` | 在适用的发行版上分别验证 `.deb` 和 `.rpm`。在解压目录执行 `chmod +x ./noty_*.AppImage` 后验证 AppImage。构建环境为 Ubuntu 24.04。 |

测试包未经签名，macOS 版本未经公证，系统可能阻止安装或启动。该工作流只上传 Actions 产物，不创建 GitHub Release。打包成功后仍需单独核对 **Checks** 结果。

## 发布和回退

核对 `package.json` 与 `src-tauri/tauri.conf.json` 的应用版本，Rust crate 版本单独管理。记录候选提交、变更说明、最低平台、校验值和已知限制。只有经维护者授权，才在受控平台构建正式安装包、签名、按平台要求公证并验证安装与升级。密钥由发布环境提供，**Checks** 不签名、不上传安装包、不创建发行版。

若升级异常，暂停自动同步和对外分发，保留当前笔记、回收站与原始快照副本。先用副本和隔离目录核验上一个已验证版本能读写新数据，再决定回退；不能让不认识新版凭据引用、同步快照或 YAML 扩展字段的旧客户端直接写回真实仓库。必要时优先修复当前版本，重新确认服务身份与同步计划。不要导出凭据明文作为备份。

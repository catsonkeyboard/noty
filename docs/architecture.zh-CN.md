# Noty 功能与架构

Noty 是本地优先的桌面 Markdown 笔记应用。仓库就是用户选择的目录，笔记正文和 YAML 元数据保存在同一个 `.md` 文件里。AI 和 WebDAV 是可选服务，日常编辑和搜索不依赖网络。

## 模块分工

| 功能 | 前端入口 | Rust 实现 |
| --- | --- | --- |
| 仓库、目录树、移动、重命名和软删除 | `src/store/VaultStore.ts` | `src-tauri/src/vault/fs_ops.rs`；文件树删除移至仓库内 `.trash/` |
| 富文本、源码、多标签、自动保存 | `src/components/Editor/`、`src/store/EditorStore.ts` | `src-tauri/src/vault/frontmatter.rs` 和 `fs_ops.rs` |
| 全文检索 | `src/components/SearchBar/` | `src-tauri/src/vault/search.rs`；按仓库缓存，根据修改时间和文件大小更新 |
| 快捷键与命令面板 | `src/lib/commands.ts`、`src/hooks/useHotkeys.ts` | 通过对应的前端操作调用后端 |
| AI 生成、摘要、停止生成 | `src/store/LlmStore.ts` | `src-tauri/src/llm.rs`；OpenAI 兼容接口，流式结果通过 Tauri Channel 返回 |
| WebDAV 同步 | `src/App.tsx` 调度，`src/store/SyncStore.ts` 管理进度和结果 | `src-tauri/src/sync/`：`webdav.rs` 处理协议，`engine.rs` 比较和执行，`state.rs` 保存快照 |
| 设置、密钥 | `src/store/SettingsStore.ts`、`src/components/Settings/` | `src-tauri/src/config.rs`、`secrets.rs`；系统凭据库及旧版迁移策略见 README |

## 编辑与持久化

1. 富文本和源码模式都通过 `markDirty` 更新 `liveBody`。`body` 表示最近一次读取或成功写入的内容。富文本编辑器按需加载，生产代码与 Markdown 往返测试共用 `markdownExtensions.ts`。
2. 输入停止 800 ms 后自动保存。立即保存、切换笔记、切换模式、关闭窗口和同步也调用 `flush()`。并发调用等待同一次写入；写入期间有新输入时继续保存最新内容。失败时保留草稿，可用 `Cmd/Ctrl+S` 重试。
3. 加载目标笔记成功后才提交标签变更。新的导航或输入会使旧读取结果失效。仓库切换统一经过 `src/store/switchVault.ts`，先关闭标签，成功后再清理旧仓库的历史、目录树和同步状态。
4. `src-tauri/src/storage.rs` 为笔记保存、同步下载及应用 JSON 写入创建同目录的独立临时文件，完成后替换目标文件。这避免了共用固定临时文件名导致的覆盖，但不提供跨进程编辑锁或断电持久性保证。

## 凭据边界

- `src-tauri/src/secrets.rs` 只通过 `keyring` 读写系统凭据库。只有条目不存在才返回未配置；系统拒绝访问或其他错误不会触发文件回退。读取明文的函数只供 Rust 内部调用，前端凭据接口只能查询配置状态、提交新值或删除。
- `src-tauri/src/secrets/legacy.rs` 单独负责旧版迁移。启动时只检查路径元数据；用户点击迁移后才解析旧文件。迁移不覆盖不同的现有值，逐条验证成功后才清理旧文件。原文件尚未移除时，删除系统凭据不会同步清理原文件。
- `src/components/Settings/CredentialField.tsx` 仅在对应设置页打开时检查凭据状态。未保存的输入不会写入 Zustand 或配置文件。凭据测试使用模拟存储和临时目录，不操作真实钥匙串。

## 同步与验证边界

同步以本地原始字节摘要、远端强 ETag 或实际内容摘要与上次快照进行比较，快照按规范仓库路径、服务地址、用户名和远端目录隔离。冲突时保留副本；远端列表意外为空时跳过本地批量删除。自动同步在当前笔记未保存时跳过，手动同步先保存再执行。

`pnpm test` 使用模拟 IPC 覆盖编辑与仓库操作，`pnpm build` 做类型检查和前端打包。`cd src-tauri && cargo test --locked` 覆盖文件操作、同步决策、协议解析等。真实 WebDAV 服务、AI 流式接口和系统窗口事件仍需桌面联调；建议使用临时仓库和独立的远端测试目录。

## 安全与恢复协议（v2）

- `endpoint.rs` 为保存、绑定和网络请求提供同一地址策略。`secrets/binding.rs` 将服务身份和秘密封装在系统凭据库中；普通配置补丁不能写凭据引用。轮换前先在原配置记录待清理的新槽标识，再写入新槽并回读，提交新引用后清理旧槽。失败残留的旧槽不参与运行时查找。旧版迁移仅产生未绑定条目，须明确确认。若在新槽写入和配置提交间崩溃，重启后可重试清理，未生效的槽不会用于请求。
- `vault/version.rs` 使用 BLAKE3 校验原始字节；保存只有在预期版本仍匹配时才提交。`storage.rs` 的互斥保护进程内文件提交，不跨网络等待。新建禁止覆盖，Unix 替换继承已有文件的普通权限位，不保证保留 ACL、扩展属性或在外部程序同时替换时具备跨进程事务性。
- `sync/listing.rs` 校验 207、根目录及各条目状态；无法列全时停止。`sync/state.rs` 将 v2 历史单独存储，旧版文件原样保留。首次手动核对不传播删除；确认依据为目标、历史、操作和文件版本，确认时重算。批量删除按单向至少 10 项，或至少 2 项且达到基线 25% 判定。自动任务跳过批量删除，一端完全为空时即使手动也不传播清空。保护状态写入快照，避免下一轮因新增文件而自动解除。
- 远端覆盖和删除必须有强 ETag 且使用 `If-Match`，新建使用 `If-None-Match: *`。本地下载提交前再次校验原件，删除先单项确认远端缺失并移入 `.trash`。不支持条件写入的服务可能无法完成同步，不能回退为无条件写入。扫描本地文件需要读取全部内容；尚未接入文件监听或搜索缓存更新。

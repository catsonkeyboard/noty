# Noty

English | [简体中文](README.zh-CN.md)

A local-first, Obsidian-style markdown note-taking app with AI assistance, built with Tauri 2 and React.

Your notes are plain `.md` files in a folder you choose (your **vault**) — no database, no lock-in. Open them with any editor, sync them with any tool.

## Features

- **Local markdown vault** — every note is a plain markdown file with YAML frontmatter (`id`, `created`, `updated`, `tags`); subfolders supported
- **Notion-style editor** — rich-text editing powered by Tiptap, with a `/` slash-command menu for headings, lists, task lists, tables, code blocks (syntax highlighted), quotes and dividers
- **Source mode** — switch to raw markdown editing at any time
- **Multi-tab** — click to open a note in the current tab, `Cmd`/`Ctrl`+click to open it in a new tab
- **File tree sidebar** — create, rename, delete and drag-to-move notes and folders
- **Full-text search** — `Cmd`/`Ctrl`+`K` search palette across the whole vault
- **Outline & properties panel** — heading outline (click to jump) and document metadata in a right-hand panel
- **AI integration** — works with any OpenAI-compatible API (OpenAI, DeepSeek, Ollama, …):
  - *Ask AI*: generate content from a prompt and insert it at the cursor
  - *Summarize note*: streaming summary of the current note
- **Two-way WebDAV sync** — manual, on startup or scheduled, with conflict copies for concurrent edits
- **Quality of life** — breadcrumb navigation, word count and vault switcher in the status bar, adjustable editor width, dark/light/system theme, auto-save with debounce

## Keyboard Shortcuts

| Shortcut | Action | Shortcut | Action |
| --- | --- | --- | --- |
| `Cmd/Ctrl+N` / `Cmd/Ctrl+Shift+N` | New note / new folder | `Cmd/Ctrl+K` / `Cmd/Ctrl+P` | Search / command palette |
| `Cmd/Ctrl+B` / `Cmd/Ctrl+Shift+B` | Toggle sidebar (use `Shift+B` inside the editor) | `Cmd/Ctrl+E` | Source mode |
| `Cmd/Ctrl+W` / `Cmd/Ctrl+Shift+W` / `Cmd/Ctrl+Shift+T` | Close tab / close all / reopen | `Cmd/Ctrl+1`–`9` / `Cmd/Ctrl+Alt+←→` | Switch tabs |
| `Cmd/Ctrl+\` / `Cmd/Ctrl+Shift+\` | Outline / properties panel | `Cmd/Ctrl+S` | Save now |
| `Cmd/Ctrl+,` | Settings | `Cmd/Ctrl+Shift+F` | Ask AI |

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) 24.x and [pnpm](https://pnpm.io/) 12.21.0
- [Rust](https://rustup.rs/) stable toolchain
- Platform build tools for Tauri — see the [Tauri prerequisites guide](https://tauri.app/start/prerequisites/)

### Develop

```bash
pnpm install --frozen-lockfile
pnpm tauri dev
```

On first launch you will be asked to pick a vault folder (defaults to `Documents/Noty`).

### Test

```bash
pnpm typecheck
pnpm test
cargo test --manifest-path src-tauri/Cargo.toml --locked
```

`pnpm typecheck` checks the app and Vite config. Tests use Vitest 5. See the [dependency and release checklist (Chinese)](docs/release.zh-CN.md).

### External edits and search

Noty watches the active vault and indexes Markdown in memory. An external edit refreshes a clean note. If a local draft exists, Noty retains it and shows the conflict controls. Search waits for the first index, then queries the in-memory snapshot (up to 200 results, filenames first). Changes are batched. If native watching is unavailable, Noty periodically rescans and checks again on window focus. Hidden files, symlinks and temporary files are not indexed.

Rich text is marked dirty immediately. Serialization, word counts and the outline are coalesced, but saving or switching notes still uses the latest document. For a reproducible local microbenchmark, run `cargo test --manifest-path src-tauri/Cargo.toml --locked search_timing -- --ignored --nocapture` and `NOTY_BENCH=1 pnpm exec vitest run --silent=false src/components/Editor/__tests__/serialization.test.ts` (POSIX shell).

The **Checks** workflow runs tests and builds with Node 24, pnpm 12 and stable Rust. Main branch and manual runs also compile the desktop app on macOS, Ubuntu and Windows without producing installers.

### Build

```bash
pnpm tauri build
```

Produces a platform bundle (`.app`/`.dmg` on macOS) under `src-tauri/target/release/bundle/`.

### Download desktop test packages

Commit changes to `main`. To package a test build, merge `main` into `build` and push the updated `build` branch, or merge a pull request targeting `build`. Only updates to the existing `build` branch trigger packaging. Avoid direct pushes to `build` because they also trigger a build.

Open **Actions → Build Desktop Apps**, select the run for the merged commit and download the ZIP for your platform under **Artifacts** within 14 days.

| Artifact | Contents |
| --- | --- |
| `noty-windows-x64` | NSIS installer (`.exe`) and `.msi` |
| `noty-macos-universal` | `.dmg` and `noty.app.zip` for Apple silicon and Intel |
| `noty-linux-x64` | `.deb`, `.rpm` and `.AppImage` built on Ubuntu 24.04 |

Extract `noty.app.zip` on macOS to preserve executable permissions. On Linux, run `chmod +x ./noty_*.AppImage` in the extracted directory before launching the AppImage. These unsigned test builds are not published to GitHub Releases. macOS builds are not notarized. Your OS may warn you or block installation or launch.

## Configuration

Settings live in `~/.noty/config.json` and can be edited by hand:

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

### Credentials and migration

Noty stores AI API keys and WebDAV passwords only in macOS Keychain, Windows Credential Manager or Linux Secret Service. If the store is unavailable, unlock or start it and restart Noty if necessary. There is no file fallback. Do not embed passwords or tokens in service URLs: URLs are saved in `config.json`.

Older versions may have left `~/.noty/.secrets` (possibly just `{}`). Noty no longer uses this file for AI or sync. Quit older versions, then choose **Migrate and remove file** in the banner. Noty removes the old file only after verifying every credential by reading it back and checking that the file did not change. You can retry a failed import. Conflicting credentials are not overwritten; verify or rotate them before removing the old file manually.

Removing a file is not secure erasure and does not remove backups. If the file ever held live credentials, consider revoking and replacing them at the provider.

### After upgrading: confirm services and sync

Changes to AI and WebDAV settings are drafts until saved. Check the destination before binding an old credential. Credentials are scoped to the service and base URL (including the path), plus the WebDAV user. Changing identity requires a new credential or explicitly removing the old one. Use HTTPS; plain HTTP is limited to loopback. Embedded credentials, query strings, fragments and redirects are not supported. Use the final service URL. Connection tests and model refreshes may send a newly entered secret to the draft destination without saving it.

Start a manual sync from the status bar after switching targets or upgrading. Inspect the account, paths and directions. Creating a missing directory and applying file changes are separate decisions. The first comparison does not propagate deletions: a file previously deleted on only one side can reappear. Conflicts keep the remote copy beside the original before a conditional upload. A server without strong ETags can prevent safe overwrites/deletes; resolve skipped files manually. An empty side blocks mass deletion, and large deletion sets need confirmation. Local sync deletions go to `.trash` inside the vault.

Saving checks the original file content, including frontmatter. If another editor changed or deleted the note, keep your draft with **Save draft as copy** or explicitly discard it to reload. Keep Noty open until the draft is saved. This is not a cross-process lock: avoid simultaneous writers and keep backups. New notes use private temporary files; Unix replacements preserve the original permission bits.

### Using a local model

Point the base URL at any OpenAI-compatible server, e.g. Ollama:

```json
"llm": { "baseUrl": "http://localhost:11434/v1", "model": "llama3" }
```

## Note Format

```markdown
---
id: 550e8400-e29b-41d4-a716-446655440000
created: 2026-07-04T10:00:00+00:00
updated: 2026-07-04T11:30:00+00:00
tags: []
---

# Your note

Regular markdown content…
```

Files without frontmatter are opened fine — metadata is generated on first save.

The `yaml_serde` frontmatter reader preserves custom fields on save and draft recovery. Values are retained, not comments, whitespace, or key order. Invalid headers are treated as body text. Upgrading does not rewrite the vault.

## Tech Stack

| Layer | Tech |
| --- | --- |
| Shell | Tauri 2 (Rust) |
| UI | React 19 · TypeScript 7 · Vite 8 · Tailwind CSS 4 · shadcn/ui |
| Editor | Tiptap 3 + official markdown serialization |
| State | Zustand 5 |
| AI | OpenAI-compatible chat completions, streamed via Rust `reqwest` + Tauri IPC channels |
| Secrets | OS credential store only (`keyring`) |

## License

MIT

# Noty Performance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Remove repeated vault scans and per-keystroke serialization while preserving user work, improve stream handling, and automate regression checks.

**Architecture:** One Rust watcher session owns a current-vault in-memory index, sends content and structure changes to the renderer and reconciles missed events. EditorStore captures immutable rich drafts and materializes them for readers. Rust handles SSE framing, React isolates stream generations.

**Tech Stack:** Tauri 2, notify, Rust, React 19, Zustand, Tiptap 3, Vitest, GitHub Actions.

**Spec:** [2026-12-23-performance-design.md](../specs/2026-12-23-performance-design.md)

## Global Constraints

- Preserve this uncommitted workspace, revision checks, settings, credentials and WebDAV protections. No commits or publishing. Use synthetic files, mock IPC and loopback only.
- One active vault, no database. No major upgrades. Tests use `cargo test --manifest-path src-tauri/Cargo.toml --locked` with named filters after updating notify lock resolution.

## Review Focus

- Rapid A→B→A switch must drop events from the original A.
- Atomic replacement of an equal-length document with preserved mtime must invalidate exactly its cache entry.
- A local save notification must not reset undo history or discard a newer keystroke.
- A pending conflict copy must use the latest rich document rather than the last timer tick.
- Cancellation before HTTP headers and old Channel callbacks must not affect the next stream.

### Task 1: Current-vault index and events

**Files:** `src-tauri/Cargo.{toml,lock}`, `src-tauri/src/{lib,vault/mod,vault/search,vault/watcher}.rs`, `src/{App.tsx,lib/tauri.ts,store/EditorStore.ts,store/VaultStore.ts,store/vaultChanges.ts,components/SearchBar/index.tsx,lib/i18n.ts}`. Rust inline tests; `src/store/__tests__/vaultChanges.test.ts`.

**Interfaces:** `watch_vault(vault, session)`, `refresh_vault(session)`, `unwatch_vault(session)`, `vault://changes` with session, changed paths, rename pairs, structure and rescan flags. `search_vault(vault,query)` remains async IPC. `checkExternal` compares opaque versions and accepts only still-current reads.

- [x] Test `hot_queries` (unchanged query after disk removal until event; 200 stable filename-first hits), `equal_metadata`, `rename_subtree`, hidden entries and real temp watcher. Test stale sessions, dirty draft, clean deletion, own save (`expect(loadCounter).toBe(before)`), superseded reads. Run Rust `vault` and `pnpm exec vitest run src/store/__tests__/vaultChanges.test.ts`; expect stale cache, missing API or old ordering.
- [x] Replace per-query WalkDir with a sorted snapshot, full rebuild at startup plus reconciled path batches. Read files outside shared locks on worker; 200ms coalescing, bounded queue with overflow/full fallback, 1s max wait, periodic fallback if native watch fails. Reject unsafe paths and unrelated vaults. Prepare session after event subscription; cleanup on switch, refresh on focus. Reload tree once per structural batch and invalidate open search. Preserve active drafts and compare the disk version before reloading.
- [x] Re-run focused suites and type check. Record cold vs repeated hot timings on synthetic files and assert no repeated traversal.

### Task 2: Coalesced document work

**Files:** `src/store/EditorStore.ts`, `src/components/{Editor/NoteEditor,Editor/index,RightPanel/index,StatusBar/index,AiPanel/index}.tsx`, `src/store/__tests__/EditorStore.test.ts`, `src/components/Editor/__tests__/markdown-roundtrip.test.ts`.

**Interfaces:** `markRichDirty(read:()=>string)`, `latestBody():string`, shared word count. Use Task 1 versions and active-document guards.

- [x] Test `expect(serialize).toHaveBeenCalledTimes(1)` after 100 updates, flush before timer, conflict copy, failed serialization, input during IPC and navigation. Run Vitest editor filters to see missing behavior.
- [x] Capture ProseMirror doc and Markdown manager. Mark dirty immediately, materialize after 150ms idle or 1s maximum, synchronously drain before reading, saving or recovering. Keep 800ms save timer. Deduplicate word statistics and delay outline traversal. Recheck source and rich AI paths.
- [x] Run `pnpm test` and `pnpm exec tsc --noEmit`, measure real Tiptap serialization on a synthetic large note.

### Task 3: Stream protocol and cancellation

**Files:** `src-tauri/src/{llm,llm/sse}.rs`, `src/store/LlmStore.ts`, `src/store/__tests__/LlmStore.test.ts`.

**Interfaces:** `Decoder::push` and `finish` emit complete data payloads. Existing Channel event format plus request ID for cancellation.

- [x] Test every split of UTF-8 CRLF data, comment/multiline data, 1 MiB event limit, EOF, redacted errors, cancellation before headers, late messages after reset and restart. Run Rust `llm` and focused Vitest; expect missing deltas or stale output.
- [x] Add linear byte decoder and request/header/idle timeouts. Scope cancellation to request identity and fence old callbacks and errors. Keep provider endpoint policy unchanged.
- [x] Re-run Rust and TS suites with no live providers.

### Task 4: CI and documentation

**Files:** `.github/workflows/ci.yml`, `README.md`, `README.zh-CN.md`, `docs/architecture.zh-CN.md`.

**Interfaces:** Node 24, pnpm 12, Rust stable, frozen installs. No deployment credentials.

- [x] Verify baseline lacks CI; create checks for PR/main and no-bundle desktop compilation on macOS, Windows and Linux on main/manual. Document watching, benchmarks, fallback and checks. Parse YAML and verify job permissions/commands.
- [x] Run full `pnpm test`, `pnpm exec tsc --noEmit`, Vite build to a temp directory, Rust locked suite and Clippy all targets with `-D warnings`, `git diff --check`. Report measured results separately from unrun CI and native UI tests.

# Desktop Builds Implementation Plan

> This plan records the initial implementation. The [current workflow](../../../.github/workflows/build.yml) now packages updates to the `build` branch after a maintainer merges from `main`.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Provide manual downloadable test packages on three desktop platforms.

**Architecture:** A single manual-only GitHub Actions matrix builds and stages a strict allowlist of installers for each target. Existing Checks remains independent.

**Tech Stack:** Tauri 2, Rust stable, Node 24, pnpm 12.21.0, GitHub Actions.

**Spec:** [Desktop build design](../specs/2026-12-23-desktop-build-design.md)

## Global Constraints

Read-only contents, no signing credentials, no publication, no dispatch, no remote changes. Upload only verified packages for 14 days. Do not edit ci.yml.

## Review Focus

- Manual dispatch only, no implicit tag runs.
- One failed OS must not cancel the other platforms.
- Both Apple slices must be checked and the app archived with permissions intact.
- An absent or empty required installer must fail the individual job.
- Unrelated files must not enter the upload directory.

### Task 1: Matrix, staging and operator instructions

**Files:** Create `.github/workflows/build.yml`. Update `README.md`, `README.zh-CN.md` and `docs/release.zh-CN.md`.

**Interfaces:** `Build Desktop Apps` uses `workflow_dispatch` and a three-row include matrix. Invoke `pnpm exec tauri build --ci --no-sign --target <triple> --bundles <formats> -- --locked`. Use `src-tauri/target/<triple>/release/bundle` and one clean staging directory per runner, with `actions/upload-artifact` and `if-no-files-found: error`.

- [ ] Verify workflow absent. Prepare local assertions for `workflow_dispatch`, `contents: read`, 3 distinct artifact names, matrix `fail-fast: false`, and 14-day retention. Observe failure before the workflow exists.
- [ ] Implement Windows `x86_64-pc-windows-msvc` NSIS/MSI, Apple `universal-apple-darwin` APP/DMG with both Rust targets and `lipo`/`ditto`, Linux `x86_64-unknown-linux-gnu` DEB/RPM/AppImage plus packaging dependencies. Check each expected extension separately.
- [ ] Document GitHub Actions navigation, package types, Linux execute permissions and unsigned limitations. Parse YAML; exercise the staging step on isolated fixtures, including absent and empty files, both macOS architectures and an unrelated file. Check `git diff --exit-code HEAD -- .github/workflows/ci.yml` and `git diff --check`; record remote verification as pending.

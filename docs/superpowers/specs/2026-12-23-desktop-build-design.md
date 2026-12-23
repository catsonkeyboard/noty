# Manual desktop builds

> The trigger in this original design has changed. Maintainers now merge `main` into `build` to start packaging. See the [current instructions](../../release.zh-CN.md).

The selected approach is a separate `.github/workflows/build.yml` triggered only by `workflow_dispatch`. Unlike adding installers to Checks, it keeps the existing PR and main validation costs unchanged. Unlike a release workflow, it needs no repository write access, signing secrets or publication step.

Run independent Windows x64 (NSIS EXE + MSI), macOS Universal (DMG + zipped APP) and Ubuntu x64 (DEB + RPM + AppImage) jobs. Reuse the Node/pnpm and Rust settings from Checks, install the two Apple Rust targets and platform dependencies, and use locked builds. Verify the universal executable and preserve APP permissions in a ZIP. Validate every required format before uploading only the expected files to a distinct GitHub Actions artifact per platform, retained for 14 days. These are test packages, not signed or notarized releases.

Document the manual trigger, downloads and limits. Check the workflow locally against synthetic output directories, including missing formats, and verify Checks did not change. No push, remote run or release is part of this change.
